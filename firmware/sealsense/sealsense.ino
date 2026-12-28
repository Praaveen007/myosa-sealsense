/*
 * SealSense - cryptographically authenticated, tamper-evident smart seal
 * MYOSA 7.0 (IEEE Sensors Council, IEEE APSCON 2027) - Team ByteForge
 *
 * Board : ESP32 DevKit (WROOM-32) or the MYOSA motherboard.
 *         Arduino IDE: board "ESP32 Dev Module",
 *         Tools > Partition Scheme > "Huge APP (3MB No OTA/1MB SPIFFS)".
 *         Builds with the esp32 core 3.3.x and 4.0.x.
 * Sensors: MPU6050, BMP180, APDS9960, SSD1306 OLED (MYOSA Arduino libraries)
 * Added : lid microswitch on PIN_LID_SWITCH, buzzer, Li-Po battery
 * Libs  : MYOSA Arduino libraries, PubSubClient (if USE_WIFI)
 *
 * Files:
 *   sealcrypto.c  SHA-256 and HMAC with midstates   } portable C, also used by
 *   seallog.c     record format and hash chain      } the PC tests and, as
 *   sealdetect.c  sensor samples -> events          } WebAssembly, the website
 *   sealotp.c     opening codes (Google Authenticator)
 *   sealrng.c     health tests of the random numbers
 *   sealsense.ino this file: hardware, storage, radio, commands
 *
 * Every event becomes a 53-byte record, signed with HMAC-SHA256 and chained
 * to the record before it. At each hand-over the chain head is also signed
 * with ECDSA P-256. That private key never leaves the board, so the verifier
 * can check a hand-over but cannot forge one.
 *
 * Serial commands (115200 baud, one per line). The website uses the same ones:
 *   STATUS | CODE | CHECK | LIVE 1 | LIVE 0 | NET | BENCH | TIME <unix>
 *   ARM | ARM NOW | HANDOVER [16 hex] | LOC <lat*1e7> <lon*1e7> | DUMP [from]
 *   ENROL | DISARM <token> | AUTH <token> | OTP <6 digits> | FACTORY
 *   TRNG | TRNG NEW | PAGE <0 status, 1 noise, 2 opening code>
 *   BAND <lowest C> <highest C>      temperature limits, kept in flash
 *   WIFI <name><TAB><password> | WIFI CLEAR | MQTT <host> <port>
 */
#include <Wire.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <time.h>
#include <sys/time.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <esp_random.h>
#include <bootloader_random.h>
#include <psa/crypto.h>

#include <AccelAndGyro.h>
#include <BarometricPressure.h>
#include <LightProximityAndGesture.h>
#include <oled.h>

#include "config.h"
#include "sealcrypto.h"
#include "seallog.h"
#include "sealdetect.h"
#include "sealotp.h"
#include "sealrng.h"

#if USE_WIFI
#include <atomic>
#include <WiFi.h>
#include <PubSubClient.h>
#endif
#if USE_BLE
#if ESP_ARDUINO_VERSION_MAJOR >= 4
#include <BLE.h>
#else
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#endif
#endif

/* ================================================================ state */
AccelAndGyro Ag;                       /* MPU6050 at 0x69 (AD0 to 3V3)       */
BarometricPressure Bp;
LightProximityAndGesture Lpg;
oLed screenI2c(SCREEN_WIDTH, SCREEN_HEIGHT);          /* 4 pins, 0x3C, as in the kit */
oLed screenSpi(SCREEN_WIDTH, SCREEN_HEIGHT, PIN_OLED_D1, PIN_OLED_D0, PIN_OLED_DC, PIN_OLED_RES, PIN_OLED_CS);  /* 7 pins */
static oLed *screen = &screenI2c;
Preferences nvs;                       /* keys and chain head                */

static bool haveImu, haveBmp, haveApds;
static uint8_t haveOled;               /* 1: I2C screen answered. 2: 7-pin SPI screen assumed, it can't answer */

static ss_hmac_key hkey;               /* HMAC midstates (raw key not kept)  */
static psa_key_id_t ecKey = 0;         /* ECDSA P-256 private key handle     */
static uint8_t ecPub[65];
static seal_chain chain;
static seal_detector det;

enum { DISARMED, ARMING, ARMED };
static uint8_t mode = DISARMED;
static bool tampered = false;          /* opening / power loss while armed    */
static bool alert = false;             /* handling: shock, drop, tilt, temp   */
static uint8_t lastEvent = 0xFF;
static uint32_t authUntil = 0;         /* millis() end of authorised window   */
static bool authOpenNow = false;
static uint32_t armAskedAt = 0, armQuietSince = 0;
static bool liveOut = false;           /* LIVE lines on the serial port       */

static seal_rng rng;                   /* health tests of the random bytes    */
static bool radioOn = false;           /* Wi-Fi or Bluetooth feeds the RNG    */
static otp_guard otp;                  /* opening codes: used step, pauses    */
static bool haveRtc = false;           /* DS3231 clock module (optional)      */
static uint32_t clockSeen = 0, clockSeenAt = 0;     /* last look at the clock, and when (millis) */
static uint32_t logMax = 0;            /* records that fit into the log       */
static uint32_t longestPause = 0;      /* ms between two looks at the sensors */

/* Demo screens, only while the seal is not armed: hold BOOT for a second. */
enum { PAGE_STATUS, PAGE_NOISE, PAGE_CODE, PAGES };
static uint8_t page = PAGE_STATUS;

/* BLE requests are handled in loop(), not in the BLE task */
static volatile bool bleChallengePending = false, bleCommandPending = false;
static uint8_t bleChallenge[16], bleCommand[40];
static volatile size_t bleCommandLen = 0;

/* ============================================================ utilities */
static void toHex(const uint8_t *p, size_t n, char *out)
{
    static const char *d = "0123456789abcdef";
    for (size_t i = 0; i < n; i++) { out[2*i] = d[p[i] >> 4]; out[2*i+1] = d[p[i] & 15]; }
    out[2*n] = 0;
}

static bool fromHex(const char *s, uint8_t *out, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        int v = 0;
        for (int j = 0; j < 2; j++) {
            char c = s[2*i + j];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= c - '0';
            else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10;
            else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10;
            else return false;
        }
        out[i] = (uint8_t)v;
    }
    return true;
}

static bool timeSynced() { return time(nullptr) > 1700000000; }

/* Unix time when synced, otherwise seconds since boot (the verifier marks it) */
static uint32_t nowSeconds()
{
    return timeSynced() ? (uint32_t)time(nullptr) : (uint32_t)(millis() / 1000);
}

static bool authorised()
{
    if (authOpenNow && (int32_t)(millis() - authUntil) >= 0) authOpenNow = false;
    return authOpenNow;
}

static const char *stateName()
{
    return mode == ARMING ? "ARMING" : mode == DISARMED ? "DISARMED"
         : tampered ? "TAMPERED" : alert ? "ALERT" : "INTACT";
}

static const char *eventName(uint8_t e)
{
    static const char *n[] = { "ARMED", "HEARTBEAT", "SHOCK", "DROP", "TILT", "TEMP HIGH", "TEMP LOW",
        "TEMP OK", "LID LIGHT", "LID SWITCH", "AUTH OPEN", "POWER LOSS", "HANDOVER", "DISARMED",
        "TIME SYNC", "LOCATION", "WRONG CODE" };
    return e < sizeof n / sizeof *n ? n[e] : "-";
}

static uint32_t uptimeS() { return (uint32_t)(esp_timer_get_time() / 1000000); }

static uint32_t headCounter() { return chain.next_counter ? chain.next_counter - 1 : 0; }

/* ============================================================== buzzer */
static uint8_t beepsLeft = 0;
static uint32_t beepAt = 0;
static void beep(uint8_t n) { beepsLeft = n * 2; beepAt = millis(); }
static void serviceBuzzer()
{
    if (!beepsLeft || millis() - beepAt < 120) return;
    beepAt = millis();
    beepsLeft--;
    digitalWrite(PIN_BUZZER, (beepsLeft & 1) ? HIGH : LOW);
}

/* ============================================================== keys */
static psa_key_attributes_t ecAttributes(psa_key_usage_t usage)
{
    psa_key_attributes_t a = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&a, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
    psa_set_key_bits(&a, 256);
    psa_set_key_algorithm(&a, PSA_ALG_ECDSA(PSA_ALG_SHA_256));
    psa_set_key_usage_flags(&a, usage);
    return a;
}

static void stopHere(const char *why)               /* never run with a weak key */
{
    Serial.println(why);
    if (haveOled) {
        screen->clearDisplay(); screen->setTextColor(SSD1306_WHITE); screen->setTextSize(1);
        screen->setCursor(0, 0); screen->print("STOPPED\n\n"); screen->print(why); screen->display();
    }
    while (true) delay(1000);
}

/* Fresh bytes from the hardware generator, run through the health tests. It is
 * fed by radio noise while Wi-Fi or Bluetooth is on. Without them it needs its
 * other noise source, the ADC, or it would only be pseudo-random. */
static int randomBytes(uint8_t *p, size_t n)
{
    if (rng.total > 4000000) rng_start(&rng);
    if (!radioOn) bootloader_random_enable();
    esp_fill_random(p, n);
    if (!radioOn) bootloader_random_disable();
    return rng_feed(&rng, p, n);
}

/* First boot, before the radio starts. 1,024 bytes are read and tested first,
 * then 768 raw bits are conditioned with SHA-256 into the 256-bit HMAC key. */
static void generateKeys()
{
    uint8_t raw[96], k[32], d[32];
    size_t n = 0;
    psa_key_id_t id = 0;

    rng_start(&rng);
    bootloader_random_enable();
    for (int i = 0; i < 16; i++) { esp_fill_random(raw, 64); rng_feed(&rng, raw, 64); }
    esp_fill_random(raw, sizeof raw);
    rng_feed(&rng, raw, sizeof raw);
    ss_sha256(raw, sizeof raw, k);
    psa_key_attributes_t a = ecAttributes(PSA_KEY_USAGE_EXPORT);
    psa_status_t rc = psa_generate_key(&a, &id);
    bootloader_random_disable();

    if (rng.failed) stopHere("random numbers failed their health test: no keys made");
    if (rc != PSA_SUCCESS || psa_export_key(id, d, sizeof d, &n) != PSA_SUCCESS || n != 32) stopHere("key generation failed");
    psa_destroy_key(id);
    Serial.printf("random numbers tested: %lu bytes, %.2f %% ones\n", (unsigned long)rng.total, rng.ones * 12.5 / rng.total);
    nvs.putBytes("hk", k, 32);
    nvs.putBytes("ek", d, 32);
    nvs.putBool("enrolled", false);
    secure_zero(raw, sizeof raw); secure_zero(k, sizeof k); secure_zero(d, sizeof d);
}

static void loadKeys()
{
    uint8_t k[32], d[32];
    size_t n = 0;
    if (nvs.getBytesLength("hk") != 32 || nvs.getBytesLength("ek") != 32) {
        Serial.println("first boot: generating keys");
        generateKeys();
    }
    nvs.getBytes("hk", k, 32);
    nvs.getBytes("ek", d, 32);
    ss_hmac_load_key(&hkey, k, 32);               /* keep only the midstates in RAM */
    psa_key_attributes_t a = ecAttributes(PSA_KEY_USAGE_SIGN_HASH);   /* not exportable */
    if (psa_import_key(&a, d, 32, &ecKey) != PSA_SUCCESS ||
        psa_export_public_key(ecKey, ecPub, sizeof ecPub, &n) != PSA_SUCCESS)
        Serial.println("ECDSA key load failed");
    secure_zero(k, sizeof k); secure_zero(d, sizeof d);
}

/* ECDSA P-256 signature (raw r||s) over the checkpoint digest */
static bool ecdsaSign(const uint8_t digest[32], uint8_t sig[64])
{
    size_t n = 0;
    return psa_sign_hash(ecKey, PSA_ALG_ECDSA(PSA_ALG_SHA_256), digest, 32, sig, 64, &n) == PSA_SUCCESS && n == 64;
}

/* ============================================================== log */
static void saveChain()
{
    nvs.putUInt("ctr", chain.next_counter);
    nvs.putBytes("tag", chain.last_tag, TAG_LEN);
}

static bool readRecord(File &f, uint32_t ctr, uint8_t rec[REC_LEN], uint8_t tag[TAG_LEN])
{
    return f && f.seek((size_t)ctr * (REC_LEN + TAG_LEN)) &&
           f.read(rec, REC_LEN) == REC_LEN && f.read(tag, TAG_LEN) == TAG_LEN;
}

/* The record is written before the chain head. If power fails between the two,
 * the log holds one record more than the saved head: adopt it if its tag is
 * right, otherwise the next record would reuse a counter. */
static void recoverChain()
{
    chain.next_counter = nvs.getUInt("ctr", 0);
    if (nvs.getBytesLength("tag") == TAG_LEN) nvs.getBytes("tag", chain.last_tag, TAG_LEN);
    else memset(chain.last_tag, 0, TAG_LEN);

    if (!LittleFS.exists(LOG_PATH)) return;
    File f = LittleFS.open(LOG_PATH, FILE_READ);
    uint32_t n = f ? f.size() / (REC_LEN + TAG_LEN) : 0;
    uint8_t rec[REC_LEN], tag[TAG_LEN], want[TAG_LEN];
    if (n == chain.next_counter + 1 && readRecord(f, n - 1, rec, tag)) {
        ss_hmac_mid(&hkey, rec, REC_LEN, want);
        if (ct_equal(want, tag, TAG_LEN) && get_be32(rec + 4) == n - 1) {
            memcpy(chain.last_tag, tag, TAG_LEN);
            chain.next_counter = n;
            saveChain();
            Serial.printf("chain head recovered from the log: #%lu\n", (unsigned long)(n - 1));
        }
    }
    if (f) f.close();
}

#if USE_WIFI
static std::atomic<uint32_t> logged{0};             /* records that are complete in the log file */
static std::atomic<uint32_t> signatures{0};         /* hand-over signatures in their file        */
#endif

/* Append one signed record: log file, then chain head in NVS. The network task
 * sends it from the file. When the log is full, the chain stops too, so that
 * everything up to there can still be checked. */
static uint32_t logEvent(uint8_t ev, const int16_t v[4])
{
    if (chain.next_counter >= logMax) { Serial.printf("log full: %s not stored\n", eventName(ev)); lastEvent = ev; return headCounter(); }
    uint8_t rec[REC_LEN], tag[TAG_LEN];
    uint32_t ctr = seal_append(&chain, &hkey, nowSeconds(), ev, v, rec, tag);

    File f = LittleFS.open(LOG_PATH, FILE_APPEND);
    if (f) { f.write(rec, REC_LEN); f.write(tag, TAG_LEN); f.close(); }
    else Serial.println("log write failed");
    saveChain();
    lastEvent = ev;

    char hr[2*REC_LEN+1], ht[2*TAG_LEN+1];
    toHex(rec, REC_LEN, hr); toHex(tag, TAG_LEN, ht);
    Serial.printf("[%lu] %-10s REC %s %s\n", (unsigned long)ctr, eventName(ev), hr, ht);
#if USE_WIFI
    logged = chain.next_counter;
#endif
    return ctr;
}

static uint32_t logEvent4(uint8_t ev, int16_t a, int16_t b, int16_t c, int16_t d)
{
    int16_t v[4] = { a, b, c, d };
    return logEvent(ev, v);
}

/* Anyone close by can ask for a hand-over or a location record over Bluetooth.
 * A pause between them, and the last tenth of the log kept free, stop a
 * stranger from filling it up until the seal has no room for its own events. */
static bool mayAdd(uint32_t *last, uint32_t pauseMs)
{
    if (chain.next_counter > logMax / 10 * 9 || (*last && (int32_t)(millis() - *last) < (int32_t)pauseMs)) return false;
    *last = millis() | 1;
    return true;
}

/* ============================================================ sensors */
#if USE_TEST_INPUT
static float tiA[3] = {0, 0, DET_ONE_G}, tiT = 5.0f, tiP = 100900, tiLux = 0;
static int tiLid = 0;
#endif

static int lidPin()
{
#if USE_TEST_INPUT
    return tiLid;
#elif LID_SWITCH_FITTED
    return digitalRead(PIN_LID_SWITCH) == HIGH;    /* LOW = lid closed */
#else
    return 0;
#endif
}

static bool readAccel(float a[3])
{
#if USE_TEST_INPUT
    memcpy(a, tiA, sizeof tiA);
#else
    a[0] = Ag.getAccelX(false); a[1] = Ag.getAccelY(false); a[2] = Ag.getAccelZ(false);
#endif
    return !isnan(a[0]) && !isnan(a[1]) && !isnan(a[2]);
}

/* Start every board that is not running yet. Also used by CHECK, so a module
 * plugged in later is found without a restart. */
static void beginBoards()
{
#if USE_TEST_INPUT
    haveImu = haveBmp = haveApds = true;
#else
    if (haveOled != 1) {                           /* an I2C screen answers, so look for it first */
        Wire.beginTransmission(OLED_I2C_ADDRESS);
        if (Wire.endTransmission() == 0) { screen = &screenI2c; haveOled = screen->begin() ? 1 : 0; }
        else if (!haveOled) { screen = &screenSpi; haveOled = screen->begin() ? 2 : 0; }
    }
    if (!haveImu && (haveImu = Ag.begin())) Ag.setFullScaleAccelRange(2);     /* +-8 g for shocks */
    if (!haveBmp) haveBmp = Bp.begin();
    if (!haveApds && (haveApds = Lpg.begin())) {
#if USE_GESTURE
        Lpg.enableGestureSensor(DISABLE);          /* must come before ALS */
#endif
        Lpg.enableAmbientLightSensor(DISABLE);
    }
    Wire.setClock(400000);                         /* the libraries leave it at 100 kHz */
#endif
}

/* ============================================================== clock
 * Optional DS3231 clock module on the same four wires (address 0x68, so the
 * MPU6050 must stay at 0x69). Its coin cell keeps the time through a power cut. */
#define RTC_ADDR 0x68
static uint32_t unixTime(int y, int m, int d, int h, int mi, int s)
{
    y -= m <= 2;                                    /* days since 1 Jan 1970 */
    int yoe = y % 400, doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    int32_t days = (y / 400) * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
    return (uint32_t)days * 86400u + h * 3600u + mi * 60u + s;
}

static bool rtcRead(uint32_t *t)                    /* t = 0: a clock is there but was never set */
{
#if USE_TEST_INPUT
    return false;
#else
    uint8_t r[16];
    Wire.beginTransmission(RTC_ADDR); Wire.write((uint8_t)0);
    if (Wire.endTransmission() || Wire.requestFrom(RTC_ADDR, 16) != 16) return false;
    for (int i = 0; i < 16; i++) r[i] = Wire.read();
    auto n = [](uint8_t b) { return (b >> 4) * 10 + (b & 15); };
    int s = n(r[0]), mi = n(r[1]), h = n(r[2]), d = n(r[4]), mo = n(r[5] & 0x1f), y = 2000 + n(r[6]);
    /* An MPU6050 left at 0x68 would answer too: these limits tell them apart. */
    if (s > 59 || mi > 59 || h > 23 || r[3] < 1 || r[3] > 7 || d < 1 || d > 31 || mo < 1 || mo > 12 || (r[15] & 0x70)) return false;
    *t = (r[15] & 0x80) ? 0 : unixTime(y, mo, d, h, mi, s);     /* bit 7: the clock had stopped */
    return true;
#endif
}

static void rtcWrite(time_t t)
{
    if (!haveRtc) return;
    struct tm g;
    gmtime_r(&t, &g);
    auto b = [](int v) { return (uint8_t)((v / 10) << 4 | v % 10); };
    Wire.beginTransmission(RTC_ADDR);
    Wire.write((uint8_t)0);
    Wire.write(b(g.tm_sec)); Wire.write(b(g.tm_min)); Wire.write(b(g.tm_hour)); Wire.write((uint8_t)(g.tm_wday + 1));
    Wire.write(b(g.tm_mday)); Wire.write(b(g.tm_mon + 1)); Wire.write(b(g.tm_year - 100));
    Wire.endTransmission();
    Wire.beginTransmission(RTC_ADDR); Wire.write((uint8_t)15); Wire.write((uint8_t)0); Wire.endTransmission();
}

static void beginClock()
{
    uint32_t t = 0;
    if (!(haveRtc = rtcRead(&t))) return;
    if (t > 1700000000) { struct timeval tv = { (time_t)t, 0 }; settimeofday(&tv, NULL); }
    Serial.printf("clock module found%s\n", t > 1700000000 ? "" : ", not set yet");
}

/* Once a second. If anything moved the clock of an armed seal, a time server on
 * the network for example, that is signed with the time it showed before. */
static void serviceClock()
{
    static uint32_t last = 0;
    static bool was = false;
    if (millis() - last < 1000) return;
    last = millis();
    uint32_t t = nowSeconds(), want = clockSeen + (int32_t)(last - clockSeenAt) / 1000;
    if (clockSeenAt && mode == ARMED && (t > want + 5 || t + 5 < want))
        logEvent4(EV_TIME_SYNC, (int16_t)(want >> 16), (int16_t)(want & 0xffff), 0, 0);
    clockSeen = t; clockSeenAt = last;
    if (!timeSynced()) return;
    if (!was) { was = true; rtcWrite(time(nullptr)); }
    if (mode == ARMED) otp_tick(&otp, (uint32_t)time(nullptr) / OTP_STEP_S);
}

/* ============================================================== events */
/* An event from the detector: sign it, set the state, beep. */
static void raise(int ev, const int16_t v[4])
{
    if (ev < 0) return;
    logEvent((uint8_t)ev, v);
    bool opening = (ev == EV_LIGHT && !v[3]) || (ev == EV_LID_SWITCH && v[0] && !v[1]);
    if (opening) { tampered = true; beep(3); }
    else if (ev == EV_SHOCK || ev == EV_DROP || ev == EV_TILT || ev == EV_TEMP_HIGH || ev == EV_TEMP_LOW) {
        alert = true; beep(1);
    }
}

static void serviceImu()
{
    static uint32_t last = 0;
    if (!haveImu || millis() - last < IMU_PERIOD_MS) return;
    last = millis();
    float a[3];
    int16_t v[4];
    if (readAccel(a)) raise(det_accel(&det, last, a[0], a[1], a[2], v), v);
}

static void serviceEnv()
{
    static uint32_t last = 0;
    static bool first = true;
    if (!haveBmp || (!first && millis() - last < ENV_PERIOD_MS)) return;
    first = false;
    last = millis();
    int16_t v[4];
#if USE_TEST_INPUT
    float t = tiT, p = tiP;
#else
    float t = Bp.getTempC(false), p = Bp.getPressurePascal(false);
#endif
    raise(det_temperature(&det, last, t, p, v), v);
}

static void authOpen(int how);

static void serviceLight()
{
    static uint32_t last = 0;
    if (!haveApds || millis() - last < LIGHT_PERIOD_MS) return;
    last = millis();
    int16_t v[4];
#if USE_TEST_INPUT
    raise(det_light(&det, last, tiLux, authorised(), v), v);
#else
    raise(det_light(&det, last, Lpg.getAmbientLightLux(false), authorised(), v), v);
#if USE_GESTURE
    if (mode != ARMED) return;
    static uint8_t step = 0;
    static uint32_t stepAt = 0;
    const char *g = Lpg.getGesture(false);
    if (strcmp(g, "NONE") && strcmp(g, "TIMEOUT") && strcmp(g, "ERROR")) {
        if (step && millis() - stepAt > 5000) step = 0;
        step = !strcmp(g, AUTH_GESTURE[step]) ? step + 1 : (!strcmp(g, AUTH_GESTURE[0]) ? 1 : 0);
        stepAt = millis();
        if (step == AUTH_GESTURE_LEN) { step = 0; authOpen(1); }
    }
#endif
#endif
}

static void serviceLid()
{
    int16_t v[4];
    raise(det_lid(&det, millis(), lidPin(), authorised(), v), v);
}

static void serviceHeartbeat()
{
    static uint32_t last = 0;
    if (mode != ARMED) { last = millis(); return; }
    if (millis() - last < HEARTBEAT_S * 1000UL) return;
    last = millis();
    int16_t v[4];
    det_snapshot(&det, det.g * DET_ONE_G, v);
    logEvent(EV_HEARTBEAT, v);
}

/* ============================================================ actions */
static void statusLine(char *out, size_t n)
{
    char ht[2*TAG_LEN+1];
    toHex(chain.last_tag, TAG_LEN, ht);
    snprintf(out, n, "%s,%08lx,%lu,%06lu,%s,%d,%d,%d,%d,%d,%lu", stateName(),
             (unsigned long)chain.dev_id, (unsigned long)headCounter(),
             (unsigned long)seal_check_code(&hkey, &chain), ht,
             isnan(det.temp_c) ? DET_NO_TEMP : (int)(det.temp_c * 100), (int)det.lux,
             (int)(det.g * 100), (int)(det.tilt_deg * 10), det.lid_open,
             timeSynced() ? (unsigned long)time(nullptr) : 0UL);
}

static void arm()
{
    float s[3] = {0, 0, 0}, a[3];
    int n = 0;
    for (int i = 0; i < 20 && haveImu; i++) {          /* reference "this side up" */
        if (readAccel(a)) { for (int j = 0; j < 3; j++) s[j] += a[j]; n++; }
        delay(10);
    }
    if (n) det_set_reference(&det, s[0]/n, s[1]/n, s[2]/n);
    mode = ARMED; tampered = false; alert = false; authOpenNow = false; longestPause = 0;
    page = PAGE_STATUS;                                /* never show the opening code now */
    otp.newest_step = otp.wrong = otp.until = 0;       /* a code used before stays used    */
    nvs.putBytes("otp", &otp, sizeof otp);
    det_arm(&det, 1);
    nvs.putBool("armed", true);
    nvs.putBytes("ref", det.ref, sizeof det.ref);
    logEvent4(EV_ARMED, (int16_t)det.ref[0], (int16_t)det.ref[1], (int16_t)det.ref[2],
              isnan(det.temp_c) ? DET_NO_TEMP : (int16_t)(det.temp_c * 100));
    beep(1);
}

/* Arming waits until the lid is closed and it is dark inside, so the button
 * can be pressed before closing the box. */
static void askArm()
{
    if (mode == ARMED) return;
    mode = ARMING;
    armAskedAt = millis();
    armQuietSince = 0;
    Serial.println("ARMING: close the lid");
    beep(2);
}

static void serviceArming()
{
    if (mode != ARMING) return;
    bool quiet = det.lid_open == 0 && (!haveApds || det.lux <= LIGHT_LUX);
    if (!quiet) armQuietSince = 0;
    else if (!armQuietSince) armQuietSince = millis();
    else if (millis() - armQuietSince > ARM_QUIET_MS) { arm(); return; }
    if (millis() - armAskedAt > ARM_TIMEOUT_S * 1000UL) {
        mode = DISARMED;
        Serial.println("ARM cancelled: the lid was not closed");
        beep(3);
    }
}

/* Hand-over: the chain head is signed with ECDSA. "person" is the 8-byte hash
 * of the name and ID of whoever takes the box (zeros if not given). */
static bool handover(const int16_t person[4], uint8_t out[100])
{
    static uint32_t last = 0;
    if (mode != ARMED) { Serial.println("HANDOVER refused: seal is not armed"); return false; }
    if (!mayAdd(&last, 3000)) { Serial.println("HANDOVER refused: wait a moment"); return false; }
    uint32_t ctr = logEvent(EV_HANDOVER, person);
    uint8_t dig[32], sig[64];
    seal_checkpoint_digest(&chain, dig);
    uint32_t t0 = micros();
    if (!ecdsaSign(dig, sig)) { Serial.println("ECDSA sign failed"); return false; }
    uint32_t us = micros() - t0;
    File f = LittleFS.open(CKPT_PATH, FILE_APPEND);
    if (f) { uint8_t c[4]; put_be32(c, ctr); f.write(c, 4); f.write(sig, 64); f.close(); }
    char hs[129]; toHex(sig, 64, hs);
    Serial.printf("CKPT %lu %s  (ECDSA %lu us)\n", (unsigned long)ctr, hs, (unsigned long)us);
#if USE_WIFI
    signatures++;
#endif
    put_be32(out, ctr); memcpy(out + 4, sig, 64); memcpy(out + 68, chain.last_tag, TAG_LEN);
    beep(1);
    return true;
}

static bool locate(int32_t lat, int32_t lon)
{
    static uint32_t last = 0;
    if (mode != ARMED || lat > 900000000 || lat < -900000000 || lon > 1800000000 || lon < -1800000000) return false;
    if (!mayAdd(&last, 5000)) return false;
    int16_t v[4];
    seal_pack_location(lat, lon, v);
    logEvent(EV_LOCATION, v);
    return true;
}

/* Authenticated commands: token = HMAC(K,"SSD1"|id|ctr|tag|cmd) from the
 * verifier, bound to the current chain head so an old token cannot be replayed. */
static bool tokenValid(uint8_t cmd, const uint8_t token[32])
{
    uint8_t want[32];
    seal_command_token(&hkey, &chain, cmd, want);
    return ct_equal(want, token, 32);
}

static bool disarm(const uint8_t token[32])
{
    if (mode != ARMED || !tokenValid('D', token)) {
        Serial.println("DISARM rejected"); beep(3); return false;
    }
    logEvent4(EV_DISARMED, tampered, alert, 0, 0);
    mode = DISARMED;
    det_arm(&det, 0);
    nvs.putBool("armed", false);
    beep(1);
    return true;
}

static void authOpen(int how)                /* 1 gesture, 2 verifier token, 3 opening code */
{
    if (mode != ARMED) return;
    authUntil = millis() + AUTH_WINDOW_S * 1000UL;
    authOpenNow = true;
    logEvent4(EV_AUTH_OPEN, how, AUTH_WINDOW_S, 0, 0);
    beep(2);
}

/* The 6 digits that Google Authenticator shows on the officer's phone. */
static const char *openWithCode(const char *digits)
{
    if (strlen(digits) != 6 || strspn(digits, "0123456789") != 6) return "needs 6 digits";
    if (mode != ARMED) return "not armed";
    if (!timeSynced()) return "clock not set";
    uint8_t s[OTP_SECRET_LEN];
    otp_secret(&hkey, chain.dev_id, s);
    int r = otp_check(&otp, s, (uint32_t)time(nullptr) / OTP_STEP_S, uptimeS(), strtoul(digits, NULL, 10));
    secure_zero(s, sizeof s);
    if (r != OTP_WAIT) nvs.putBytes("otp", &otp, sizeof otp);
    if (r == OTP_PAUSED) {
        logEvent4(EV_WRONG_CODE, (int16_t)otp.wrong, (int16_t)(otp_pause(otp.wrong) / 60), 0, 0);
        alert = true; beep(3);
    }
    if (r == OTP_YES) authOpen(3);
    return r == OTP_YES ? "ok" : r == OTP_NO ? "wrong" : "wait";
}

/* While the seal is armed and its clock runs, nobody may move the clock by
 * more than a minute an hour: a thief could otherwise give events a wrong time. */
static bool setClock(uint32_t t)
{
    static uint32_t movedAt = 0;
    uint32_t old = nowSeconds(), off = t > old ? t - old : old - t;
    if (t < 1700000000) return false;
    if (mode == ARMED && timeSynced()) {
        if (off <= 2) return true;                  /* right already: nothing to sign */
        if (off > 60 || (movedAt && uptimeS() - movedAt < 3600)) return false;
        movedAt = uptimeS() | 1;
    }
    struct timeval tv = { (time_t)t, 0 };
    settimeofday(&tv, NULL);
    clockSeen = t; clockSeenAt = millis() | 1;
    rtcWrite(t);
    if (mode == ARMED) logEvent4(EV_TIME_SYNC, (int16_t)(old >> 16), (int16_t)(old & 0xffff), 0, 0);
    return true;
}

static void dumpLog(uint32_t from)
{
    uint8_t rec[REC_LEN], tag[TAG_LEN], c[4], sig[64];
    char hr[2*REC_LEN+1], ht[2*TAG_LEN+1], hs[129];
    Serial.printf("DEVICE %08lx\n", (unsigned long)chain.dev_id);
    if (LittleFS.exists(LOG_PATH)) {
        File f = LittleFS.open(LOG_PATH, FILE_READ);
        for (uint32_t i = from; readRecord(f, i, rec, tag); i++) {
            toHex(rec, REC_LEN, hr); toHex(tag, TAG_LEN, ht);
            Serial.printf("REC %s %s\n", hr, ht);
        }
        f.close();
    }
    if (LittleFS.exists(CKPT_PATH)) {
        File f = LittleFS.open(CKPT_PATH, FILE_READ);
        while (f.read(c, 4) == 4 && f.read(sig, 64) == 64) {
            if (get_be32(c) < from) continue;
            toHex(sig, 64, hs);
            Serial.printf("CKPT %lu %s\n", (unsigned long)get_be32(c), hs);
        }
        f.close();
    }
    Serial.println("END");
}

/* The HMAC key leaves the board exactly once, over USB, at enrolment. */
static void enrol()
{
    if (mode == ARMED) { Serial.println("ENROL refused: seal is armed"); return; }
    char hp[131]; toHex(ecPub, 65, hp);
    Serial.printf("ENROL {\"device\":\"%08lx\",\"pubkey\":\"%s\"", (unsigned long)chain.dev_id, hp);
    if (!nvs.getBool("enrolled", false)) {
        uint8_t k[32]; char hk[65];
        nvs.getBytes("hk", k, 32); toHex(k, 32, hk); secure_zero(k, sizeof k);
        Serial.printf(",\"hmac_key\":\"%s\"}\n", hk);
        secure_zero(hk, sizeof hk);
        nvs.putBool("enrolled", true);
    } else Serial.println(",\"hmac_key\":null}");
}

static void factoryReset()
{
    if (mode == ARMED) { Serial.println("FACTORY refused: seal is armed"); return; }
    LittleFS.remove(LOG_PATH); LittleFS.remove(CKPT_PATH);
    nvs.clear();
    Serial.println("factory reset: restarting with new keys");
    delay(200);
    ESP.restart();
}

static void printCheck()
{
    beginBoards();
    char list[80] = ""; size_t n = 0;
#if !USE_TEST_INPUT
    for (uint8_t a = 8; a < 120; a++) {
        Wire.beginTransmission(a);
        if (Wire.endTransmission() == 0 && n < sizeof list - 6) n += snprintf(list + n, sizeof list - n, "%s%u", n ? "," : "", a);
    }
#endif
    Serial.printf("CHECK {\"fw\":\"%s\",\"oled\":%d,\"imu\":%d,\"bmp\":%d,\"apds\":%d,\"rtc\":%d,\"lid\":%d,\"time\":%lu,\"band\":[%.1f,%.1f],\"i2c\":[%s],\"heap\":%lu,\"room\":%lu,\"pause_ms\":%lu}\n",
                  FW_VERSION, haveOled, haveImu, haveBmp, haveApds, haveRtc, lidPin(),
                  timeSynced() ? (unsigned long)time(nullptr) : 0UL, det.cfg.temp_min_c, det.cfg.temp_max_c,
                  list, (unsigned long)ESP.getFreeHeap(),
                  (unsigned long)(logMax > chain.next_counter ? logMax - chain.next_counter : 0), (unsigned long)longestPause);
}

/* Temperature limits: 2 to 8 C for vaccines, wider for a demo in a warm room.
 * They can't be changed while the seal is watching. */
static bool setBand(const char *text)
{
    float lo, hi;
    if (mode != DISARMED || sscanf(text, "%f %f", &lo, &hi) != 2 || !(lo > -40 && hi < 85 && lo + 1 <= hi)) return false;
    det.cfg.temp_min_c = lo; det.cfg.temp_max_c = hi;
    nvs.putFloat("tlo", lo); nvs.putFloat("thi", hi);
    return true;
}

/* 64 fresh bytes for the website's noise picture, with the running test results.
 * They are only shown. No key is ever made from bytes that left the board. */
static void printNoise(bool restart)
{
    uint8_t b[64]; char h[129];
    if (restart) rng_start(&rng);
    randomBytes(b, sizeof b);
    toHex(b, sizeof b, h);
    Serial.printf("TRNG {\"src\":\"%s\",\"n\":%lu,\"ones\":%lu,\"bad\":%d,\"hex\":\"%s\"}\n",
                  radioOn ? "radio" : "adc", (unsigned long)rng.total, (unsigned long)rng.ones, rng.failed, h);
}

/* One JSON object with the current readings (not signed: records are the evidence) */
static void liveJson(char *out, size_t n)
{
    char t[12] = "null", p[12] = "null";
    if (!isnan(det.temp_c)) snprintf(t, sizeof t, "%.2f", det.temp_c);
    if (!isnan(det.pressure_pa)) snprintf(p, sizeof p, "%.1f", det.pressure_pa / 100);
    snprintf(out, n, "{\"st\":\"%s\",\"n\":%lu,\"code\":\"%06lu\",\"g\":%.2f,\"tilt\":%.1f,\"t\":%s,\"hpa\":%s,\"lux\":%.0f,\"lid\":%d}",
             stateName(), (unsigned long)headCounter(), (unsigned long)seal_check_code(&hkey, &chain),
             det.g, det.tilt_deg, t, p, det.lux, det.lid_open);
}

/* Cost study: own C HMAC (midstates) against the library HMAC (which can use
 * the ESP32 SHA hardware) and one ECDSA P-256 signature. */
static void bench()
{
    const int N = 1000, M = 10;
    uint8_t rec[REC_LEN], out[32], key[32], dig[32], sig[64];
    size_t n;
    esp_fill_random(rec, sizeof rec);
    esp_fill_random(key, sizeof key);

    ss_hmac_key k; ss_hmac_load_key(&k, key, 32);
    int64_t t0 = esp_timer_get_time();
    for (int i = 0; i < N; i++) ss_hmac_mid(&k, rec, REC_LEN, out);
    int64_t tOwn = esp_timer_get_time() - t0;

    psa_key_attributes_t a = PSA_KEY_ATTRIBUTES_INIT;
    psa_key_id_t id = 0;
    psa_set_key_type(&a, PSA_KEY_TYPE_HMAC);
    psa_set_key_bits(&a, 256);
    psa_set_key_algorithm(&a, PSA_ALG_HMAC(PSA_ALG_SHA_256));
    psa_set_key_usage_flags(&a, PSA_KEY_USAGE_SIGN_MESSAGE);
    psa_import_key(&a, key, 32, &id);
    t0 = esp_timer_get_time();
    for (int i = 0; i < N; i++) psa_mac_compute(id, PSA_ALG_HMAC(PSA_ALG_SHA_256), rec, REC_LEN, out, 32, &n);
    int64_t tLib = esp_timer_get_time() - t0;
    psa_destroy_key(id);

    ss_sha256(rec, REC_LEN, dig);
    t0 = esp_timer_get_time();
    for (int i = 0; i < M; i++) ecdsaSign(dig, sig);
    int64_t tEc = esp_timer_get_time() - t0;

    Serial.printf("BENCH {\"mhz\":%lu,\"hmac_us\":%.2f,\"hmac_lib_us\":%.2f,\"ecdsa_ms\":%.2f}\n",
                  (unsigned long)getCpuFrequencyMhz(), (double)tOwn / N, (double)tLib / N, (double)tEc / M / 1000.0);
    secure_zero(key, sizeof key); secure_zero(&k, sizeof k);
}

/* ============================================================== network
 * Wi-Fi and MQTT run in a task of their own on the other processor core. If a
 * broker does not answer, only this task waits for it, never the sensors.
 *   seal -> network : logged, signatures (what is complete in the files), liveText
 *   serial -> network : the settings, under netLock, then netChanged
 * Everything else here belongs to the network task alone. */
#if USE_WIFI
static WiFiClient net;
static PubSubClient mqtt(net);
static char devHex[9];
static char wSsid[33], wPass[65], mHost[65];
static uint16_t mPort;
static SemaphoreHandle_t netLock;
static std::atomic<bool> netChanged{true}, mqttUp{false}, liveReady{false};
static char liveText[200];
static uint32_t pubNext = 0, sigNext = 0;           /* next record and signature to send */

static void loadNetwork()
{
    Preferences p;
    p.begin("net", true);
    strlcpy(wSsid, p.getString("ssid", WIFI_SSID).c_str(), sizeof wSsid);
    strlcpy(wPass, p.getString("pass", WIFI_PASS).c_str(), sizeof wPass);
    strlcpy(mHost, p.getString("host", MQTT_HOST).c_str(), sizeof mHost);
    mPort = p.getUShort("port", MQTT_PORT);
    p.end();
}

static void setNetwork(const char *ssid, const char *pass, const char *host, uint16_t port)
{
    xSemaphoreTake(netLock, portMAX_DELAY);
    if (ssid) { strlcpy(wSsid, ssid, sizeof wSsid); strlcpy(wPass, pass, sizeof wPass); }
    if (host) { strlcpy(mHost, host, sizeof mHost); mPort = port; }
    Preferences p;
    p.begin("net", false);
    p.putString("ssid", wSsid); p.putString("pass", wPass);
    p.putString("host", mHost); p.putUShort("port", mPort);
    p.end();
    xSemaphoreGive(netLock);
    netChanged = true;
}

static void printNet()
{
    bool up = WiFi.status() == WL_CONNECTED;
    Serial.printf("NET {\"wifi\":%d,\"ssid\":\"%s\",\"ip\":\"%s\",\"rssi\":%d,\"mqtt\":%d,\"host\":\"%s\",\"port\":%u}\n",
                  up, wSsid, up ? WiFi.localIP().toString().c_str() : "", up ? (int)WiFi.RSSI() : 0,
                  (int)mqttUp.load(), mHost, mPort);
}

/* The newest readings for the control room, every 3 seconds. */
static void serviceLive()
{
    static uint32_t last = 0;
    if (liveReady || millis() - last < 3000) return;
    last = millis();
    liveJson(liveText, sizeof liveText);
    liveReady = true;
}

/* ---- from here on: network task only ---- */
static bool send(const char *what, const char *payload)
{
    char topic[48];
    snprintf(topic, sizeof topic, "%s/%s/%s", MQTT_TOPIC_BASE, devHex, what);
    return mqtt.publish(topic, payload);
}

/* New records, records written while offline, and those the control room asks
 * for again. All of them come from the log file, a few at a time. */
static void sendRecords()
{
    static uint8_t rec[REC_LEN], tag[TAG_LEN], c[68];
    static char hr[2*REC_LEN+1], ht[2*TAG_LEN+1], hs[129], out[240];
    uint32_t have = logged, sigs = signatures;
    if (pubNext < have) {
        File f = LittleFS.open(LOG_PATH, FILE_READ);
        for (int i = 0; i < 4 && pubNext < have; i++) {
            if (!readRecord(f, pubNext, rec, tag)) { pubNext = have; break; }
            toHex(rec, REC_LEN, hr); toHex(tag, TAG_LEN, ht);
            snprintf(out, sizeof out, "{\"rec\":\"%s\",\"tag\":\"%s\"}", hr, ht);
            if (!send("rec", out)) break;                  /* try again in the next round */
            pubNext++;
        }
        if (f) f.close();
    } else if (sigNext < sigs) {
        File f = LittleFS.open(CKPT_PATH, FILE_READ);
        if (f && f.seek((size_t)sigNext * 68) && f.read(c, 68) == 68) {
            toHex(c + 4, 64, hs);
            snprintf(out, sizeof out, "{\"ctr\":%lu,\"sig\":\"%s\"}", (unsigned long)get_be32(c), hs);
            if (send("ckpt", out)) sigNext++;
        } else sigNext = sigs;
        if (f) f.close();
    }
}

/* The only thing the network may ask for: "send again from record n", at most
 * every 3 seconds. It can neither change the seal nor read a key. */
static void onMqtt(char *, uint8_t *p, unsigned int n)
{
    static uint32_t last = 0;
    char b[24];
    if (n < 5 || n >= sizeof b || (last && (int32_t)(millis() - last) < 3000)) return;
    memcpy(b, p, n); b[n] = 0;
    if (strncmp(b, "SYNC", 4)) return;
    last = millis() | 1;
    uint32_t from = strtoul(b + 4, NULL, 10);
    if (from <= pubNext) { pubNext = from; sigNext = 0; }
}

static void netTask(void *)
{
    static char ssid[33], pass[65], host[65];              /* this task's own copy */
    uint32_t lastWifi = 0, lastMqtt = 0;
    uint16_t port = MQTT_PORT;
    bool ntp = false;
    for (;; vTaskDelay(pdMS_TO_TICKS(20))) {
        if (netChanged.exchange(false)) {
            xSemaphoreTake(netLock, portMAX_DELAY);
            strlcpy(ssid, wSsid, sizeof ssid); strlcpy(pass, wPass, sizeof pass);
            strlcpy(host, mHost, sizeof host); port = mPort;
            xSemaphoreGive(netLock);
            mqtt.disconnect();
            mqtt.setServer(host, port);
            if (ssid[0]) { WiFi.mode(WIFI_STA); WiFi.disconnect(); WiFi.begin(ssid, pass[0] ? pass : NULL); }
            else if (USE_BLE) WiFi.mode(WIFI_OFF);         /* no network set: save the battery */
            lastWifi = millis(); lastMqtt = millis() - 5000;
        }
        if (!ssid[0] || WiFi.status() != WL_CONNECTED) {
            mqttUp = false; liveReady = false;
            if (ssid[0] && millis() - lastWifi > 20000) {
                lastWifi = millis();
                WiFi.disconnect(); WiFi.begin(ssid, pass[0] ? pass : NULL);
            }
            vTaskDelay(pdMS_TO_TICKS(200));
            continue;
        }
        if (!ntp) { configTime(0, 0, NTP_SERVER); ntp = true; }
        if (!mqtt.connected()) {
            mqttUp = false; liveReady = false;
            if (millis() - lastMqtt < 5000) continue;
            lastMqtt = millis();
            char id[24], topic[48];
            snprintf(id, sizeof id, "sealsense-%s", devHex);
            if (!(MQTT_USER[0] ? mqtt.connect(id, MQTT_USER, MQTT_PASS) : mqtt.connect(id))) continue;
            snprintf(topic, sizeof topic, "%s/%s/cmd", MQTT_TOPIC_BASE, devHex);
            mqtt.subscribe(topic);
            mqttUp = true;
        }
        mqtt.loop();
        sendRecords();
        if (liveReady) { send("live", liveText); liveReady = false; }
    }
}
#endif

/* ============================================================== BLE
 * Service 5ea15e00-0000-...: status (read), challenge (write 16 bytes),
 * response (read + notify), command (write). Every answer starts with the
 * command letter and 1 (done) or 0 (refused):
 *   challenge              -> 'Q' 1 | counter 4 | HMAC 32 | head tag 32
 *   'H' [person hash 8]    -> 'H' 1 | counter 4 | ECDSA r||s 64 | tag 32
 *   'L' lat*1e7 | lon*1e7  -> 'L' 1 | counter 4
 *   'R' from 4 | count 1   -> 'R' n | n x (record 53 | tag 32), n <= 5
 *   'C' index 4            -> 'C' 1 | counter 4 | signature 64
 *   'O' 6 digits           -> 'O' 1 or 0 | reason (text)
 *   'N' restart 1          -> 'N' 1 | flags 1 | bytes 4 | ones 4 | noise 64
 *   'T' unix time 4, 'P' screen 1, 'D' token 32, 'A' token 32,
 *   'S' (start arming)     -> letter, 1 or 0
 * ============================================================== */
#if USE_BLE
#define SVC_UUID   "5ea15e00-0000-4c3e-9b6a-5ea15e5e0000"
#define STAT_UUID  "5ea15e00-0001-4c3e-9b6a-5ea15e5e0000"
#define CHAL_UUID  "5ea15e00-0002-4c3e-9b6a-5ea15e5e0000"
#define RESP_UUID  "5ea15e00-0003-4c3e-9b6a-5ea15e5e0000"
#define CMD_UUID   "5ea15e00-0004-4c3e-9b6a-5ea15e5e0000"

static void bleGotChallenge(const uint8_t *p, size_t n)
{
    if (n == 16) { memcpy(bleChallenge, p, 16); bleChallengePending = true; }
}

static void bleGotCommand(const uint8_t *p, size_t n)
{
    if (n >= 1 && n <= sizeof bleCommand) { memcpy(bleCommand, p, n); bleCommandLen = n; bleCommandPending = true; }
}

#if ESP_ARDUINO_VERSION_MAJOR >= 4                  /* esp32 core 4.x */
static BLECharacteristic chStat, chResp;

static void bleBegin(const char *name)
{
    if (!BLE.begin(name)) { Serial.println("BLE start failed"); return; }
    BLEServer srv = BLE.createServer();
    srv.advertiseOnDisconnect(true);
    BLEService svc = srv.createService(BLEUUID(SVC_UUID));
    chStat = svc.createCharacteristic(BLEUUID(STAT_UUID), BLEProperty::Read, BLEPermission::ReadOpen);
    BLECharacteristic chal = svc.createCharacteristic(BLEUUID(CHAL_UUID), BLEProperty::Write, BLEPermission::WriteOpen);
    chResp = svc.createCharacteristic(BLEUUID(RESP_UUID), BLEProperty::Read | BLEProperty::Notify, BLEPermission::ReadOpen);
    BLECharacteristic cmd = svc.createCharacteristic(BLEUUID(CMD_UUID), BLEProperty::Write, BLEPermission::WriteOpen);
    chal.onWrite([](BLECharacteristic c, const BLEConnInfo &) { size_t n = 0; const uint8_t *p = c.getValue(&n); bleGotChallenge(p, n); });
    cmd.onWrite([](BLECharacteristic c, const BLEConnInfo &) { size_t n = 0; const uint8_t *p = c.getValue(&n); bleGotCommand(p, n); });
    srv.start();
    BLEAdvertising adv = BLE.getAdvertising();
    adv.addServiceUUID(BLEUUID(SVC_UUID));
    adv.start();
}
static void bleStatus(const char *s) { chStat.setValue((const uint8_t *)s, strlen(s)); }
static void bleRespond(const uint8_t *p, size_t n) { chResp.setValue(p, n); chResp.notify(); }

#else                                               /* esp32 core 3.x */
static BLECharacteristic *chStat, *chResp;

class ChalCB : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic *c) override { auto v = c->getValue(); bleGotChallenge((const uint8_t *)v.c_str(), v.length()); }
};
class CmdCB : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic *c) override { auto v = c->getValue(); bleGotCommand((const uint8_t *)v.c_str(), v.length()); }
};
class SrvCB : public BLEServerCallbacks {
    void onDisconnect(BLEServer *s) override { s->startAdvertising(); }
};

static void bleBegin(const char *name)
{
    BLEDevice::init(name);
    BLEServer *srv = BLEDevice::createServer();
    srv->setCallbacks(new SrvCB());
    BLEService *svc = srv->createService(SVC_UUID);
    chStat = svc->createCharacteristic(STAT_UUID, BLECharacteristic::PROPERTY_READ);
    BLECharacteristic *chal = svc->createCharacteristic(CHAL_UUID, BLECharacteristic::PROPERTY_WRITE);
    chResp = svc->createCharacteristic(RESP_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
    BLECharacteristic *cmd = svc->createCharacteristic(CMD_UUID, BLECharacteristic::PROPERTY_WRITE);
    chResp->addDescriptor(new BLE2902());
    chal->setCallbacks(new ChalCB());
    cmd->setCallbacks(new CmdCB());
    svc->start();
    BLEAdvertising *adv = BLEDevice::getAdvertising();
    adv->addServiceUUID(SVC_UUID);
    adv->setScanResponse(true);
    adv->start();
}
static void bleStatus(const char *s) { chStat->setValue((uint8_t *)s, strlen(s)); }
/* Notify only signals "answer ready" (it may be cut to the packet size); the
 * client then reads the full value, which BLE delivers in pieces. */
static void bleRespond(const uint8_t *p, size_t n) { chResp->setValue((uint8_t *)p, n); chResp->notify(); }
#endif

static bool showPage(int n);

static void serviceBle()
{
    static uint32_t lastStat = 0;
    static uint8_t out[2 + 5 * (REC_LEN + TAG_LEN)];
    if (millis() - lastStat > 500) {
        char st[170]; statusLine(st, sizeof st);
        bleStatus(st);
        lastStat = millis();
    }
    if (bleChallengePending) {
        out[0] = 'Q'; out[1] = 1;
        put_be32(out + 2, headCounter());
        seal_challenge_response(&hkey, &chain, bleChallenge, out + 6);
        memcpy(out + 38, chain.last_tag, TAG_LEN);
        bleChallengePending = false;
        bleRespond(out, 70);
    }
    if (!bleCommandPending) return;
    uint8_t c[sizeof bleCommand];
    size_t n = bleCommandLen, len = 2;
    memcpy(c, bleCommand, sizeof c);
    bleCommandPending = false;
    out[0] = c[0]; out[1] = 0;
    if (c[0] == 'H' && (n == 1 || n == 9)) {
        int16_t who[4] = {0, 0, 0, 0};
        if (n == 9) for (int i = 0; i < 4; i++) who[i] = (int16_t)((c[1 + 2*i] << 8) | c[2 + 2*i]);
        if (handover(who, out + 2)) { out[1] = 1; len = 102; }
    } else if (c[0] == 'L' && n == 9) {
        if (locate((int32_t)get_be32(c + 1), (int32_t)get_be32(c + 5))) { out[1] = 1; put_be32(out + 2, headCounter()); len = 6; }
    } else if (c[0] == 'R' && n == 6) {
        uint32_t from = get_be32(c + 1);
        uint8_t want = c[5] > 5 ? 5 : c[5];
        if (LittleFS.exists(LOG_PATH)) {
            File f = LittleFS.open(LOG_PATH, FILE_READ);
            while (out[1] < want && readRecord(f, from + out[1], out + len, out + len + REC_LEN)) { out[1]++; len += REC_LEN + TAG_LEN; }
            f.close();
        }
    } else if (c[0] == 'C' && n == 5) {
        if (LittleFS.exists(CKPT_PATH)) {
            File f = LittleFS.open(CKPT_PATH, FILE_READ);
            if (f.seek((size_t)get_be32(c + 1) * 68) && f.read(out + 2, 68) == 68) { out[1] = 1; len = 70; }
            f.close();
        }
    } else if (c[0] == 'D' && n == 33) out[1] = disarm(c + 1);
    else if (c[0] == 'A' && n == 33) { if (mode == ARMED && tokenValid('A', c + 1)) { authOpen(2); out[1] = 1; } }
    else if (c[0] == 'S' && n == 1) { askArm(); out[1] = mode == ARMING; }
    else if (c[0] == 'T' && n == 5) out[1] = setClock(get_be32(c + 1));
    else if (c[0] == 'P' && n == 2) out[1] = showPage(c[1]);
    else if (c[0] == 'O' && n == 7) {
        char d[7]; memcpy(d, c + 1, 6); d[6] = 0;
        const char *r = openWithCode(d);
        out[1] = !strcmp(r, "ok"); len = 2 + strlen(r); memcpy(out + 2, r, len - 2);
    } else if (c[0] == 'N' && n == 2) {
        if (c[1]) rng_start(&rng);
        randomBytes(out + 11, 64);
        out[1] = 1; out[2] = (uint8_t)rng.failed; put_be32(out + 3, rng.total); put_be32(out + 7, rng.ones); len = 75;
    }
    bleRespond(out, len);
}
#endif

/* ============================================================ serial */
static bool showPage(int n)
{
    if (mode != DISARMED || n < 0 || n >= PAGES) return false;
    if (n == PAGE_NOISE && page != PAGE_NOISE) rng_start(&rng);
    page = (uint8_t)n;
    return true;
}

static void runCommand(char *line)
{
    uint8_t tok[32], hash[8], out[100];
    int16_t who[4] = {0, 0, 0, 0};
    char st[210];
    size_t len = strlen(line);

    if (!strcmp(line, "STATUS")) { statusLine(st, sizeof st); Serial.printf("STATUS %s\n", st); }
    else if (!strcmp(line, "CODE")) Serial.printf("CODE %06lu\n", (unsigned long)seal_check_code(&hkey, &chain));
    else if (!strcmp(line, "CHECK")) printCheck();
    else if (!strcmp(line, "LIVE 1")) liveOut = true;
    else if (!strcmp(line, "LIVE 0")) liveOut = false;
    else if (!strcmp(line, "ARM")) askArm();
    else if (!strcmp(line, "ARM NOW")) { if (mode != ARMED) arm(); }
    else if (!strcmp(line, "HANDOVER")) handover(who, out);
    else if (!strncmp(line, "HANDOVER ", 9) && len == 9 + 16 && fromHex(line + 9, hash, 8)) {
        for (int i = 0; i < 4; i++) who[i] = (int16_t)((hash[2*i] << 8) | hash[2*i + 1]);
        handover(who, out);
    }
    else if (!strncmp(line, "LOC ", 4)) {
        char *e; int32_t lat = strtol(line + 4, &e, 10), lon = strtol(e, NULL, 10);
        if (!locate(lat, lon)) Serial.println("LOC refused");
    }
    else if (!strcmp(line, "DUMP")) dumpLog(0);
    else if (!strncmp(line, "DUMP ", 5)) dumpLog(strtoul(line + 5, NULL, 10));
    else if (!strcmp(line, "BENCH")) bench();
    else if (!strcmp(line, "ENROL")) enrol();
    else if (!strcmp(line, "FACTORY")) factoryReset();
    else if (!strncmp(line, "TIME ", 5)) Serial.println(setClock(strtoul(line + 5, NULL, 10)) ? "OK" : "TIME refused: the clock of an armed seal can't be moved");
    else if (!strncmp(line, "OTP ", 4)) Serial.printf("OTP %s\n", openWithCode(line + 4));
    else if (!strncmp(line, "BAND ", 5)) Serial.println(setBand(line + 5) ? "OK" : "BAND refused");
    else if (!strcmp(line, "TRNG")) printNoise(false);
    else if (!strcmp(line, "TRNG NEW")) printNoise(true);
    else if (!strncmp(line, "PAGE ", 5)) { if (!showPage(atoi(line + 5))) Serial.println("PAGE refused: seal is armed"); }
    else if (!strncmp(line, "DISARM ", 7) && len == 7 + 64 && fromHex(line + 7, tok, 32)) disarm(tok);
    else if (!strncmp(line, "AUTH ", 5) && len == 5 + 64 && fromHex(line + 5, tok, 32)) {
        if (mode == ARMED && tokenValid('A', tok)) authOpen(2); else Serial.println("AUTH rejected");
    }
#if USE_WIFI
    else if (!strcmp(line, "NET")) printNet();
    else if (!strcmp(line, "WIFI CLEAR")) { setNetwork("", "", NULL, 0); printNet(); }
    else if (!strncmp(line, "WIFI ", 5)) {
        char *tab = strchr(line + 5, '\t');
        if (tab) *tab = 0;
        setNetwork(line + 5, tab ? tab + 1 : "", NULL, 0);
        printNet();
    }
    else if (!strncmp(line, "MQTT ", 5)) {
        char *sp = strchr(line + 5, ' ');
        if (sp) *sp = 0;
        setNetwork(NULL, NULL, line + 5, sp ? (uint16_t)atoi(sp + 1) : MQTT_PORT);
        printNet();
    }
#endif
#if USE_TEST_INPUT
    else if (!strncmp(line, "SET ", 4))
        sscanf(line + 4, "%f %f %f %f %f %f %d", &tiA[0], &tiA[1], &tiA[2], &tiT, &tiP, &tiLux, &tiLid);
#endif
    else if (line[0]) Serial.println("? STATUS CODE CHECK LIVE NET BENCH TIME ARM HANDOVER LOC DUMP ENROL DISARM AUTH OTP TRNG PAGE BAND FACTORY WIFI MQTT");
}

static void serviceSerial()
{
    static char line[200];
    static size_t n = 0;
    while (Serial.available()) {
        char c = Serial.read();
        if (c == '\r') continue;
        if (c != '\n') { if (n < sizeof line - 1) line[n++] = c; continue; }
        line[n] = 0; n = 0;
        runCommand(line);
        secure_zero(line, sizeof line);            /* may have held a password or token */
    }
    static uint32_t last = 0;
    if (liveOut && millis() - last > 400) {
        last = millis();
        char j[200]; liveJson(j, sizeof j);
        Serial.printf("LIVE %s\n", j);
    }
}

static void serviceButton()
{
    static uint32_t downAt = 0;
    bool down = digitalRead(PIN_BUTTON) == LOW;
    if (down && !downAt) downAt = millis();
    if (!down && downAt) {
        uint32_t held = millis() - downAt; downAt = 0;
        int16_t nobody[4] = {0, 0, 0, 0};
        uint8_t out[100];
        if (mode == ARMED) { if (held > 1500) handover(nobody, out); }
        else if (mode != DISARMED || held <= 50) return;
        else if (held > 800) { showPage((page + 1) % PAGES); beep(1); }
        else if (page != PAGE_STATUS) showPage(PAGE_STATUS);
        else askArm();
    }
}

/* ============================================================== OLED */
/* Demo screen 1: every dot is one fresh bit from the hardware generator. */
static void drawNoise()
{
    uint8_t b[16];
    for (int y = 0; y < 50; y++) {
        randomBytes(b, sizeof b);
        for (int x = 0; x < 128; x++) if (b[x >> 3] & (1 << (x & 7))) screen->drawPixel(x, y, SSD1306_WHITE);
    }
    screen->setTextSize(1);
    screen->setCursor(0, 55);
    if (rng.failed) screen->print("NOISE FAILED");
    else screen->printf("Noise ok, %.2f%% ones", rng.ones * 12.5 / rng.total);
}

/* Demo screen 2: the same 6 digits as Google Authenticator on the phone. */
static void drawOpeningCode()
{
    screen->setTextSize(1);
    screen->setCursor(0, 0);
    if (!timeSynced()) { screen->print("Opening code\n\nSet the clock first:\nUSB, Bluetooth or\nWi-Fi"); return; }
    uint8_t s[OTP_SECRET_LEN];
    uint32_t now = (uint32_t)time(nullptr), left = OTP_STEP_S - now % OTP_STEP_S;
    otp_secret(&hkey, chain.dev_id, s);
    uint32_t c = otp_code(s, now / OTP_STEP_S);
    secure_zero(s, sizeof s);
    screen->printf("Opening code   %2lu s", (unsigned long)left);
    screen->setTextSize(3);
    screen->setCursor(1, 17);
    screen->printf("%03lu %03lu", (unsigned long)(c / 1000), (unsigned long)(c % 1000));
    screen->fillRect(0, 46, 128 * left / OTP_STEP_S, 3, SSD1306_WHITE);
    screen->setTextSize(1);
    screen->setCursor(0, 55);
    screen->print("Same as on the phone?");
}

static void drawStatus()
{
    screen->setTextSize(1);
    screen->setCursor(0, 0);
    screen->printf("SealSense  #%lu", (unsigned long)headCounter());
    screen->setTextSize(2);
    screen->setCursor(0, 12);
    screen->print(mode == ARMING ? "CLOSE LID" : stateName());
    screen->setTextSize(1);
    screen->setCursor(0, 32);
    uint32_t code = seal_check_code(&hkey, &chain);
    screen->printf("Code %03lu %03lu", (unsigned long)(code / 1000), (unsigned long)(code % 1000));
    screen->setCursor(0, 42);
    if (authorised()) screen->print("Opening approved");
    else if (chain.next_counter >= logMax) screen->print("LOG FULL");
    else screen->printf("Last: %s", eventName(lastEvent));
    screen->setCursor(0, 54);
    if (isnan(det.temp_c)) screen->printf("--.-C %4.0flx %3.0fdeg", det.lux, det.tilt_deg);
    else screen->printf("%4.1fC %4.0flx %3.0fdeg", det.temp_c, det.lux, det.tilt_deg);
}

static void serviceDisplay()
{
    static uint32_t last = 0;
    if (millis() - last < (page == PAGE_NOISE ? 150 : 1000)) return;
    last = millis();
    digitalWrite(PIN_LED, mode == ARMED && (tampered || alert) ? ((last / 1000) & 1) : mode == ARMED);
    if (!haveOled) return;
    screen->clearDisplay();
    screen->setTextColor(SSD1306_WHITE);
    if (page == PAGE_NOISE) drawNoise();
    else if (page == PAGE_CODE) drawOpeningCode();
    else drawStatus();
    screen->display();
    Wire.setClock(400000);                          /* display() drops it to 100 kHz */
}

/* ============================================================== setup */
void setup()
{
    setCpuFrequencyMhz(CPU_MHZ);
    Serial.begin(115200);
    Serial.printf("\nSealSense %s starts\n", FW_VERSION);     /* before the boards, so a bad wire is easy to tell from a dead chip */
    pinMode(PIN_BUTTON, INPUT_PULLUP);
    pinMode(PIN_LID_SWITCH, INPUT_PULLUP);
    pinMode(PIN_LED, OUTPUT);
    pinMode(PIN_BUZZER, OUTPUT);
    digitalWrite(PIN_BUZZER, LOW);

    Wire.begin(PIN_SDA, PIN_SCL);
    Wire.setTimeOut(20);                            /* a loose wire must not freeze the seal */
    beginBoards();
    beginClock();
    rng_start(&rng);
    Serial.printf("boards: MPU6050 %d  BMP180 %d  APDS9960 %d  OLED %d\n",
                  haveImu, haveBmp, haveApds, haveOled);

    det_config cfg = { SHOCK_G, FREEFALL_G, FREEFALL_MIN_MS, TILT_LIMIT_DEG, TILT_CLEAR_DEG, TILT_HOLD_MS,
                       TEMP_MIN_C, TEMP_MAX_C, TEMP_HOLD_S * 1000UL, LIGHT_LUX, LIGHT_CONFIRM, LIGHT_DARK_MS, 50 };
    det_init(&det, &cfg);

    if (!LittleFS.begin(true)) Serial.println("LittleFS mount failed");
    logMax = LittleFS.totalBytes() > 65536 ? (LittleFS.totalBytes() - 32768) / (REC_LEN + TAG_LEN) : 0;
    nvs.begin("seal", false);
    if (psa_crypto_init() != PSA_SUCCESS) Serial.println("PSA crypto start failed");
    loadKeys();
    det.cfg.temp_min_c = nvs.getFloat("tlo", TEMP_MIN_C);
    det.cfg.temp_max_c = nvs.getFloat("thi", TEMP_MAX_C);

    chain.dev_id = nvs.getUInt("dev", 0);
    if (!chain.dev_id) {                            /* device ID = SHA-256 of the chip's MAC */
        uint8_t mac[8], d[32];
        uint64_t e = ESP.getEfuseMac();
        memcpy(mac, &e, 8);
        ss_sha256(mac, 8, d);
        chain.dev_id = get_be32(d);
        nvs.putUInt("dev", chain.dev_id);
    }
    recoverChain();
    if (nvs.getBytesLength("otp") == sizeof otp) nvs.getBytes("otp", &otp, sizeof otp);
    otp_resume(&otp, uptimeS());
    mode = nvs.getBool("armed", false) ? ARMED : DISARMED;
    if (nvs.getBytesLength("ref") == sizeof det.ref) nvs.getBytes("ref", det.ref, sizeof det.ref);

    char name[24];
    snprintf(name, sizeof name, "SealSense-%04lX", (unsigned long)(chain.dev_id & 0xffff));
#if USE_WIFI
    snprintf(devHex, sizeof devHex, "%08lx", (unsigned long)chain.dev_id);
    loadNetwork();
    netLock = xSemaphoreCreateMutex();
    logged = pubNext = chain.next_counter;          /* the control room asks for older ones */
    if (LittleFS.exists(CKPT_PATH)) { File f = LittleFS.open(CKPT_PATH, FILE_READ); signatures = sigNext = f ? f.size() / 68 : 0; if (f) f.close(); }
#if !USE_BLE
    WiFi.mode(WIFI_STA);                            /* some radio has to feed the random numbers */
    radioOn = true;
#endif
    mqtt.setBufferSize(512);
    mqtt.setSocketTimeout(5);
    mqtt.setCallback(onMqtt);
    /* Priority 0 shares the core with the idle task, which has to run now and
     * then: PubSubClient waits in a busy loop when a broker stays silent. */
    xTaskCreatePinnedToCore(netTask, "network", 8192, NULL, 0, NULL, 0);
#endif
#if USE_BLE
    bleBegin(name);
    radioOn = true;
#endif

    /* Power came back while armed: someone may have removed the battery. */
    if (mode == ARMED) {
        det_arm(&det, 1);
        tampered = true;
        logEvent4(EV_BOOT, (int16_t)esp_reset_reason(), 1, 0, 0);
        beep(3);
    }
    Serial.printf("%s ready, device %08lx, next record #%lu, %s\n", name,
                  (unsigned long)chain.dev_id, (unsigned long)chain.next_counter, stateName());
}

void loop()
{
    static uint32_t lastPass = 0;
    uint32_t now = millis();
    if (lastPass && mode == ARMED && now - lastPass > longestPause) longestPause = now - lastPass;
    lastPass = now;

    serviceSerial();
    serviceButton();
    serviceImu();
    serviceEnv();
    serviceLight();
    serviceLid();
    serviceArming();
    serviceHeartbeat();
    serviceClock();
    serviceBuzzer();
    serviceDisplay();
#if USE_WIFI
    serviceLive();
#endif
#if USE_BLE
    serviceBle();
#endif
    delay(1);                                       /* let the radio tasks run */
}
