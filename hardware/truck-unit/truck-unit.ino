/*
 * RakshaRide SideSight truck unit: tells a truck or bus driver that a two-wheeler is in a blind spot, and tells the rider.
 * Logic: blindspot_logic.h (the same code as lib/blindspot.js, checked line for line by tests/blindspot.test.js).
 *
 * One ESP32 DevKit v1 per receiver position. Set ROLE and NODE below for each board:
 *   ROLE_MAIN (one per truck, at the left mirror, wired to the cab): scans for rider beacons itself, collects what the
 *     other receivers hear over ESP-NOW, runs the zone logic every 100 ms, drives the cab lights and buzzer, sends
 *     "Z,<zone>,<level>,<src>,<n>" to the cab phone (public/truck.html) over Bluetooth, and broadcasts a warning
 *     advert ('W','R', rider id, zone, level) so the rider's own unit can buzz.
 *   ROLE_NODE (the other positions): scans, keeps only RakshaRide beacons, reads its ultrasonic sensor if it has one,
 *     and sends both to the main unit over ESP-NOW (no cable along the trailer; a production fit would use a wired bus).
 *
 * Wiring (main unit): GPIO 25 buzzer (through a transistor), GPIO 26 left LED, GPIO 27 right LED, GPIO 32 / 33 left / right
 * indicator inputs (active LOW, through an opto-coupler from the 24 V indicator lamp: never wire 24 V to the ESP32),
 * GPIO 14 reverse-lamp input (active LOW, opto-coupled). Ultrasonic JSN-SR04T on any unit with a sensor: GPIO 5 trigger,
 * GPIO 18 echo (through a 5 V to 3.3 V divider).
 *
 * Truck speed comes from the cab phone (S,<kmh>); without it the unit assumes 0 km/h, which is the most cautious case
 * (sensor-only cautions stay on). Indicator and reverse can also come from the phone (I,<0|L|R> and V,<0|1>).
 *
 * Needs ESP32 Arduino core 3.x (BLEDevice API). Thresholds were set on SIMULATED passes; re-tune on the bench
 * (docs/blindspot.md) before fitting it to a truck.
 */
#include "esp_arduino_version.h"
#if ESP_ARDUINO_VERSION_MAJOR >= 4
#error "The SideSight truck unit is written for ESP32 Arduino core 3.x (BLEDevice API)."
#endif
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>
#include <BLE2902.h>
#include <WiFi.h>
#include <esp_now.h>
#include "blindspot_logic.h"

#define ROLE_MAIN 1
#define ROLE_NODE 2
#define ROLE ROLE_MAIN          // ROLE_NODE on every board except the one at the left mirror
#define NODE "LF"               // this board's position: LF LM LR RF RR F B (must match NODES below)

static const bs::Node NODES[] = {   // same as NODES_DEFAULT in lib/blindspot.js
  {"LF", 0, -71, -76, 0}, {"LM", 0, -71, -76, 300}, {"LR", 0, -71, -76, 0},
  {"RF", 1, -71, -76, 0}, {"RR", 1, -71, -76, 0}, {"F", 2, -68, -75, 200}, {"B", 3, -70, -77, 300},
};
static const int N_NODES = sizeof NODES / sizeof NODES[0];
static int myNode = -1;

const int PIN_TRIG = 5, PIN_ECHO = 18, PIN_BUZZER = 25, PIN_LED_L = 26, PIN_LED_R = 27, PIN_IND_L = 32, PIN_IND_R = 33, PIN_REV = 14;
#define SVC_UUID "6e1a0101-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define TX_UUID  "6e1a0102-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define RX_UUID  "6e1a0103-7c3a-4b8e-9a51-6f2d0c0ffee1"

// What a node sends the main unit (ESP-NOW, 12 bytes).
struct __attribute__((packed)) Obs { uint8_t magic[2]; uint8_t kind; uint8_t node; uint32_t id; int8_t rssi; uint8_t kmh; uint16_t cm; };
static const uint8_t BCAST[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};

// Observations arrive on the Bluetooth and Wi-Fi tasks; the main loop feeds them to the logic.
static Obs ring[64]; static volatile int rHead = 0, rTail = 0;
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static void push(const Obs& o) { portENTER_CRITICAL(&mux); int n = (rHead + 1) % 64; if (n != rTail) { ring[rHead] = o; rHead = n; } portEXIT_CRITICAL(&mux); }
static bool pop(Obs& o) { bool ok = false; portENTER_CRITICAL(&mux); if (rTail != rHead) { o = ring[rTail]; rTail = (rTail + 1) % 64; ok = true; } portEXIT_CRITICAL(&mux); return ok; }

static void onRecv(const esp_now_recv_info_t*, const uint8_t* d, int len) {
  if (len != (int)sizeof(Obs) || d[0] != 'R' || d[1] != 'S') return;
  Obs o; memcpy(&o, d, sizeof o); push(o);
}
static void sendObs(const Obs& o) {
  if (ROLE == ROLE_MAIN) push(o); else esp_now_send(BCAST, (const uint8_t*)&o, sizeof o);
}

class ScanCB : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice d) override {
    if (!d.haveManufacturerData() || !d.haveRSSI()) return;
    auto md = d.getManufacturerData();
    uint8_t b[8]; if (md.length() != 8) return;
    for (int i = 0; i < 8; i++) b[i] = (uint8_t)md[i];
    uint32_t id; float kmh; bool sos;
    if (!bs::parseBeacon(b, 8, id, kmh, sos)) return;
    Obs o = {{'R', 'S'}, 'b', (uint8_t)myNode, id, (int8_t)d.getRSSI(), (uint8_t)(kmh < 0 ? 255 : kmh), 0};
    sendObs(o);
  }
};

// ---------------- main unit only ----------------
static bs::Core core;
static BLECharacteristic* txChr = nullptr;
static bool connected = false;
static char inbox[4][24]; static volatile int inHead = 0, inTail = 0;
static float phoneKmh = -1; static int phoneInd = 0; static bool phoneRev = false;

static void cabSend(const char* m) { Serial.println(m); if (connected && txChr) { txChr->setValue((uint8_t*)m, strlen(m)); txChr->notify(); } }
static void onEvent(const bs::Event& e, void*) { char m[24]; snprintf(m, sizeof m, "Z,%c,%d,%d,%d", e.zone, e.level, e.src, e.n); cabSend(m); }

class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { connected = true; }
  void onDisconnect(BLEServer* s) override { connected = false; s->getAdvertising()->start(); }
};
class RxCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    auto v = c->getValue(); int n = v.length(); if (n > 23) n = 23;
    portENTER_CRITICAL(&mux); int nx = (inHead + 1) % 4;
    if (nx != inTail) { for (int i = 0; i < n; i++) inbox[inHead][i] = v[i]; inbox[inHead][n] = 0; inHead = nx; }
    portEXIT_CRITICAL(&mux);
  }
};
static void phoneMessage(const char* m) {   // S,<kmh>  I,<0|L|R>  V,<0|1>
  if (m[0] == 'S' && m[1] == ',') phoneKmh = atof(m + 2);
  else if (m[0] == 'I' && m[1] == ',') phoneInd = m[2] == 'L' ? 1 : m[2] == 'R' ? 2 : 0;
  else if (m[0] == 'V' && m[1] == ',') phoneRev = m[2] == '1';
}

// The warning advert: one rider at a time, cycling, so each rider's unit hears its own ID within about a second.
static void setAdvert(const uint8_t* payload, int len) {
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  BLEAdvertisementData d; d.setFlags(0x06);
  if (len) { String s; for (int i = 0; i < len; i++) s += (char)payload[i]; d.setManufacturerData(s); }
  adv->stop(); adv->setAdvertisementData(d); adv->start();
}

static int sonarCm() {   // JSN-SR04T: 0 = no echo within about 4.5 m
  digitalWrite(PIN_TRIG, LOW); delayMicroseconds(4); digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(12); digitalWrite(PIN_TRIG, LOW);
  unsigned long us = pulseIn(PIN_ECHO, HIGH, 27000);
  return us ? (int)(us / 58) : 0;
}

void setup() {
  Serial.begin(115200);
  for (int k = 0; k < N_NODES; k++) if (!strcmp(NODES[k].name, NODE)) myNode = k;
  if (myNode < 0) { Serial.println("NODE is not one of LF LM LR RF RR F B"); myNode = 0; }
  pinMode(PIN_TRIG, OUTPUT); pinMode(PIN_ECHO, INPUT);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() == ESP_OK) {
    esp_now_peer_info_t p; memset(&p, 0, sizeof p); memcpy(p.peer_addr, BCAST, 6); p.channel = 0; p.encrypt = false; esp_now_add_peer(&p);
    if (ROLE == ROLE_MAIN) esp_now_register_recv_cb(onRecv);
  } else Serial.println("ESP-NOW init failed");

  BLEDevice::init(ROLE == ROLE_MAIN ? "RakshaRide-Truck" : "RakshaRide-Node");
  if (ROLE == ROLE_MAIN) {
    pinMode(PIN_BUZZER, OUTPUT); pinMode(PIN_LED_L, OUTPUT); pinMode(PIN_LED_R, OUTPUT);
    pinMode(PIN_IND_L, INPUT_PULLUP); pinMode(PIN_IND_R, INPUT_PULLUP); pinMode(PIN_REV, INPUT_PULLUP);
    core.begin(NODES, N_NODES, onEvent, nullptr);
    BLEServer* srv = BLEDevice::createServer(); srv->setCallbacks(new ServerCB());
    BLEService* svc = srv->createService(SVC_UUID);
    txChr = svc->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY); txChr->addDescriptor(new BLE2902());
    svc->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR)->setCallbacks(new RxCB());
    svc->start();
    BLEAdvertising* adv = BLEDevice::getAdvertising();
    BLEAdvertisementData sr; sr.setCompleteServices(BLEUUID(SVC_UUID)); sr.setName("RakshaRide-Truck"); adv->setScanResponseData(sr);
    adv->setScanResponse(true); setAdvert(nullptr, 0);
  }
  BLEScan* scan = BLEDevice::getScan();
  scan->setAdvertisedDeviceCallbacks(new ScanCB(), true);   // every packet, duplicates included: we need each RSSI
  scan->setActiveScan(false); scan->setInterval(100); scan->setWindow(90);
  scan->start(0, nullptr, false);
  Serial.printf("SideSight %s unit at %s\n", ROLE == ROLE_MAIN ? "main" : "node", NODES[myNode].name);
}

void loop() {
  static uint32_t nextTick = millis(), nextSonar = millis(), nextAdv = 0; static int advSlot = 0; static bool advOn = false;
  uint32_t now = millis();
  if (NODES[myNode].depth && (int32_t)(now - nextSonar) >= 0) {   // ultrasonic every 100 ms
    nextSonar = now + 100;
    Obs o = {{'R', 'S'}, 's', (uint8_t)myNode, 0, 0, 0, (uint16_t)sonarCm()};
    sendObs(o);
  }
  if (ROLE != ROLE_MAIN) { delay(5); return; }

  char m[24];
  while (true) {
    bool got = false; portENTER_CRITICAL(&mux);
    if (inTail != inHead) { strcpy(m, inbox[inTail]); inTail = (inTail + 1) % 4; got = true; }
    portEXIT_CRITICAL(&mux);
    if (!got) break;
    phoneMessage(m);
  }
  Obs o;
  while (pop(o)) {
    if (o.kind == 'b') core.observe(now, o.node, o.id, o.rssi, o.kmh == 255 ? -1.0f : (float)o.kmh);
    else if (o.kind == 's') core.sonar(now, o.node, o.cm);
  }
  if ((int32_t)(now - nextTick) < 0) { delay(2); return; }
  nextTick += 100;
  int ind = digitalRead(PIN_IND_L) == LOW ? 1 : digitalRead(PIN_IND_R) == LOW ? 2 : phoneInd;
  core.setTruck(phoneKmh, ind, digitalRead(PIN_REV) == LOW || phoneRev);
  core.tick(now);

  // cab lights and buzzer: left LED for L, right LED for R, both for front or rear; buzzer pulses at level 2
  int lvl[4]; for (int z = 0; z < 4; z++) lvl[z] = core.out[z].level;
  bool blink = (now / 250) % 2;
  digitalWrite(PIN_LED_L, (lvl[0] || lvl[2] || lvl[3]) ? HIGH : LOW);
  digitalWrite(PIN_LED_R, (lvl[1] || lvl[2] || lvl[3]) ? HIGH : LOW);
  digitalWrite(PIN_BUZZER, (lvl[0] == 2 || lvl[1] == 2 || lvl[2] == 2 || lvl[3] == 2) && blink ? HIGH : LOW);

  if ((int32_t)(now - nextAdv) >= 0) {   // rotate the warning advert every 300 ms
    nextAdv = now + 300;
    uint32_t ids[bs::MAX_RIDERS]; char zs[bs::MAX_RIDERS]; int ls[bs::MAX_RIDERS];
    int n = core.riderWarnings(ids, zs, ls, bs::MAX_RIDERS);
    if (n) { uint8_t p[9]; advSlot = (advSlot + 1) % n; bs::warningPayload(p, ids[advSlot], zs[advSlot], ls[advSlot]); setAdvert(p, 9); }
    else if (advOn) setAdvert(nullptr, 0);
    advOn = n > 0;
  }
}
