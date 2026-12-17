/*
 * RakshaRide: bike crash unit (ESP32 + MPU6050, about Rs 625)
 *
 * Mounted on the bike frame, it detects a crash more reliably than a phone in a pocket,
 * and still raises the alarm if the phone is thrown or broken in the crash.
 * The detection logic lives in crash_logic.h (tested on a laptop: hardware/test/).
 * It also reports potholes, speed breakers and rough road felt by the frame (bump_logic.h, message "P,...").
 *
 * Talks to the rider app over BLE (Web Bluetooth):
 *   service  6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1
 *   notify   6e1a0002-...  device -> phone   (H, K, X, C, F, P messages; see crash_logic.h)
 *   write    6e1a0003-...  phone -> device   (S, A, X)
 * The same messages also work over USB serial at 115200 baud, so you can bench-test with
 * the Arduino Serial Monitor and no phone: type  S,40,20.2997,85.8626,0  then knock and tip the board.
 * Data logging (USB only): type  D,1  to stream raw samples as a RakshaRide ride log (50 per second,
 * same CSV as the phone recorder, so  node tools/replay-rides.js  can replay it), D,0 to stop.
 * While logging, unit messages are printed as "# ..." comment lines so the CSV stays clean.
 *
 * If no phone takes over within 15 s of a confirmed crash, the unit:
 *   - sounds a continuous siren to draw bystanders (always)
 *   - sends the GHC1 SMS with a SIM800L                       (USE_SIM800 1)
 *   - posts the incident to the RakshaRide server over Wi-Fi  (USE_WIFI 1)
 *   - offers the crash record over Bluetooth for a passer-by's phone to carry out (USE_CARRYOUT 1, below)
 *
 * Assisted carry-out over Bluetooth (USE_CARRYOUT 1): the SMS above is sent blind (the SIM800L gives no delivery
 * report) and there may be no signal at all, so after the fallback starts the unit also advertises a second GATT
 * service, CARRY_SVC_UUID, with one read-only characteristic holding the same GHC1 code as the SMS. A passer-by
 * opens the bystander page (public/report.html) in Chrome on Android, taps "Read a crash unit nearby", picks the
 * unit, and the page keeps the record and uploads it when that phone is online (lib/carryout.js). Not a mesh:
 * a web page can only connect out to a device. With no GPS fix from the rider's phone the code says 0,0 and the
 * page uses its own location. Advertising stops after CARRY_MAX_MIN minutes, or when the rider cancels.
 * Set CARRY_ALWAYS 1 to offer it after every confirmed crash, even when the phone took over. Not tested on hardware.
 *
 * Board: "ESP32 Dev Module" (Arduino-ESP32 core 2.x, 3.x or 4.x). No extra libraries.
 * With USE_WIFI 1 the sketch is bigger than the default app partition:
 * choose Tools > Partition Scheme > "Huge APP (3MB No OTA/1MB SPIFFS)".
 * Wiring: MPU6050 SDA->21, SCL->22, VCC->3V3, GND->GND. Active buzzer ->25. Button -> GPIO0 (BOOT).
 *         Optional SIM800L: SIM800 TX->16, SIM800 RX->17, own 4 V / 2 A supply, common GND.
 */
#include <Wire.h>
#include "esp_arduino_version.h"
#if ESP_ARDUINO_VERSION_MAJOR >= 4
#include <BLE.h>                             // core 4.x: unified BLE API
#else
#include <BLEDevice.h>                       // core 2.x / 3.x
#include <BLEServer.h>
#include <BLE2902.h>
#endif
#include "crash_logic.h"
#include "bump_logic.h"
#if ESP_ARDUINO_VERSION_MAJOR < 4
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>
#include "blindspot_logic.h"     // copy of hardware/truck-unit/blindspot_logic.h (tests check they match)
#define USE_SIDESIGHT 1   // rider beacon + truck warnings (core 3.x only for now)
#else
#define USE_SIDESIGHT 0
#endif

// ---------------- settings ----------------
#define USE_SIM800 0                         // 1 if a SIM800L is fitted
#define USE_WIFI   0                         // 1 to post incidents straight to the server
#define USE_CARRYOUT 1                       // 1: offer the crash record over Bluetooth after a crash (see above)
#define CARRY_ALWAYS 0                       // 1: after every confirmed crash; 0: only when no phone took over
const uint32_t CARRY_MAX_MIN = 180;          // stop advertising the record after 3 hours (battery), see README
const char* SOS_NUMBER = "+910000000000";    // SMS gateway number (see server /api/sms-inbound) or a family member
const char* UNIT_ID    = "unit-001";         // shown on the hospital desk; use the rider's profile id to attach medical info
#if USE_WIFI
const char* WIFI_SSID  = "your-wifi";
const char* WIFI_PASS  = "your-password";
const char* SERVER_URL = "http://192.168.1.10:8080/api/incidents";   // plain HTTP: LAN demo, or put your own TLS proxy in front
#endif
// ------------------------------------------

#if USE_WIFI
#include <WiFi.h>
#include <HTTPClient.h>
#endif

#define SVC_UUID "6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define TX_UUID  "6e1a0002-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define RX_UUID  "6e1a0003-7c3a-4b8e-9a51-6f2d0c0ffee1"
// Assisted carry-out (lib/carryout.js has the same UUIDs; tests/carryout.test.js checks they match)
#define CARRY_SVC_UUID "6e1a0010-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define CARRY_REC_UUID "6e1a0011-7c3a-4b8e-9a51-6f2d0c0ffee1"

const int PIN_BUZZER = 25, PIN_BUTTON = 0, PIN_LED = 2;
const uint8_t MPU = 0x68;
volatile bool connected = false;
bool mpuOk = false;

void bleSend(const char* msg);
#if USE_CARRYOUT
bool carryOn = false; uint32_t carryAt = 0; bool carryCancel = false;
void carrySet(const char* code);             // defined in the BLE section
#endif
bool logging = false; uint32_t logT0 = 0, logN = 0; char logEvent[24] = ""; double logLat = 0, logLon = 0;
void emit(const char* msg, void*) {
  bleSend(msg);
#if USE_CARRYOUT
  if (strcmp(msg, "X,cancelled") == 0) carryCancel = true;   // the rider is fine: stop offering the record
#endif
  if (!logging) { Serial.println(msg); return; }
  Serial.print("# "); Serial.println(msg);    // keep the CSV parseable
  if (msg[0] == 'C') strcpy(logEvent, "det:crash"); else if (msg[0] == 'K') strcpy(logEvent, "det:candidate");
  else if (msg[0] == 'X' && msg[2] != 'w') strcpy(logEvent, "det:rejected");
}
rr::CrashLogic logic(emit, nullptr);
// Road bumps (pothole, speed breaker, rough road): sent as "P,..." like any other unit message. Needs the phone's speed.
void bumpEmit(const rr::BumpEvent& ev, void*) { char m[24]; if (rr::bumpMessage(ev, m, sizeof m)) emit(m, nullptr); }
rr::BumpCore bump(bumpEmit, nullptr);
rr::PhoneSpeed bumpSpeed;

// BLE writes arrive on the Bluetooth task: queue them and hand them to the logic from loop().
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
char inbox[4][40]; volatile int inHead = 0, inTail = 0;
void enqueue(const char* s) {
  portENTER_CRITICAL(&mux);
  int n = (inHead + 1) % 4;
  if (n != inTail) { strncpy(inbox[inHead], s, 39); inbox[inHead][39] = 0; inHead = n; }
  portEXIT_CRITICAL(&mux);
}
bool dequeue(char* out) {
  portENTER_CRITICAL(&mux);
  bool ok = inTail != inHead;
  if (ok) { strcpy(out, inbox[inTail]); inTail = (inTail + 1) % 4; }
  portEXIT_CRITICAL(&mux);
  return ok;
}
void enqueueBytes(const uint8_t* d, size_t n) { char buf[40]; if (n > 39) n = 39; memcpy(buf, d, n); buf[n] = 0; enqueue(buf); }

// forward declarations for SideSight (defined after the BLE section)
#if USE_SIDESIGHT
void sideSightSetup();
bool sideSightStep(uint32_t now, float kmh, bool sos);
#endif

// ---------------- BLE, for either core API ----------------
#if ESP_ARDUINO_VERSION_MAJOR >= 4
static const BLEUUID SVC(SVC_UUID), TXU(TX_UUID), RXU(RX_UUID);
BLECharacteristic txChr;
#if USE_CARRYOUT
static const BLEUUID CARRY_SVC(CARRY_SVC_UUID), CARRY_REC(CARRY_REC_UUID);
BLECharacteristic carryChr;
#endif
void bleSend(const char* msg) { if (connected && txChr) { txChr.setValue((const uint8_t*)msg, strlen(msg)); txChr.notify(); } }
void bleSetup() {
  if (!BLE.begin("RakshaRide-Unit")) { Serial.println("BLE init failed"); return; }
  BLEServer srv = BLE.createServer();
  srv.onConnect([](BLEServer, const BLEConnInfo&) { connected = true; });
  srv.onDisconnect([](BLEServer, const BLEConnInfo&, uint8_t) { connected = false; BLE.startAdvertising(); });
  BLEService svc = srv.createService(SVC);
  txChr = svc.createCharacteristic(TXU, BLEProperty::Notify, BLEPermission::None);
  BLECharacteristic rx = svc.createCharacteristic(RXU, BLEProperty::Write | BLEProperty::WriteNR, BLEPermission::WriteOpen);
  rx.onWrite([](BLECharacteristic& c, const BLEConnInfo&) { size_t n = 0; const uint8_t* d = c.getValue(&n); enqueueBytes(d, n); });
#if USE_CARRYOUT
  BLEService carrySvc = srv.createService(CARRY_SVC);
  carryChr = carrySvc.createCharacteristic(CARRY_REC, BLEProperty::Read, BLEPermission::ReadOpen);
  carryChr.setValue((const uint8_t*)"", 0);
#endif
  srv.start();
  BLEAdvertising adv = BLE.getAdvertising(); adv.addServiceUUID(SVC); adv.start();
}
#if USE_CARRYOUT
// Only one 128-bit service UUID fits in an advert next to the flags: while the record is offered the advert names
// the carry-out service (what the bystander page's Chrome chooser filters on), otherwise the rider-app service.
void carryAdvertise(bool on) {
  BLEAdvertising adv = BLE.getAdvertising();
  adv.stop(); adv.clearServiceUUIDs(); adv.addServiceUUID(on ? CARRY_SVC : SVC); adv.setScanResponse(true); adv.start();
}
void carrySet(const char* code) { if (carryChr) carryChr.setValue((const uint8_t*)code, strlen(code)); }
#endif
#else
BLECharacteristic* txChr = nullptr;
#if USE_CARRYOUT
BLECharacteristic* carryChr = nullptr;
void carrySet(const char* code) { if (carryChr) carryChr->setValue((uint8_t*)code, strlen(code)); }
#endif
void bleSend(const char* msg) { if (connected && txChr) { txChr->setValue((uint8_t*)msg, strlen(msg)); txChr->notify(); } }
class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { connected = true; }
  void onDisconnect(BLEServer* s) override { connected = false; s->getAdvertising()->start(); }
};
class RxCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override { enqueueBytes(c->getData(), c->getLength()); }
};
void bleSetup() {
  BLEDevice::init("RakshaRide-Unit");
  BLEServer* srv = BLEDevice::createServer(); srv->setCallbacks(new ServerCB());
  BLEService* svc = srv->createService(SVC_UUID);
  txChr = svc->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY); txChr->addDescriptor(new BLE2902());
  BLECharacteristic* rx = svc->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new RxCB());
  svc->start();
#if USE_CARRYOUT
  BLEService* carrySvc = srv->createService(CARRY_SVC_UUID);
  carryChr = carrySvc->createCharacteristic(CARRY_REC_UUID, BLECharacteristic::PROPERTY_READ);
  carryChr->setValue((uint8_t*)"", 0);
  carrySvc->start();
#endif
  BLEAdvertising* adv = BLEDevice::getAdvertising(); adv->addServiceUUID(SVC_UUID); adv->start();
#if USE_SIDESIGHT
  sideSightSetup();
#endif
}
#endif


#if USE_SIDESIGHT
// ---------------- SideSight: tell trucks we are here, and hear their blind-spot warnings ----------------
// The advert carries a rider beacon (lib/blindspot.js beaconPayload): a random ID that changes every 10 minutes, the
// speed the phone reports and an SOS flag. Truck units that hear it work out which blind spot we are in and broadcast
// a warning with our ID; we buzz and tell the phone "B,<zone>,<level>" (B,-,0 when it ends).
static uint32_t ssId = 0, ssIdAt = 0, ssBeaconAt = 0, ssWarnAt = 0; static int ssZone = -1, ssLevel = 0, ssSentZone = -2, ssSentLevel = -1;
static volatile uint32_t ssHeardId = 0; static volatile char ssHeardZone = 0; static volatile int ssHeardLevel = 0; static volatile uint32_t ssHeardAt = 0;
class WarnCB : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice d) override {
    if (!d.haveManufacturerData()) return;
    auto md = d.getManufacturerData(); if (md.length() != 9) return;
    uint8_t b[9]; for (int i = 0; i < 9; i++) b[i] = (uint8_t)md[i];
    uint32_t id; char zone; int level;
    if (bs::parseWarning(b, 9, id, zone, level) && id == ssId) { ssHeardZone = zone; ssHeardLevel = level; ssHeardAt = millis(); ssHeardId = id; }
  }
};
void ssAdvertise(float kmh, bool sos) {
  uint8_t p[8]; bs::beaconPayload(p, ssId, kmh, sos);
  String m; for (int i = 0; i < 8; i++) m += (char)p[i];
#if USE_CARRYOUT
  const char* svcUuid = carryOn ? CARRY_SVC_UUID : SVC_UUID;   // the carry-out service while the record is offered
#else
  const char* svcUuid = SVC_UUID;
#endif
  BLEAdvertisementData d; d.setFlags(0x06); d.setCompleteServices(BLEUUID(svcUuid)); d.setManufacturerData(m);
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->stop(); adv->setAdvertisementData(d); adv->start();
}
void sideSightSetup() {
  ssId = esp_random(); ssIdAt = millis();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  BLEAdvertisementData sr; sr.setName("RakshaRide-Unit"); adv->setScanResponseData(sr); adv->setScanResponse(true);
  adv->setMinInterval(160); adv->setMaxInterval(160);   // 100 ms
  ssAdvertise(-1, false);
  BLEScan* scan = BLEDevice::getScan();
  scan->setAdvertisedDeviceCallbacks(new WarnCB(), true);
  scan->setActiveScan(false); scan->setInterval(160); scan->setWindow(48);   // 30% duty: saves battery
  scan->start(0, nullptr, false);
}
// every 10 ms from loop(): returns true while the buzzer should sound for a level-2 warning
bool sideSightStep(uint32_t now, float kmh, bool sos) {
  if (now - ssIdAt > 600000UL) { ssId = esp_random(); ssIdAt = now; ssBeaconAt = 0; }
  if (now - ssBeaconAt > 1000) { ssBeaconAt = now; ssAdvertise(kmh, sos); }
  bool fresh = ssHeardAt && now - ssHeardAt < 1500 && ssHeardId == ssId;
  ssZone = fresh ? bs::zoneIndex(ssHeardZone) : -1; ssLevel = fresh ? ssHeardLevel : 0;
  if (ssZone != ssSentZone || ssLevel != ssSentLevel) {
    char m[12]; snprintf(m, sizeof m, "B,%c,%d", ssZone >= 0 ? bs::ZONES[ssZone] : '-', ssLevel); bleSend(m); Serial.println(m);
    ssSentZone = ssZone; ssSentLevel = ssLevel;
  }
  return ssLevel >= 2 && (now / 200) % 2;
}
#endif

// ---------------- sensor and buzzer ----------------
void mpuWrite(uint8_t reg, uint8_t val) { Wire.beginTransmission(MPU); Wire.write(reg); Wire.write(val); Wire.endTransmission(); }
bool readAccel(float a[3]) {                 // in g, +-16 g range (2048 LSB/g)
  Wire.beginTransmission(MPU); Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU, 6) != 6) return false;
  for (int i = 0; i < 3; i++) { int16_t r = (Wire.read() << 8) | Wire.read(); a[i] = r / 2048.0f; }
  return true;
}
void buzz(bool on) { digitalWrite(PIN_BUZZER, on); digitalWrite(PIN_LED, on); }

// ---------------- fallbacks when no phone answers ----------------
// The compact crash code (at most 160 characters), the same for the SMS and the Bluetooth carry-out:
// GHC1|lat,lon|epoch_s|severity|blood|rider  -> decoded by lib/triage.js decodeSms (server /api/sms-inbound, /api/carryout)
// With no GPS fix from the phone it says 0,0 and has no map link (only the carry-out sends it then).
void buildCode(char* msg, size_t n, uint32_t now) {
  char sev = logic.severity()[0] == 'c' ? 'C' : 'S';
  if (logic.lat == 0 && logic.lon == 0)
    snprintf(msg, n, "GHC1|0.00000,0.00000|%lu|%c|-|%s SOS road crash", (unsigned long)logic.crashEpoch(now), sev, UNIT_ID);
  else
    snprintf(msg, n, "GHC1|%.5f,%.5f|%lu|%c|-|%s https://maps.google.com/?q=%.5f,%.5f",
             logic.lat, logic.lon, (unsigned long)logic.crashEpoch(now), sev, UNIT_ID, logic.lat, logic.lon);
}

void sendSms(uint32_t now) {
#if USE_SIM800
  if (logic.lat == 0 && logic.lon == 0) { emit("X,sms_no_location", nullptr); return; }
  char msg[161]; buildCode(msg, sizeof msg, now);
  Serial2.println("AT+CMGF=1"); delay(300);
  Serial2.print("AT+CMGS=\""); Serial2.print(SOS_NUMBER); Serial2.println("\""); delay(300);
  Serial2.print(msg); Serial2.write(26); delay(3000);
  emit("X,sms_sent", nullptr);
#else
  (void)now;
#endif
}

void postIncident(uint32_t now) {
#if USE_WIFI
  if (logic.lat == 0 && logic.lon == 0) { emit("X,wifi_no_location", nullptr); return; }
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(250);
    if (WiFi.status() != WL_CONNECTED) { emit("X,wifi_down", nullptr); return; }
  }
  char tField[24]; uint32_t ep = logic.crashEpoch(now);
  if (ep) snprintf(tField, sizeof tField, "%lu000", (unsigned long)ep); else strcpy(tField, "null");   // ms since 1970
  char body[320];
  snprintf(body, sizeof body,
           "{\"lat\":%.5f,\"lon\":%.5f,\"t\":%s,\"severity\":\"%s\",\"via\":\"device\",\"riderId\":\"%s\","
           "\"notes\":\"crash unit: phone did not answer\",\"detector\":{\"peakG\":%.1f,\"tiltDeg\":%d,\"speedBeforeKmh\":%d,\"source\":\"device\"}}",
           logic.lat, logic.lon, tField, logic.severity(), UNIT_ID, logic.peakG, (int)logic.tilt, (int)logic.candKmh);
  HTTPClient http; http.begin(SERVER_URL); http.addHeader("Content-Type", "application/json");
  int code = http.POST((uint8_t*)body, strlen(body)); http.end();
  emit(code == 201 || code == 200 ? "X,wifi_sent" : "X,wifi_failed", nullptr);
#else
  (void)now;
#endif
}

// ---------------- assisted carry-out over Bluetooth ----------------
#if USE_CARRYOUT
#if ESP_ARDUINO_VERSION_MAJOR < 4
void carryAdvertise(bool on) {
#if USE_SIDESIGHT
  (void)on; ssBeaconAt = 0;                  // the next SideSight beacon (10 ms) names the right service (ssAdvertise)
#else
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->stop(); adv->removeServiceUUID(on ? SVC_UUID : CARRY_SVC_UUID); adv->addServiceUUID(on ? CARRY_SVC_UUID : SVC_UUID); adv->start();
#endif
}
#endif
// USB serial only: an "X,..." message to the phone would read as "not a crash" in the rider app.
void carryNote(const char* what) { Serial.print(logging ? "# " : ""); Serial.print("carry-out over Bluetooth: "); Serial.println(what); }
// Offer the crash record. A second call within 2 minutes (same crash) keeps the first record, so every reader gets
// the same code; a later crash replaces it.
void carryStart(uint32_t now) {
  if (carryOn && now - carryAt < 120000UL) return;
  char code[161]; buildCode(code, sizeof code, now);
  carrySet(code); carryAt = now; carryCancel = false;
  if (!carryOn) { carryOn = true; carryAdvertise(true); }
  carryNote("on");
}
void carryStop() {
  if (!carryOn) return;
  carryOn = false; carrySet(""); carryAdvertise(false);
  carryNote("off");
}
void carryStep(uint32_t now) {
  static rr::State prev = rr::IDLE;
  if (CARRY_ALWAYS && logic.state == rr::ALARM && prev != rr::ALARM) carryStart(now);   // every confirmed crash
  prev = logic.state;
  if (carryCancel) { carryCancel = false; carryStop(); }                                // rider pressed cancel / I'm OK
  if (carryOn && now - carryAt > CARRY_MAX_MIN * 60000UL) carryStop();                  // time limit (battery)
}
#endif

// One ride-log row: acceleration in m/s^2 like the phone recorder, speed from the phone's last GPS report.
void logRow(uint32_t now, const float a[3]) {
  char row[120], fix[48] = ",";
  if (logic.lat != logLat || logic.lon != logLon) { logLat = logic.lat; logLon = logic.lon; snprintf(fix, sizeof fix, "%.6f,%.6f", logLat, logLon); }
  snprintf(row, sizeof row, "%lu,%.3f,%.3f,%.3f,%.2f,%s,%s", (unsigned long)(now - logT0), a[0] * 9.80665f, a[1] * 9.80665f, a[2] * 9.80665f,
           logic.phoneKmh / 3.6f, fix, logEvent);
  Serial.println(row); logEvent[0] = 0;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUZZER, OUTPUT); pinMode(PIN_LED, OUTPUT); pinMode(PIN_BUTTON, INPUT_PULLUP);
  Wire.begin(21, 22, 400000);
  mpuWrite(0x6B, 0x00);   // wake
  mpuWrite(0x1A, 0x03);   // DLPF ~44 Hz: removes engine buzz but keeps the impact peak
  mpuWrite(0x1C, 0x18);   // +-16 g
  float a[3]; mpuOk = readAccel(a);
  Serial.println(mpuOk ? "MPU6050 ok" : "MPU6050 NOT FOUND: check SDA 21 / SCL 22 / 3V3");
#if USE_SIM800
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
#endif
  bleSetup();
  buzz(true); delay(80); buzz(false);        // power-on chirp
  if (!mpuOk) for (int i = 0; i < 3; i++) { delay(150); buzz(true); delay(150); buzz(false); }   // 3 chirps = sensor fault
}

void loop() {
  static uint32_t next = millis();
  static char line[40]; static int lineLen = 0;

  while (Serial.available()) {                 // bench mode: the same phone messages over USB
    char ch = Serial.read();
    if (ch == '\n' || ch == '\r') {
      if (lineLen) {
        line[lineLen] = 0; lineLen = 0;
        if (line[0] == 'D' && line[1] == ',') {   // D,1 start / D,0 stop raw data logging
          logging = line[2] == '1'; logT0 = millis(); logN = 0; logLat = logLon = 0; logEvent[0] = 0;
          if (logging) { Serial.print("# RakshaRide ride log v1 | mount=frame | device=crash-unit "); Serial.print(UNIT_ID); Serial.println(" | rate=50"); Serial.println("t_ms,ax,ay,az,speed_ms,lat,lon,event"); }
        } else enqueue(line);
      }
    }
    else if (lineLen < 39) line[lineLen++] = ch;
  }
  char msg[40];
  while (dequeue(msg)) { logic.onPhoneMessage(millis(), msg); bumpSpeed.onPhoneMessage(millis(), msg); }

  if ((int32_t)(millis() - next) < 0) return;
  next += 10;                                  // 100 Hz
  uint32_t now = millis();
  float a[3]; if (!readAccel(a)) return;
  bool b = logic.step(now, a[0], a[1], a[2], digitalRead(PIN_BUTTON) == LOW);
#if USE_SIDESIGHT
  if (sideSightStep(now, bumpSpeed.kmh(now), false)) b = true;
#endif
  buzz(b);
  bump.step(now, a[0], a[1], a[2], bumpSpeed.kmh(now));
  if (logging && (logN++ % 2 == 0 || logEvent[0])) logRow(now, a);
  if (logic.takeSos()) {
    sendSms(now); postIncident(now);
#if USE_CARRYOUT
    carryStart(now);                           // the SMS is sent blind, and there may be no signal: also offer it over Bluetooth
#endif
    next = millis();
  }
#if USE_CARRYOUT
  carryStep(now);
#endif
}
