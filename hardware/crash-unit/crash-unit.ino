/*
 * Fall Guard: bike crash unit (ESP32 + MPU6050, about Rs 810 in shop prices)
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
 * Data logging (USB only): type  D,1  to stream raw samples as a Fall Guard ride log (50 per second,
 * same CSV as the phone recorder, so  node tools/replay-rides.js  can replay it), D,0 to stop.
 * While logging, unit messages are printed as "# ..." comment lines so the CSV stays clean.
 *
 * If no phone takes over within 15 s of a confirmed crash, the unit:
 *   - sounds a continuous siren to draw bystanders (always)
 *   - sends the GHC2 SMS with a SIM800L                       (USE_SIM800 1)
 *   - posts the incident to the Fall Guard server over Wi-Fi  (USE_WIFI 1)
 *   - offers the crash record over Bluetooth for a passer-by's phone to carry out (USE_CARRYOUT 1, below)
 *
 * Assisted carry-out over Bluetooth (USE_CARRYOUT 1): the SMS above is sent blind (the SIM800L gives no delivery
 * report) and there may be no signal at all, so after the fallback starts the unit also advertises a second GATT
 * service, CARRY_SVC_UUID, with one read-only characteristic holding the same GHC2 code as the SMS. A passer-by
 * opens the bystander page (public/report.html) in Chrome on Android, taps "Read a crash unit nearby", picks the
 * unit, and the page keeps the record and uploads it when that phone is online (lib/carryout.js). Not a mesh:
 * a web page can only connect out to a device. With no GPS fix from the rider's phone the code says 0,0 and the
 * page uses its own location. Advertising stops after CARRY_MAX_MIN minutes, or when the rider cancels.
 * Set CARRY_ALWAYS 1 to offer it after every confirmed crash, even when the phone took over. Not tested on hardware.
 *
 * V2V over ESP-NOW (USE_V2V 1, off by default): about 10 times a second the unit broadcasts a 27-byte beacon to other
 * units nearby (position and speed from the phone, flags from its own MPU6050: hard braking, indicator or lean, parked)
 * and turns the beacons it hears into pre-crash "A,..." lines for the phone (v2v_logic.h, the same logic as
 * lib/approach.js). Only vehicles with a unit are seen. Needs the "Huge APP" partition. Not tested on a board.
 *
 * Wokwi simulator (WOKWI_SIM 1, off by default): runs this sketch on wokwi.com with no board; see hardware/wokwi/README.md.
 * Wokwi has no SIM800L and no Bluetooth, so the SMS text is printed to the Serial Monitor instead of being sent,
 * BLE, SideSight, carry-out, Wi-Fi and V2V are off, the cancel button is on GPIO4, and a SIMULATED phone feeds the
 * unit 40 km/h at Rasulgarh once a second until an impact (then 0 km/h, then silent, as if the phone broke).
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
#include "sms_code.h"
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
#define USE_V2V 0                            // 1: ESP-NOW beacons to and from nearby units, pre-crash warnings (see above).
                                             //    Wi-Fi and BLE together: choose the "Huge APP" partition scheme
#define V2V_RELAY 1                          // 1: re-broadcast beacons heard directly, once each, at most 20 a second
#define V2V_CHANNEL 1                        // Wi-Fi channel every unit uses (with USE_WIFI 1 the router's channel applies)
#define V2V_KIND 'B'                         // what the unit is fitted to: B two-wheeler, C car, T truck or bus, A ambulance
#define V2V_PIN_IND_L -1                     // optional indicator lamp inputs (through a divider or optocoupler to 3.3 V);
#define V2V_PIN_IND_R -1                     //    -1: not fitted, the indicator flag comes from a sustained lean instead
const uint32_t CARRY_MAX_MIN = 180;          // stop advertising the record after 3 hours (battery), see README
#ifndef WOKWI_SIM
#define WOKWI_SIM 0                          // 1: build for the Wokwi simulator (hardware/wokwi/README.md); keep 0 for a real board
#endif
const char* SOS_NUMBER = "+910000000000";    // SMS gateway phone number (docs/sms-gateway.md) or a family member
const char* UNIT_ID    = "unit-001";         // shown on the hospital desk; use the rider's profile id to attach medical info
#if USE_WIFI
const char* WIFI_SSID  = "your-wifi";
const char* WIFI_PASS  = "your-password";
const char* SERVER_URL = "http://192.168.1.10:8080/api/incidents";   // plain HTTP: LAN demo, or put your own TLS proxy in front
#endif
// ------------------------------------------

#if WOKWI_SIM                                // the simulator has no modem, no Bluetooth and no network to post to
#undef USE_SIM800
#define USE_SIM800 0
#undef USE_WIFI
#define USE_WIFI 0
#undef USE_CARRYOUT
#define USE_CARRYOUT 0
#undef USE_V2V
#define USE_V2V 0
#undef USE_SIDESIGHT
#define USE_SIDESIGHT 0
#endif

#if USE_WIFI
#include <WiFi.h>
#include <HTTPClient.h>
#endif
#if USE_V2V
#if !USE_WIFI
#include <WiFi.h>
#endif
#include <esp_now.h>
#include <esp_wifi.h>
#include "v2v_logic.h"
#endif

#define SVC_UUID "6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define TX_UUID  "6e1a0002-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define RX_UUID  "6e1a0003-7c3a-4b8e-9a51-6f2d0c0ffee1"
// Assisted carry-out (lib/carryout.js has the same UUIDs; tests/carryout.test.js checks they match)
#define CARRY_SVC_UUID "6e1a0010-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define CARRY_REC_UUID "6e1a0011-7c3a-4b8e-9a51-6f2d0c0ffee1"

const int PIN_BUZZER = 25, PIN_BUTTON = WOKWI_SIM ? 4 : 0, PIN_LED = 2;   // Wokwi's DevKit v1 has no GPIO0 pin to wire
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
  if (!BLE.begin("FallGuard-Unit")) { Serial.println("BLE init failed"); return; }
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
  BLEDevice::init("FallGuard-Unit");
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
  BLEAdvertisementData sr; sr.setName("FallGuard-Unit"); adv->setScanResponseData(sr); adv->setScanResponse(true);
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
uint8_t mpuWho() {                           // WHO_AM_I: 0x68 MPU6050, 0x70 MPU6500 (many "MPU6050" boards now carry one)
  Wire.beginTransmission(MPU); Wire.write(0x75);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom((int)MPU, 1) != 1) return 0;
  return Wire.read();
}
void buzz(bool on) { digitalWrite(PIN_BUZZER, on); digitalWrite(PIN_LED, on); }

#if USE_V2V
// ---------------- V2V: ESP-NOW beacons and pre-crash approach warnings (v2v_logic.h, lib/v2v.js, lib/approach.js) ----------------
// Every 100 ms: broadcast our beacon (random ID changed every 10 minutes, position carried forward from the phone's last
// fix, heading from successive fixes, flags from Motion), hand the beacons heard since the last tick to the tracker
// (de-duplicated by ID and sequence; hop-0 beacons relayed once), and tell the phone "A,..." when the warning changes,
// repeated every second while it lasts. The phone shows it (public/index.html approachBanner). Not tested on a board.
bool readGyro(float g[3]) {                  // in deg/s, +-500 deg/s range (65.5 LSB per deg/s)
  Wire.beginTransmission(MPU); Wire.write(0x43);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU, 6) != 6) return false;
  for (int i = 0; i < 3; i++) { int16_t r = (Wire.read() << 8) | Wire.read(); g[i] = r / 65.5f; }
  return true;
}
v2v::Motion v2vMotion; v2v::Relay v2vRelay; v2v::Own v2vOwn; v2v::Tracker v2vTracker;
static bool v2vOk = false, v2vHaveOrigin = false; static double v2vLat0 = 0, v2vLon0 = 0;
static uint32_t v2vId = 0, v2vIdAt = 0, v2vTickAt = 0, v2vSentAt = 0; static uint16_t v2vSeq = 0; static int v2vLevel = 0;
static char v2vLast[24] = "";
static const uint8_t V2V_BCAST[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
// Packets arrive on the Wi-Fi task: queue them with their arrival time and hand them to the tracker from loop().
static v2v::Packet v2vQ[16]; static volatile int v2vHead = 0, v2vTail = 0; portMUX_TYPE v2vMux = portMUX_INITIALIZER_UNLOCKED;
static void v2vQueue(const uint8_t* d, int n) {
  if (n != v2v::LEN) return;
  portENTER_CRITICAL(&v2vMux);
  int nx = (v2vHead + 1) % 16;
  if (nx != v2vTail) { memcpy(v2vQ[v2vHead].d, d, v2v::LEN); v2vQ[v2vHead].at = millis(); v2vHead = nx; }
  portEXIT_CRITICAL(&v2vMux);
}
static bool v2vPop(v2v::Packet& p) {
  portENTER_CRITICAL(&v2vMux);
  bool ok = v2vTail != v2vHead;
  if (ok) { p = v2vQ[v2vTail]; v2vTail = (v2vTail + 1) % 16; }
  portEXIT_CRITICAL(&v2vMux);
  return ok;
}
#if ESP_ARDUINO_VERSION_MAJOR >= 3
static void v2vRecv(const esp_now_recv_info_t* info, const uint8_t* d, int n) { (void)info; v2vQueue(d, n); }   // core 3.x / 4.x
#else
static void v2vRecv(const uint8_t* mac, const uint8_t* d, int n) { (void)mac; v2vQueue(d, n); }                  // core 2.x
#endif
void v2vSetup() {
#if V2V_PIN_IND_L >= 0 && V2V_PIN_IND_R >= 0
  pinMode(V2V_PIN_IND_L, INPUT); pinMode(V2V_PIN_IND_R, INPUT);
#endif
  mpuWrite(0x1B, 0x08);                      // gyro +-500 deg/s, for the lean
  WiFi.mode(WIFI_STA);
#if !USE_WIFI
  esp_wifi_set_channel(V2V_CHANNEL, WIFI_SECOND_CHAN_NONE);
#endif
  if (esp_now_init() != ESP_OK) { Serial.println("ESP-NOW init failed: V2V off"); return; }
  esp_now_register_recv_cb(v2vRecv);
  esp_now_peer_info_t peer; memset(&peer, 0, sizeof peer); memcpy(peer.peer_addr, V2V_BCAST, 6); peer.channel = 0; peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) { Serial.println("ESP-NOW broadcast peer failed: V2V off"); return; }
  v2vId = esp_random(); v2vIdAt = millis(); v2vOk = true;
  Serial.println("V2V over ESP-NOW on");
}
// every 10 ms from loop(): returns true while the buzzer should sound for a level-2 approach warning
bool v2vStep(uint32_t now, const float a[3], float kmh) {
  if (!v2vOk) return false;
  float g[3] = {0, 0, 0}; readGyro(g);
#if V2V_PIN_IND_L >= 0 && V2V_PIN_IND_R >= 0
  static uint32_t indL = 0, indR = 0;        // the lamps blink: "on" = lit in the last 800 ms; both = hazard lights, not a turn
  if (digitalRead(V2V_PIN_IND_L)) indL = now;
  if (digitalRead(V2V_PIN_IND_R)) indR = now;
  bool l = indL && now - indL < 800, r = indR && now - indR < 800;
  v2vMotion.setIndicator(l && !r ? 'L' : r && !l ? 'R' : 0);
#endif
  v2vMotion.step(now, a[0], a[1], a[2], g[0], g[1], g[2], kmh);
  if (now - v2vTickAt >= 100) {
    v2vTickAt = now;
    if (now - v2vIdAt > 600000UL) { v2vId = esp_random(); v2vIdAt = now; }   // new random ID every 10 minutes
    bool haveOwn = v2vOwn.fresh(now); double la = 0, lo = 0, x = 0, y = 0;
    if (haveOwn) {
      v2vOwn.position(now, la, lo);
      if (v2vHaveOrigin) v2v::toLocal(v2vLat0, v2vLon0, la, lo, x, y);
      if (!v2vHaveOrigin || x * x + y * y > 5000.0 * 5000.0) {   // local frame around us; start again 5 km on
        v2vLat0 = la; v2vLon0 = lo; v2vHaveOrigin = true; x = y = 0; v2vTracker.clear();
      }
    }
    v2v::Packet pk;
    while (v2vPop(pk)) {
      v2v::Info b; if (!v2v::decode(pk.d, v2v::LEN, b)) continue;
      bool fresh, relay; v2vRelay.accept(pk.at, b.id, b.seq, b.hop, v2vId, fresh, relay);
      if (!fresh) continue;
#if V2V_RELAY
      if (relay) { pk.d[22] = 1; v2v::put16(pk.d + 25, v2v::crc16(pk.d, 25)); esp_now_send(V2V_BCAST, pk.d, v2v::LEN); }
#endif
      if (!v2vHaveOrigin) continue;
      v2v::Beacon t; t.id = b.id; v2v::toLocal(v2vLat0, v2vLon0, b.lat, b.lon, t.x, t.y); t.kmh = b.kmh; t.hdg = b.hdg; t.kind = b.kind;
      t.v2 = true; t.brake = b.brake; t.decel = b.decel; t.ind = b.ind; t.parked = b.parked;
      v2vTracker.hear(t, pk.at);
    }
    if (haveOwn) {                           // our own beacon
      v2v::Info me; me.id = v2vId; me.lat = la; me.lon = lo; me.kmh = v2vOwn.kmh; me.hdg = v2vOwn.hdg; me.kind = V2V_KIND;
      me.brake = v2vMotion.brake; me.decel = v2vMotion.decel(); me.ind = v2vMotion.ind(); me.parked = v2vMotion.parked; me.lean = v2vMotion.lean;
      me.hop = 0; me.seq = v2vSeq++;
      uint8_t u[v2v::LEN]; v2v::encode(me, u); esp_now_send(V2V_BCAST, u, v2v::LEN);
    }
    v2v::Event ev;
    if (haveOwn) { v2v::OwnState o{x, y, v2vOwn.kmh, v2vOwn.hdg}; ev = v2vTracker.tick(o, now); }
    char m[24]; v2v::message(ev, m, sizeof m);
    if (strcmp(m, v2vLast) != 0 || (ev.level && now - v2vSentAt >= 1000)) { emit(m, nullptr); strcpy(v2vLast, m); v2vSentAt = now; }
    v2vLevel = ev.level;
  }
  return v2vLevel >= 2 && (now / 150) % 2;
}
#endif

// ---------------- fallbacks when no phone answers ----------------
// The compact crash code (at most 160 characters), the same for the SMS and the Bluetooth carry-out:
// GHC2|lat,lon|epoch_s|severity|blood|rider|CRC + map link (sms_code.h) -> decoded by lib/triage.js decodeSms
// (server SMS webhooks, /api/sms-inbound, /api/carryout). The same code goes by SMS and over Bluetooth.
bool buildCode(char* msg, size_t n, uint32_t now) {
  return rr::formatSosSms(msg, n, logic.lat, logic.lon, (unsigned long)logic.crashEpoch(now),
                          logic.severity()[0] == 'c' ? 'C' : 'S', "-", UNIT_ID) > 0;
}

void sendSms(uint32_t now) {
#if USE_SIM800 || WOKWI_SIM
  if (logic.lat == 0 && logic.lon == 0) { emit("X,sms_no_location", nullptr); return; }
  char msg[161];
  if (!buildCode(msg, sizeof msg, now)) { emit("X,sms_too_long", nullptr); return; }
#if WOKWI_SIM                                // no SIM800L in Wokwi: show the exact text the modem would send
  Serial.print("# SIMULATED SMS (no modem) to "); Serial.print(SOS_NUMBER); Serial.println(":");
  Serial.print("# "); Serial.println(msg);
  emit("X,sms_sent", nullptr);
  return;
#endif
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
  if (CARRY_ALWAYS && logic.state == rr::ALARM && prev != rr::ALARM && !logic.asking) carryStart(now);   // every confirmed crash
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

#if WOKWI_SIM
// ---------------- Wokwi only: a SIMULATED phone, a scripted crash and a countdown line ----------------
// The phone sends "S,40,..." once a second while the unit is idle (riding), "S,0,..." after an impact (the bike has
// stopped) and nothing once a crash is confirmed (the phone broke), so the unit runs its own 15 s countdown and SOS.
// The clock starts at a made-up time. Serial commands: I = scripted crash (6 g knock, then on its side and still for
// 4 s, fed to the same logic in place of the sensor), G = print the current sensor reading in g.
const unsigned long SIM_EPOCH0 = 1797897600UL;   // SIMULATED clock start (22 Dec 2026, 00:00 UTC)
uint32_t simPhoneAt = 0, simInjectAt = 0, simAlarmAt = 0, simLastLeft = 0; bool simInject = false;
void simPhoneStep(uint32_t now) {
  if (now - simPhoneAt < 1000 || logic.state == rr::ALARM) return;
  simPhoneAt = now; char m[48];
  snprintf(m, sizeof m, "S,%d,20.29970,85.86260,%lu", logic.state == rr::IDLE ? 40 : 0, SIM_EPOCH0 + now / 1000);
  logic.onPhoneMessage(now, m); bumpSpeed.onPhoneMessage(now, m);
}
void simAccel(uint32_t now, float a[3]) {        // the scripted crash overrides the sensor while it runs
  if (!simInject) return;
  uint32_t t = now - simInjectAt;
  if (t > 4000) { simInject = false; return; }
  if (t < 30) { a[0] = 6; a[1] = 0; a[2] = 1; } else { a[0] = 1; a[1] = 0; a[2] = 0; }
}
void simCountdown(uint32_t now) {
  if (logic.state != rr::ALARM) { simAlarmAt = 0; return; }
  if (!simAlarmAt) { simAlarmAt = now; simLastLeft = 99; }
  uint32_t left = (15999 - (now - simAlarmAt)) / 1000;
  if (now - simAlarmAt < 15000 && left != simLastLeft) {
    simLastLeft = left; Serial.print("# countdown: "); Serial.print(left + 1); Serial.println(" s to SOS (press the green button to cancel)");
  }
}
#endif

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUZZER, OUTPUT); pinMode(PIN_LED, OUTPUT); pinMode(PIN_BUTTON, INPUT_PULLUP);
  Wire.begin(21, 22, 400000);
  mpuWrite(0x6B, 0x00);   // wake
  mpuWrite(0x1A, 0x03);   // DLPF ~44 Hz: removes engine buzz but keeps the impact peak
  mpuWrite(0x1C, 0x18);   // +-16 g
  const uint8_t who = mpuWho();
  if (who && who != 0x68) mpuWrite(0x1D, 0x03);   // MPU6500 family: register 0x1A no longer filters the accelerometer, 0x1D does (~41 Hz)
  float a[3]; mpuOk = readAccel(a);
  if (mpuOk) { Serial.print("# sensor id 0x"); Serial.println(who, HEX); }
  Serial.println(mpuOk ? "MPU6050 ok" : "MPU6050 NOT FOUND: check SDA 21 / SCL 22 / 3V3");
#if USE_SIM800
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
#endif
#if WOKWI_SIM
  Serial.println("# WOKWI_SIM build: SIMULATED phone at 40 km/h; type I for a scripted crash, or move the MPU6050 sliders");
#else
  bleSetup();
#endif
#if USE_V2V
  v2vSetup();
#endif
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
          if (logging) { Serial.print("# Fall Guard ride log v1 | mount=frame | device=crash-unit "); Serial.print(UNIT_ID); Serial.println(" | rate=50"); Serial.println("t_ms,ax,ay,az,speed_ms,lat,lon,event"); }
        }
#if WOKWI_SIM
        else if (line[0] == 'I' && line[1] == 0) { simInject = true; simInjectAt = millis(); Serial.println("# scripted crash: 6 g knock, then on its side"); }
        else if (line[0] == 'G' && line[1] == 0) {
          float g[3]; if (readAccel(g)) { Serial.print("# accel g: "); Serial.print(g[0], 2); Serial.print(", "); Serial.print(g[1], 2); Serial.print(", "); Serial.println(g[2], 2); }
          else Serial.println("# accel: no reading");
        }
#endif
        else enqueue(line);
      }
    }
    else if (lineLen < 39) line[lineLen++] = ch;
  }
  char msg[40];
  while (dequeue(msg)) {
    logic.onPhoneMessage(millis(), msg); bumpSpeed.onPhoneMessage(millis(), msg);
#if USE_V2V
    v2vOwn.onPhoneMessage(millis(), msg);
#endif
  }

  if ((int32_t)(millis() - next) < 0) return;
  next += 10;                                  // 100 Hz
  uint32_t now = millis();
  float a[3]; if (!readAccel(a)) return;
#if WOKWI_SIM
  simPhoneStep(now); simAccel(now, a); simCountdown(now);
#endif
  bool b = logic.step(now, a[0], a[1], a[2], digitalRead(PIN_BUTTON) == LOW);
#if USE_SIDESIGHT
  if (sideSightStep(now, bumpSpeed.kmh(now), false)) b = true;
#endif
#if USE_V2V
  if (v2vStep(now, a, bumpSpeed.kmh(now))) b = true;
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
