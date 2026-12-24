/*
 * test_detect.c - checks the event detection on synthetic sensor traces
 *
 * Builds sealdetect.c exactly as the ESP32 does and feeds it 100 Hz samples
 * with noise: drops from known heights, knocks, tilts, temperature excursions,
 * light and lid changes, plus long quiet and "bumpy road" stretches that must
 * NOT raise an alarm.
 *
 * These are calculated signals, not recordings from the real board.
 */
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "../firmware/sealsense/sealdetect.h"

static int fails = 0;
static uint32_t rng = 12345;

static float noise(float amp)                    /* uniform, repeatable */
{
    rng = rng * 1664525u + 1013904223u;
    return amp * (((rng >> 8) & 0xffff) / 32767.5f - 1.0f);
}

static void check(const char *name, int ok)
{
    printf("%s %s\n", ok ? "ok  " : "FAIL", name);
    fails += !ok;
}

static seal_detector fresh(void)
{
    det_config c; seal_detector d;
    det_default_config(&c);
    det_init(&d, &c);
    det_set_reference(&d, 0, 0, DET_ONE_G);
    det_arm(&d, 1);
    return d;
}

/* n samples of a constant vector; returns the last event seen, or -1 */
static int feed(seal_detector *d, uint32_t *t, int n, float x, float y, float z, float amp, int16_t v[4])
{
    int i, got = -1;
    int16_t w[4];
    for (i = 0; i < n; i++) {
        int e = det_accel(d, *t, x + noise(amp), y + noise(amp), z + noise(amp), w);
        if (e >= 0) { int k; got = e; for (k = 0; k < 4; k++) v[k] = w[k]; }
        *t += 10;
    }
    return got;
}

int main(void)
{
    int16_t v[4];
    char name[120];

    {   /* drops: height from the free-fall time */
        int heights[] = { 10, 20, 30, 50, 75, 100 }, i;
        for (i = 0; i < 6; i++) {
            int trial, right = 0; float worst = 0;
            for (trial = 0; trial < 200; trial++) {
                seal_detector d = fresh();
                uint32_t t = 1000 + (uint32_t)trial * 7;       /* any phase against the 10 ms tick */
                float fall_ms = 1000.0f * sqrtf(2.0f * heights[i] / DET_ONE_G), err;
                int n = (int)(fall_ms / 10.0f + (trial % 10) / 10.0f), e;
                feed(&d, &t, 50, 0, 0, DET_ONE_G, 15, v);
                feed(&d, &t, n, 0, 0, 0, 25, v);
                feed(&d, &t, 3, 300, -200, 4800, 200, v);      /* impact, about 5 g */
                e = feed(&d, &t, 60, 0, 0, DET_ONE_G, 15, v);
                err = fabsf((float)(v[1] - heights[i])) / heights[i];
                if (e == EV_DROP) right++;
                if (err > worst) worst = err;
            }
            snprintf(name, sizeof name, "drop from %3d cm: %d/200 found, height within %.0f %%", heights[i], right, worst * 100);
            check(name, right == 200 && worst < 0.16f);
        }
    }
    {   /* a knock is a shock, not a drop */
        int trial, right = 0;
        for (trial = 0; trial < 200; trial++) {
            seal_detector d = fresh(); uint32_t t = 1000; int e;
            feed(&d, &t, 50, 0, 0, DET_ONE_G, 15, v);
            feed(&d, &t, 1 + trial % 3, 3400 + trial * 5.0f, 300, DET_ONE_G, 60, v);
            e = feed(&d, &t, 60, 0, 0, DET_ONE_G, 15, v);
            right += e == EV_SHOCK && v[0] > 3000;
        }
        snprintf(name, sizeof name, "knock above 3 g: %d/200 reported as SHOCK", right);
        check(name, right == 200);
    }
    {   /* two knocks inside 2 s are one report; a third later is a second */
        seal_detector d = fresh(); uint32_t t = 1000; int i, n = 0;
        for (i = 0; i < 600; i++) {
            float z = (i == 50 || i == 120 || i == 400) ? 4200 : DET_ONE_G;
            n += det_accel(&d, t, 0, 0, z, v) == EV_SHOCK; t += 10;
        }
        check("repeated knocks: at most one SHOCK every 2 s", n == 2);
    }
    {   /* tilt: reported once after 2 s, again only after it was put upright */
        seal_detector d = fresh(); uint32_t t = 1000; int e1, e2, e3, e4;
        float s = DET_ONE_G * sinf(60 * 0.01745329f), c = DET_ONE_G * cosf(60 * 0.01745329f);
        feed(&d, &t, 50, 0, 0, DET_ONE_G, 10, v);
        e1 = feed(&d, &t, 150, s, 0, c, 10, v);                /* 1.5 s: too short */
        e2 = feed(&d, &t, 150, s, 0, c, 10, v);                /* now past 2 s     */
        check("tilt of 60 deg: angle read correctly", abs(v[1] - 600) < 20);
        e3 = feed(&d, &t, 500, s, 0, c, 10, v);                /* no repeats       */
        feed(&d, &t, 100, 0, 0, DET_ONE_G, 10, v);
        e4 = feed(&d, &t, 300, s, 0, c, 10, v);
        check("tilt: quiet before 2 s, one report, then again after being set upright",
              e1 == -1 && e2 == EV_TILT && e3 == -1 && e4 == EV_TILT);
    }
    {   /* one hour of a bumpy road below the limits: no false alarms */
        seal_detector d = fresh(); uint32_t t = 1000; long i, n = 0;
        for (i = 0; i < 360000; i++) {
            float bump = 500.0f * sinf(i * 0.21f) * (((i / 700) % 3) == 0);
            n += det_accel(&d, t, noise(150), noise(150), DET_ONE_G + bump + noise(200), v) >= 0;
            t += 10;
        }
        check("one hour of road vibration (0.3 to 1.7 g): no false alarm", n == 0);
    }
    {   /* short dips while carrying the box are not drops */
        seal_detector d = fresh(); uint32_t t = 1000; int i, n = 0;
        for (i = 0; i < 100; i++) {
            feed(&d, &t, 30, 0, 0, DET_ONE_G, 20, v);
            n += feed(&d, &t, 5, 0, 0, 120, 30, v) >= 0;       /* 50 ms */
        }
        check("50 ms dips while handling: not reported as drops", n == 0);
    }
    {   /* temperature: must last 60 s, then report going out and coming back */
        seal_detector d = fresh(); uint32_t t = 0; int i, hi = 0, ok = 0, lo = 0, early = 0;
        for (i = 0; i < 60; i++, t += 10000) {
            float T = i < 10 ? 5.0f : i < 14 ? 9.5f : i < 20 ? 5.0f : i < 32 ? 9.1f : i < 40 ? 7.6f : 1.2f;
            int e = det_temperature(&d, t, T, 100940, v);
            if (e == EV_TEMP_HIGH) { hi++; early |= i < 20; check("  over 8 C for 60 s: limit in the record is 8.00", v[1] == 800 && v[0] == 910); }
            if (e == EV_TEMP_OK)   { ok++; check("  back inside: record names the 8 C limit", v[1] == 800); }
            if (e == EV_TEMP_LOW)  { lo++; check("  below 2 C: limit in the record is 2.00", v[1] == 200); }
        }
        check("temperature: 40 s warm spell ignored, 2 min excursion found, recovery and cold found",
              hi == 1 && ok == 1 && lo == 1 && !early);
        check("failed temperature reading is ignored", det_temperature(&d, t, NAN, NAN, v) == -1);
    }
    {   /* light: two readings needed, one report per opening */
        seal_detector d = fresh(); uint32_t t = 0; int i, n = 0, first = -1;
        for (i = 0; i < 200; i++, t += 200) {
            float lux = i == 20 ? 40 : (i >= 50 && i < 80) ? 260 : (i >= 85 && i < 90) ? 250 : i >= 150 ? 300 : 0;
            if (det_light(&d, t, lux, 0, v) == EV_LIGHT) { if (first < 0) first = i; n++; }
        }
        check("light: a single 0.2 s glitch is ignored", first == 51);
        check("light: one report per opening, new report after 5 s of dark", n == 2);
        det_light(&d, t, 0, 0, v);
        det_arm(&d, 1);
        det_light(&d, t += 200, 200, 1, v);
        check("light: authorised opening is marked", det_light(&d, t += 200, 200, 1, v) == EV_LIGHT && v[3] == 1);
    }
    {   /* lid switch: bounce, start-up reading */
        seal_detector d = fresh(); uint32_t t = 0; int i, n = 0, last = -1;
        for (i = 0; i < 400; i++, t += 5) {
            int open = i < 100 ? 0 : i < 110 ? (i & 1) : i < 250 ? 1 : i < 256 ? (i & 1) : 0;
            if (det_lid(&d, t, open, 0, v) == EV_LID_SWITCH) { n++; last = v[0]; }
        }
        check("lid switch: bounce gives exactly one OPEN and one CLOSED", n == 2 && last == 0);
        d = fresh();
        for (i = 0, n = 0, t = 0; i < 100; i++, t += 5) n += det_lid(&d, t, 1, 0, v) >= 0;
        check("lid switch: first reading after start-up is not an event", n == 0);
    }
    {   /* disarmed: nothing is reported, live values still update */
        seal_detector d = fresh(); uint32_t t = 0; int n = 0;
        det_arm(&d, 0);
        n += feed(&d, &t, 40, 0, 0, 0, 5, v) >= 0;
        n += feed(&d, &t, 40, 0, 0, 5000, 5, v) >= 0;
        n += det_light(&d, t, 300, 0, v) >= 0; n += det_light(&d, t + 200, 300, 0, v) >= 0;
        check("disarmed seal reports nothing", n == 0 && d.lux == 300 && d.g > 4.9f);
    }
    printf(fails ? "\n%d FAILED\n" : "\nall detection tests passed\n", fails);
    return fails != 0;
}
