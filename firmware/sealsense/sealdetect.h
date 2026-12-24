/*
 * sealdetect.h - SealSense event detection (portable C)
 *
 * Turns raw sensor samples into events: shock, drop (with height), tilt,
 * temperature band, light inside the box, lid switch.
 *
 * No Arduino code here. The same file runs in three places:
 *   - on the ESP32 (sealsense.ino),
 *   - in the PC tests (tests/test_detect.c),
 *   - in the website, compiled to WebAssembly (tools/build_wasm.sh).
 *
 * Every det_*() function returns an event code from seallog.h, or -1 for
 * "nothing happened". When it returns an event, v[4] holds the four signed
 * 16-bit values that go into the record.
 */
#ifndef SEALDETECT_H
#define SEALDETECT_H

#include <stdint.h>
#include "seallog.h"

#ifdef __cplusplus
extern "C" {
#endif

#define DET_ONE_G   981.0f          /* cm/s^2, the unit of the MYOSA library */
#define DET_NO_TEMP (-32768)        /* "no temperature reading" in a record  */

typedef struct {
    float    shock_g;               /* |a| above this = shock                */
    float    freefall_g;            /* |a| below this = free fall            */
    uint32_t freefall_min_ms;       /* shorter dips are ignored              */
    float    tilt_limit_deg;        /* tilt from the armed orientation       */
    float    tilt_clear_deg;        /* hysteresis                            */
    uint32_t tilt_hold_ms;
    float    temp_min_c, temp_max_c;
    uint32_t temp_hold_ms;          /* excursion must last this long         */
    float    light_lux;             /* above this in a closed box = opened   */
    uint32_t light_confirm;         /* consecutive bright readings           */
    uint32_t light_dark_ms;         /* dark this long = lid closed again     */
    uint32_t lid_debounce_ms;
} det_config;

typedef struct {
    det_config cfg;
    int   armed;
    /* live values, valid armed or not */
    float g;                        /* |a| in g                              */
    float tilt_deg;
    float temp_c;                   /* NAN until the first reading           */
    float pressure_pa;
    float lux;
    int   lid_open;                 /* -1 unknown, 0 closed, 1 open          */
    /* internal state */
    float    ref[3];
    uint32_t ff_start, ff_dur, impact_until, shock_after, tilt_since;
    int      in_freefall, in_impact, tilted, tilt_timing;
    float    peak, ff_peak;
    int      temp_state;            /* EV_TEMP_OK / HIGH / LOW               */
    int      temp_timing;
    uint32_t temp_since;
    uint32_t bright, dark_since;
    int      light_open, dark_timing;
    int      lid_last;
    uint32_t lid_changed;
} seal_detector;

void det_default_config(det_config *c);
void det_init(seal_detector *d, const det_config *c);

/* "This side up": gravity vector (cm/s^2) measured when the seal is armed */
void det_set_reference(seal_detector *d, float x, float y, float z);

/* Start or stop watching. Clears every pending measurement. */
void det_arm(seal_detector *d, int armed);

int det_accel(seal_detector *d, uint32_t now_ms, float ax, float ay, float az, int16_t v[4]);
int det_temperature(seal_detector *d, uint32_t now_ms, float temp_c, float pressure_pa, int16_t v[4]);
int det_light(seal_detector *d, uint32_t now_ms, float lux, int authorised, int16_t v[4]);
int det_lid(seal_detector *d, uint32_t now_ms, int open, int authorised, int16_t v[4]);

/* Values of a heartbeat, shock or tilt record: |a|, tilt*10, temp*100, lux */
void det_snapshot(const seal_detector *d, float a_cms2, int16_t v[4]);

/* Drop height from the free-fall time: h = g t^2 / 2, in cm */
float det_drop_height_cm(uint32_t freefall_ms);

#ifdef __cplusplus
}
#endif
#endif
