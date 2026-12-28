/*
 * config.h - SealSense settings. Tune the thresholds during testing.
 */
#ifndef CONFIG_H
#define CONFIG_H

#define FW_VERSION        "2.3.0"

/* ---------- features ---------- */
#ifdef SEAL_EMULATOR             /* tests/emulator: no radio, typed-in sensors */
#define USE_WIFI          0
#define USE_BLE           0
#define USE_TEST_INPUT    1
#else
#define USE_WIFI          1      /* live upload of signed records over MQTT   */
#define USE_BLE           1      /* courier phone: check, hand-over, location  */
#define USE_TEST_INPUT    0
#endif
#define USE_GESTURE       0      /* gesture code = authorised opening. It needs a
                                    window over the APDS9960 that lets infrared
                                    through but no visible light; in a closed
                                    dark box the sensor can't see a hand       */
#define LID_SWITCH_FITTED 1      /* 0 = bench test without the lid switch      */
#define CPU_MHZ           160    /* 80 saves more battery, 240 is the maximum  */

/* ---------- Wi-Fi / MQTT ----------
 * Leave these as they are. The network is set from the website (Build tab) or
 * with the serial command WIFI and is kept in flash, so no password is ever
 * written in the code. A phone hotspot works; only 2.4 GHz networks do. */
#define WIFI_SSID         ""
#define WIFI_PASS         ""
#define MQTT_HOST         "broker.hivemq.com" /* public test broker           */
#define MQTT_PORT         1883
#define MQTT_USER         ""                /* for a private broker            */
#define MQTT_PASS         ""
#define MQTT_TOPIC_BASE   "sealsense"       /* sealsense/<id>/rec|ckpt|live    */
#define NTP_SERVER        "pool.ntp.org"

/* ---------- pins (ESP32 DevKit) ---------- */
#define PIN_SDA           21
#define PIN_SCL           22
#define PIN_BUTTON        0     /* on-board BOOT button: arm / hand-over       */
#define PIN_LED           2     /* on-board LED                                */
#define PIN_BUZZER        25    /* on the MYOSA motherboard: 12                */
#define PIN_LID_SWITCH    33    /* microswitch to GND, closed lid = LOW        */

/* Screen with 7 pins (GND VCC D0 D1 RES DC CS, SPI). Used by itself when no
 * I2C screen answers at 0x3C. With the usual 4-pin screen these stay free. */
#define PIN_OLED_D0       19    /* clock                                       */
#define PIN_OLED_D1       18    /* data                                        */
#define PIN_OLED_RES      17
#define PIN_OLED_DC       16
#define PIN_OLED_CS       4

/* ---------- MPU6050: shock, drop, tilt ---------- */
#define SHOCK_G           3.0f    /* |a| above this = shock event             */
#define FREEFALL_G        0.35f   /* |a| below this = free fall               */
#define FREEFALL_MIN_MS   60      /* shorter dips are ignored (~2 cm drop)    */
#define TILT_LIMIT_DEG    45.0f   /* tilt from armed orientation              */
#define TILT_CLEAR_DEG    30.0f   /* hysteresis                               */
#define TILT_HOLD_MS      2000    /* must stay tilted this long               */
#define IMU_PERIOD_MS     10      /* 100 Hz sampling                          */

/* ---------- BMP180: temperature band ---------- */
#define TEMP_MIN_C        2.0f    /* vaccine cold chain: 2-8 C                */
#define TEMP_MAX_C        8.0f    /* use e.g. 15-30 C for a room demo         */
#define TEMP_HOLD_S       60      /* excursion must last this long            */
#define ENV_PERIOD_MS     10000

/* ---------- APDS9960: light inside the box ---------- */
#define LIGHT_LUX         5.0f    /* above this inside a closed box = opened  */
#define LIGHT_PERIOD_MS   200
#define LIGHT_CONFIRM     2       /* consecutive readings                      */
#define LIGHT_DARK_MS     5000    /* dark this long = lid closed again         */

/* ---------- log ---------- */
#define HEARTBEAT_S       300     /* signed heartbeat every 5 minutes          */
#define AUTH_WINDOW_S     120     /* openings within this window = authorised  */
#define ARM_QUIET_MS      3000    /* lid closed and dark this long = arm       */
#define ARM_TIMEOUT_S     120     /* give up arming after this                 */
#define LOG_PATH          "/seal.log"   /* LittleFS: 53-byte record + 32-byte tag */
#define CKPT_PATH         "/ckpt.log"   /* hand-over signatures: counter + r||s   */

/* Gesture code for an authorised opening (APDS9960 names) */
static const char *AUTH_GESTURE[] = { "UP", "RIGHT", "DOWN" };
#define AUTH_GESTURE_LEN  3

#endif
