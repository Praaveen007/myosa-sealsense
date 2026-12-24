/*
 * sealwasm.c - the seal's own C code, callable from the website
 *
 * Builds sealcrypto.c, seallog.c, sealdetect.c, sealotp.c and sealrng.c (the
 * files that run on the ESP32) into WebAssembly. The website's simulated seal signs and detects with
 * this; the website's verifier is a separate JavaScript implementation, so the
 * two check each other. Build: sh tools/build_wasm.sh
 *
 * Data is passed through one shared buffer (w_buf). Up to 8 seals at a time.
 */
#include <string.h>
#include "../firmware/sealsense/sealcrypto.h"
#include "../firmware/sealsense/seallog.h"
#include "../firmware/sealsense/sealdetect.h"
#include "../firmware/sealsense/sealotp.h"
#include "../firmware/sealsense/sealrng.h"

#define EXPORT(name) __attribute__((export_name(#name)))
#define SEALS 8

static struct { ss_hmac_key key; seal_chain chain; seal_detector det; otp_guard otp; } S[SEALS];
static seal_rng rng;
static uint8_t buf[8192];
static int16_t v[4];

EXPORT(w_buf) uint8_t *w_buf(void) { return buf; }
EXPORT(w_v)   int16_t *w_v(void)   { return v; }

/* key in buf[0..31] */
EXPORT(w_open) void w_open(int s, uint32_t dev)
{
    det_config c;
    memset(&S[s], 0, sizeof S[s]);
    ss_hmac_load_key(&S[s].key, buf, 32);
    S[s].chain.dev_id = dev;
    det_default_config(&c);
    det_init(&S[s].det, &c);
}

/* continue an existing chain: last tag in buf[0..31] */
EXPORT(w_resume) void w_resume(int s, uint32_t next)
{
    S[s].chain.next_counter = next;
    memcpy(S[s].chain.last_tag, buf, 32);
}

/* signs v[]; record in buf[0..52], tag in buf[53..84] */
EXPORT(w_append) uint32_t w_append(int s, uint32_t t, int ev)
{
    return seal_append(&S[s].chain, &S[s].key, t, (uint8_t)ev, v, buf, buf + REC_LEN);
}

EXPORT(w_code)  uint32_t w_code(int s)       { return seal_check_code(&S[s].key, &S[s].chain); }
EXPORT(w_chal)  void w_chal(int s)           { uint8_t c[16]; memcpy(c, buf, 16); seal_challenge_response(&S[s].key, &S[s].chain, c, buf); }
EXPORT(w_token) void w_token(int s, int cmd) { seal_command_token(&S[s].key, &S[s].chain, (uint8_t)cmd, buf); }
EXPORT(w_ckpt)  void w_ckpt(int s)           { seal_checkpoint_digest(&S[s].chain, buf); }
EXPORT(w_loc)   void w_loc(int32_t lat, int32_t lon) { seal_pack_location(lat, lon, v); }
EXPORT(w_who)   void w_who(int n)            { seal_person_hash(buf, (size_t)n, v); }

/* message in buf[0..n-1], result in buf[0..31] */
EXPORT(w_sha256) void w_sha256(int n)        { uint8_t d[32]; ss_sha256(buf, (size_t)n, d); memcpy(buf, d, 32); }
EXPORT(w_hmac)   void w_hmac(int s, int n)   { uint8_t d[32]; ss_hmac_mid(&S[s].key, buf, (size_t)n, d); memcpy(buf, d, 32); }
EXPORT(w_compressions) uint32_t w_compressions(void) { return ss_compressions; }

/* opening codes: the secret for the phone in buf[0..19], the code of a 30-second step */
EXPORT(w_secret) void w_secret(int s)        { otp_secret(&S[s].key, S[s].chain.dev_id, buf); }
EXPORT(w_otp)   uint32_t w_otp(int s, uint32_t step) { uint8_t k[OTP_SECRET_LEN]; otp_secret(&S[s].key, S[s].chain.dev_id, k); return otp_code(k, step); }
EXPORT(w_otp_try) int w_otp_try(int s, uint32_t step, uint32_t up, uint32_t code)
{
    uint8_t k[OTP_SECRET_LEN];
    otp_secret(&S[s].key, S[s].chain.dev_id, k);
    return otp_check(&S[s].otp, k, step, up, code);
}
EXPORT(w_otp_reset) void w_otp_reset(int s)  { S[s].otp.newest_step = S[s].otp.wrong = S[s].otp.until = 0; }
EXPORT(w_otp_wrong) uint32_t w_otp_wrong(int s) { return S[s].otp.wrong; }
EXPORT(w_otp_until) uint32_t w_otp_until(int s) { return S[s].otp.until; }

/* health tests of random bytes in buf[0..n-1]: returns the RNG_* flags */
EXPORT(w_rng_start) void w_rng_start(void)   { rng_start(&rng); }
EXPORT(w_rng_feed) int w_rng_feed(int n)     { return rng_feed(&rng, buf, (size_t)n); }
EXPORT(w_rng_ones) uint32_t w_rng_ones(void) { return rng.ones; }

/* detection: returns the event code or -1; the record values are in v[] */
EXPORT(w_arm)   void w_arm(int s, int on)    { det_arm(&S[s].det, on); }
EXPORT(w_ref)   void w_ref(int s, float x, float y, float z) { det_set_reference(&S[s].det, x, y, z); }
EXPORT(w_accel) int w_accel(int s, uint32_t ms, float x, float y, float z) { return det_accel(&S[s].det, ms, x, y, z, v); }
EXPORT(w_temp)  int w_temp(int s, uint32_t ms, float c, float pa)          { return det_temperature(&S[s].det, ms, c, pa, v); }
EXPORT(w_light) int w_light(int s, uint32_t ms, float lux, int ok)         { return det_light(&S[s].det, ms, lux, ok, v); }
EXPORT(w_lid)   int w_lid(int s, uint32_t ms, int open, int ok)            { return det_lid(&S[s].det, ms, open, ok, v); }
EXPORT(w_snap)  void w_snap(int s)           { det_snapshot(&S[s].det, S[s].det.g * DET_ONE_G, v); }
EXPORT(w_g)     float w_g(int s)             { return S[s].det.g; }
EXPORT(w_tilt)  float w_tilt(int s)          { return S[s].det.tilt_deg; }
EXPORT(w_drop_cm) float w_drop_cm(uint32_t ms) { return det_drop_height_cm(ms); }

/* thresholds, so the website can show and change them */
EXPORT(w_set)   void w_set(int s, int what, float x)
{
    det_config *c = &S[s].det.cfg;
    switch (what) {
        case 0: c->shock_g = x; break;          case 1: c->freefall_g = x; break;
        case 2: c->freefall_min_ms = (uint32_t)x; break;
        case 3: c->tilt_limit_deg = x; break;   case 4: c->tilt_hold_ms = (uint32_t)x; break;
        case 5: c->temp_min_c = x; break;       case 6: c->temp_max_c = x; break;
        case 7: c->temp_hold_ms = (uint32_t)x; break;
        case 8: c->light_lux = x; break;
    }
}
