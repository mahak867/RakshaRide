/*
 * RakshaRide: bike crash unit (ESP32 + MPU6050, about Rs 500)
 *
 * Mounted on the bike frame, it detects a crash more reliably than a phone in a pocket,
 * and still raises the alarm if the phone is thrown or broken in the crash.
 * The detection logic lives in crash_logic.h (tested on a laptop: hardware/test/).
 *
 * Talks to the rider app over BLE (Web Bluetooth):
 *   service  6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1
 *   notify   6e1a0002-...  device -> phone   (H, K, X, C, F messages; see crash_logic.h)
 *   write    6e1a0003-...  phone -> device   (S, A, X)
 * The same messages also work over USB serial at 115200 baud, so you can bench-test with
 * the Arduino Serial Monitor and no phone: type  S,40,20.2997,85.8626,0  then knock and tip the board.
 *
 * If no phone takes over within 15 s of a confirmed crash, the unit:
 *   - sounds a continuous siren to draw bystanders (always)
 *   - sends the GHC1 SMS with a SIM800L                       (USE_SIM800 1)
 *   - posts the incident to the RakshaRide server over Wi-Fi  (USE_WIFI 1)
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

// ---------------- settings ----------------
#define USE_SIM800 0                         // 1 if a SIM800L is fitted
#define USE_WIFI   0                         // 1 to post incidents straight to the server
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

const int PIN_BUZZER = 25, PIN_BUTTON = 0, PIN_LED = 2;
const uint8_t MPU = 0x68;
volatile bool connected = false;
bool mpuOk = false;

void bleSend(const char* msg);
void emit(const char* msg, void*) { bleSend(msg); Serial.println(msg); }
rr::CrashLogic logic(emit, nullptr);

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

// ---------------- BLE, for either core API ----------------
#if ESP_ARDUINO_VERSION_MAJOR >= 4
static const BLEUUID SVC(SVC_UUID), TXU(TX_UUID), RXU(RX_UUID);
BLECharacteristic txChr;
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
  srv.start();
  BLEAdvertising adv = BLE.getAdvertising(); adv.addServiceUUID(SVC); adv.start();
}
#else
BLECharacteristic* txChr = nullptr;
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
  BLEAdvertising* adv = BLEDevice::getAdvertising(); adv->addServiceUUID(SVC_UUID); adv->start();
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
void sendSms(uint32_t now) {
#if USE_SIM800
  if (logic.lat == 0 && logic.lon == 0) { emit("X,sms_no_location", nullptr); return; }
  char msg[161];
  // GHC1|lat,lon|epoch_s|severity|blood|rider  -> decoded by the server's /api/sms-inbound
  snprintf(msg, sizeof msg, "GHC1|%.5f,%.5f|%lu|%c|-|%s https://maps.google.com/?q=%.5f,%.5f",
           logic.lat, logic.lon, (unsigned long)logic.crashEpoch(now), logic.severity()[0] == 'c' ? 'C' : 'S', UNIT_ID, logic.lat, logic.lon);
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
    if (ch == '\n' || ch == '\r') { if (lineLen) { line[lineLen] = 0; enqueue(line); lineLen = 0; } }
    else if (lineLen < 39) line[lineLen++] = ch;
  }
  char msg[40];
  while (dequeue(msg)) logic.onPhoneMessage(millis(), msg);

  if ((int32_t)(millis() - next) < 0) return;
  next += 10;                                  // 100 Hz
  uint32_t now = millis();
  float a[3]; if (!readAccel(a)) return;
  buzz(logic.step(now, a[0], a[1], a[2], digitalRead(PIN_BUTTON) == LOW));
  if (logic.takeSos()) { sendSms(now); postIncident(now); next = millis(); }
}
