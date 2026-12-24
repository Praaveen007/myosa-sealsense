/*
 * sealdetect.c - SealSense event detection (portable C, no Arduino code)
 */
#include "sealdetect.h"
#include <math.h>
#include <string.h>

static int16_t c16(float x)
{
    if (isnan(x)) return DET_NO_TEMP;
    if (x > 32767.0f) return 32767;
    if (x < -32768.0f) return -32768;
    return (int16_t)x;
}

void det_default_config(det_config *c)
{
    c->shock_g = 3.0f;
    c->freefall_g = 0.35f;
    c->freefall_min_ms = 60;
    c->tilt_limit_deg = 45.0f;
    c->tilt_clear_deg = 30.0f;
    c->tilt_hold_ms = 2000;
    c->temp_min_c = 2.0f;
    c->temp_max_c = 8.0f;
    c->temp_hold_ms = 60000;
    c->light_lux = 5.0f;
    c->light_confirm = 2;
    c->light_dark_ms = 5000;
    c->lid_debounce_ms = 50;
}

void det_init(seal_detector *d, const det_config *c)
{
    memset(d, 0, sizeof *d);
    d->cfg = *c;
    d->g = 1.0f;
    d->temp_c = NAN;
    d->pressure_pa = NAN;
    d->ref[2] = DET_ONE_G;
    d->temp_state = EV_TEMP_OK;
    d->lid_open = -1;
    d->lid_last = -1;
}

void det_set_reference(seal_detector *d, float x, float y, float z)
{
    d->ref[0] = x; d->ref[1] = y; d->ref[2] = z;
}

void det_arm(seal_detector *d, int armed)
{
    d->armed = armed;
    d->in_freefall = d->in_impact = d->tilted = d->tilt_timing = 0;
    d->peak = d->ff_peak = 0;
    d->shock_after = 0;
    d->temp_state = EV_TEMP_OK;
    d->temp_timing = 0;
    d->bright = 0;
    d->light_open = d->dark_timing = 0;
}

void det_snapshot(const seal_detector *d, float a_cms2, int16_t v[4])
{
    v[0] = c16(a_cms2);
    v[1] = c16(d->tilt_deg * 10.0f);
    v[2] = c16(d->temp_c * 100.0f);          /* NAN becomes DET_NO_TEMP */
    v[3] = c16(d->lux);
}

float det_drop_height_cm(uint32_t freefall_ms)
{
    float t = (float)freefall_ms / 1000.0f;
    return 0.5f * DET_ONE_G * t * t;
}

/* Called about 100 times a second. */
int det_accel(seal_detector *d, uint32_t now, float ax, float ay, float az, int16_t v[4])
{
    const det_config *c = &d->cfg;
    float m = sqrtf(ax*ax + ay*ay + az*az);
    if (isnan(m)) return -1;                 /* failed I2C read */
    d->g = m / DET_ONE_G;

    /* Tilt from the armed orientation, measured only when nearly still,
     * because then the accelerometer sees gravity and nothing else. */
    if (fabsf(d->g - 1.0f) < 0.15f) {
        float rm = sqrtf(d->ref[0]*d->ref[0] + d->ref[1]*d->ref[1] + d->ref[2]*d->ref[2]);
        if (rm > 0) {
            float cosv = (ax*d->ref[0] + ay*d->ref[1] + az*d->ref[2]) / (m * rm);
            if (cosv > 1.0f) cosv = 1.0f;
            if (cosv < -1.0f) cosv = -1.0f;
            d->tilt_deg = acosf(cosv) * 57.29578f;
        }
    }
    if (!d->armed) return -1;

    /* Drop: free fall, then an impact. The free-fall time gives the height. */
    if (d->g < c->freefall_g) {
        if (!d->in_freefall) { d->in_freefall = 1; d->ff_start = now; }
    } else if (d->in_freefall) {
        uint32_t dur = now - d->ff_start;
        d->in_freefall = 0;
        if (dur >= c->freefall_min_ms) {
            d->ff_dur = dur;
            d->ff_peak = m;
            d->in_impact = 1;
            d->impact_until = now + 200;     /* look for the impact peak */
            d->peak = 0;
        }
    }
    if (d->in_impact) {
        if (m > d->ff_peak) d->ff_peak = m;
        if ((int32_t)(now - d->impact_until) >= 0) {
            d->in_impact = 0;
            d->shock_after = now + 2000;     /* the bounce belongs to the drop */
            v[0] = c16((float)d->ff_dur);
            v[1] = c16(det_drop_height_cm(d->ff_dur));
            v[2] = c16(d->ff_peak);
            v[3] = 0;
            return EV_DROP;
        }
        return -1;
    }

    /* Shock: report the peak once |a| falls back, at most one every 2 s. */
    if (d->g > c->shock_g && (int32_t)(now - d->shock_after) >= 0) {
        if (m > d->peak) d->peak = m;
    } else if (d->peak > 0) {
        det_snapshot(d, d->peak, v);
        d->peak = 0;
        d->shock_after = now + 2000;
        return EV_SHOCK;
    }

    /* Tilt beyond the limit for the hold time. */
    if (!d->tilted && d->tilt_deg > c->tilt_limit_deg) {
        if (!d->tilt_timing) { d->tilt_timing = 1; d->tilt_since = now; }
        if (now - d->tilt_since > c->tilt_hold_ms) {
            d->tilted = 1;
            det_snapshot(d, m, v);
            return EV_TILT;
        }
    } else if (d->tilt_deg < c->tilt_clear_deg) {
        d->tilted = d->tilt_timing = 0;
    }
    return -1;
}

int det_temperature(seal_detector *d, uint32_t now, float temp_c, float pressure_pa, int16_t v[4])
{
    const det_config *c = &d->cfg;
    int want;
    float limit;
    d->temp_c = temp_c;
    d->pressure_pa = pressure_pa;
    if (!d->armed || isnan(temp_c)) return -1;

    want = temp_c > c->temp_max_c ? EV_TEMP_HIGH : temp_c < c->temp_min_c ? EV_TEMP_LOW : EV_TEMP_OK;
    if (want == d->temp_state) { d->temp_timing = 0; return -1; }
    if (!d->temp_timing) { d->temp_timing = 1; d->temp_since = now; }
    if (want != EV_TEMP_OK && now - d->temp_since < c->temp_hold_ms) return -1;

    /* the limit that was crossed: on the way out, or on the way back in */
    limit = (want == EV_TEMP_HIGH || (want == EV_TEMP_OK && d->temp_state == EV_TEMP_HIGH))
            ? c->temp_max_c : c->temp_min_c;
    v[0] = c16(temp_c * 100.0f);
    v[1] = c16(limit * 100.0f);
    v[2] = isnan(pressure_pa) ? 0 : c16(pressure_pa / 10.0f);    /* hPa*10 */
    v[3] = 0;
    d->temp_state = want;
    d->temp_timing = 0;
    return want;
}

int det_light(seal_detector *d, uint32_t now, float lux, int authorised, int16_t v[4])
{
    const det_config *c = &d->cfg;
    if (isnan(lux)) return -1;
    d->lux = lux;
    if (!d->armed) return -1;

    if (lux > c->light_lux) {
        d->dark_timing = 0;
        if (!d->light_open && ++d->bright >= c->light_confirm) {
            d->light_open = 1;
            v[0] = c16(lux);
            v[1] = c16(c->light_lux);
            v[2] = c16(d->g * DET_ONE_G);
            v[3] = authorised ? 1 : 0;
            return EV_LIGHT;
        }
    } else {
        d->bright = 0;
        if (d->light_open) {
            if (!d->dark_timing) { d->dark_timing = 1; d->dark_since = now; }
            if (now - d->dark_since > c->light_dark_ms) { d->light_open = 0; d->dark_timing = 0; }
        }
    }
    return -1;
}

int det_lid(seal_detector *d, uint32_t now, int open, int authorised, int16_t v[4])
{
    int first;
    if (open != d->lid_last) { d->lid_last = open; d->lid_changed = now; return -1; }
    if (now - d->lid_changed < d->cfg.lid_debounce_ms || open == d->lid_open) return -1;
    first = d->lid_open < 0;                 /* first stable reading, not a change */
    d->lid_open = open;
    if (!d->armed || first) return -1;
    v[0] = open ? 1 : 0;
    v[1] = authorised ? 1 : 0;
    v[2] = v[3] = 0;
    return EV_LID_SWITCH;
}
