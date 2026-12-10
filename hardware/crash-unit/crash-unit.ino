/*
 * RakshaRide — bike crash unit (ESP32 + MPU6050, ~Rs 500)
 *
 * Mounted on the bike frame, it detects a crash more reliably than a phone in a pocket,
 * and still raises the alarm if the phone is thrown or broken in the crash.
 *
 * Same two-stage logic as lib/detector.js:
 *   1. impact >= 4 g while the bike was moving (phone GPS speed > 15 km/h, or engine/road vibration if the phone is gone)
 *   2. within 6 s: frame tilted >= 50 deg from its riding attitude AND still for 2.5 s  -> CRASH
 * A pothole (bike stays upright) or a knock while parked (not moving) is rejected.
 *
 * BLE (to the rider PWA via Web Bluetooth):
 *   service  6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1
 *   notify   6e1a0002-...  device -> phone, short CSV (fits a 20-byte BLE packet):
 *            "H,<uptime_s>"            heartbeat every 5 s
 *            "K,<g*10>"                impact candidate, checking
 *            "X,<reason>"              rejected / cancelled
 *            "C,<g*10>,<tilt>,<kmh>"   CRASH confirmed
 *   write    6e1a0003-...  phone -> device:
 *            "S,<kmh>,<lat>,<lon>,<epoch_s>"  once a second while riding
 *            "A"  phone has taken over (it runs the 20 s countdown and sends the SOS)
 *            "X"  rider cancelled on the phone
 *
 * If the phone does not acknowledge a crash within 15 s, the buzzer sounds continuously
 * (draws bystanders) and, with the optional SIM800L, the unit sends the GHC1 SMS itself
 * using the last location the phone wrote.  Press the button to cancel at any time.
 *
 * Board: "ESP32 Dev Module" (Arduino-ESP32 core 2.x/3.x). No extra libraries needed.
 * Wiring: MPU6050 SDA->21, SCL->22, VCC->3V3, GND->GND. Buzzer (active) ->25. Button -> GPIO0 (BOOT).
 *         Optional SIM800L: TX->16, RX->17, own 4 V / 2 A supply.
 */
#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>

#define USE_SIM800 0                       // set to 1 if a SIM800L is fitted
const char* SOS_NUMBER = "+910000000000";  // SMS gateway or emergency contact

const int PIN_BUZZER = 25, PIN_BUTTON = 0, PIN_LED = 2;
const uint8_t MPU = 0x68;

const float IMPACT_G = 4.0, MIN_SPEED_KMH = 15.0, TILT_DEG = 50.0, STILL_DEV_G = 0.15, VIBRATION_STD_G = 0.06;
const uint32_t CONFIRM_MS = 6000, STILL_MS = 2500, PHONE_ACK_MS = 15000, PHONE_FRESH_MS = 3000;

#define SVC_UUID  "6e1a0001-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define TX_UUID   "6e1a0002-7c3a-4b8e-9a51-6f2d0c0ffee1"
#define RX_UUID   "6e1a0003-7c3a-4b8e-9a51-6f2d0c0ffee1"

BLECharacteristic* tx = nullptr;
volatile bool connected = false;

// state written by the phone
volatile float phoneKmh = 0; volatile double phoneLat = 0, phoneLon = 0; volatile uint32_t phoneEpoch = 0, phoneAt = 0;
volatile bool phoneAck = false, phoneCancel = false;

// detector state
float grav[3] = {0, 0, 1};           // slow average of the accel vector = riding attitude
float magBuf[200]; int magIdx = 0;   // last 2 s of |a| for the vibration check
enum { IDLE, CANDIDATE, ALARM } state = IDLE;
uint32_t candAt = 0, stillSince = 0, alarmAt = 0; float peakG = 0, candGrav[3], candKmh = 0;
bool smsSent = false;

void notify(const String& s) { if (tx && connected) { tx->setValue(s.c_str()); tx->notify(); } Serial.println(s); }

class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { connected = true; }
  void onDisconnect(BLEServer* s) override { connected = false; s->getAdvertising()->start(); }
};
class RxCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    String v = String(c->getValue().c_str());
    if (v.startsWith("S,")) {
      float k; double la, lo; unsigned long ep;
      if (sscanf(v.c_str(), "S,%f,%lf,%lf,%lu", &k, &la, &lo, &ep) >= 3) { phoneKmh = k; phoneLat = la; phoneLon = lo; if (ep) phoneEpoch = ep; phoneAt = millis(); }
    } else if (v == "A") phoneAck = true;
    else if (v == "X") phoneCancel = true;
  }
};

void mpuWrite(uint8_t reg, uint8_t val) { Wire.beginTransmission(MPU); Wire.write(reg); Wire.write(val); Wire.endTransmission(); }
bool readAccel(float a[3]) {               // in g, +-16 g range (2048 LSB/g)
  Wire.beginTransmission(MPU); Wire.write(0x3B); if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU, 6) != 6) return false;
  for (int i = 0; i < 3; i++) { int16_t r = (Wire.read() << 8) | Wire.read(); a[i] = r / 2048.0f; }
  return true;
}
float angleDeg(const float* u, const float* v) {
  float d = u[0]*v[0] + u[1]*v[1] + u[2]*v[2], n = sqrtf(u[0]*u[0]+u[1]*u[1]+u[2]*u[2]) * sqrtf(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]);
  if (n < 1e-6) return 0; d /= n; d = d > 1 ? 1 : d < -1 ? -1 : d; return acosf(d) * 57.2958f;
}
float vibrationStd() {
  float m = 0, s = 0; for (float x : magBuf) m += x; m /= 200; for (float x : magBuf) s += (x - m) * (x - m); return sqrtf(s / 200);
}
bool wasMoving() {                         // prefer phone GPS; fall back to engine/road vibration if the phone is silent
  if (millis() - phoneAt < PHONE_FRESH_MS) return phoneKmh >= MIN_SPEED_KMH;
  return vibrationStd() >= VIBRATION_STD_G;
}
void buzz(bool on) { digitalWrite(PIN_BUZZER, on); digitalWrite(PIN_LED, on); }

void sendSms() {
#if USE_SIM800
  if (phoneLat == 0 && phoneLon == 0) return;          // no location known: the buzzer is all we can do
  char msg[160]; uint32_t t = phoneEpoch ? phoneEpoch + (millis() - phoneAt) / 1000 : 0;
  snprintf(msg, sizeof msg, "GHC1|%.5f,%.5f|%lu|C|-|unit SOS road crash. Map: https://maps.google.com/?q=%.5f,%.5f",
           phoneLat, phoneLon, (unsigned long)t, phoneLat, phoneLon, phoneLat, phoneLon);
  Serial2.println("AT+CMGF=1"); delay(300);
  Serial2.print("AT+CMGS=\""); Serial2.print(SOS_NUMBER); Serial2.println("\""); delay(300);
  Serial2.print(msg); Serial2.write(26); delay(3000);
  notify("X,sms_sent");
#endif
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUZZER, OUTPUT); pinMode(PIN_LED, OUTPUT); pinMode(PIN_BUTTON, INPUT_PULLUP);
  Wire.begin(21, 22, 400000);
  mpuWrite(0x6B, 0x00);   // wake
  mpuWrite(0x1A, 0x03);   // DLPF ~44 Hz: removes engine buzz but keeps the impact peak
  mpuWrite(0x1C, 0x18);   // +-16 g
#if USE_SIM800
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
#endif
  for (float& x : magBuf) x = 1.0f;

  BLEDevice::init("RakshaRide-Unit");
  BLEServer* srv = BLEDevice::createServer(); srv->setCallbacks(new ServerCB());
  BLEService* svc = srv->createService(SVC_UUID);
  tx = svc->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY); tx->addDescriptor(new BLE2902());
  BLECharacteristic* rx = svc->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new RxCB());
  svc->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising(); adv->addServiceUUID(SVC_UUID); adv->start();
  buzz(true); delay(80); buzz(false);      // power-on chirp
}

void loop() {
  static uint32_t next = millis(), lastBeat = 0;
  if ((int32_t)(millis() - next) < 0) return;
  next += 10;                              // 100 Hz
  uint32_t now = millis();

  float a[3]; if (!readAccel(a)) return;
  float g = sqrtf(a[0]*a[0] + a[1]*a[1] + a[2]*a[2]);
  magBuf[magIdx] = g; magIdx = (magIdx + 1) % 200;
  bool button = digitalRead(PIN_BUTTON) == LOW;

  if (now - lastBeat > 5000) { lastBeat = now; notify("H," + String(now / 1000)); }

  switch (state) {
    case IDLE:
      if (g < 1.6f) for (int i = 0; i < 3; i++) grav[i] += 0.02f * (a[i] - grav[i]);   // learn riding attitude, ignore jolts
      if (g >= IMPACT_G) {
        if (!wasMoving()) { notify("X,not_moving"); break; }
        state = CANDIDATE; candAt = now; peakG = g; stillSince = 0; candKmh = phoneKmh;
        memcpy(candGrav, grav, sizeof grav);
        notify("K," + String((int)(g * 10)));
      }
      break;

    case CANDIDATE: {
      if (g > peakG) peakG = g;
      bool still = fabsf(g - 1.0f) < STILL_DEV_G && (now - phoneAt > PHONE_FRESH_MS || phoneKmh < 5);
      stillSince = still ? (stillSince ? stillSince : now) : 0;
      if (stillSince && now - stillSince >= STILL_MS && now - candAt > 800) {
        float tilt = angleDeg(candGrav, a);
        if (tilt < TILT_DEG) { state = IDLE; notify("X,upright"); break; }
        state = ALARM; alarmAt = now; phoneAck = phoneCancel = false; smsSent = false;
        notify("C," + String((int)(peakG * 10)) + "," + String((int)tilt) + "," + String((int)candKmh));
      } else if (now - candAt > CONFIRM_MS) { state = IDLE; notify("X,kept_moving"); }
      break;
    }

    case ALARM:
      if (button || phoneCancel) { buzz(false); state = IDLE; notify("X,cancelled"); break; }
      if (phoneAck) {                                    // phone runs the countdown and the SOS; short local beeps
        buzz((now / 500) % 2 && now - alarmAt < 20000);
        if (now - alarmAt > 60000) { buzz(false); state = IDLE; }   // re-arm after a minute
        break;
      }
      // No phone: beep for 15 s so the rider can cancel, then a continuous siren + SMS.
      if (now - alarmAt < PHONE_ACK_MS) buzz((now / 250) % 2);
      else { buzz(true); if (!smsSent) { smsSent = true; sendSms(); } }
      break;
  }
}
