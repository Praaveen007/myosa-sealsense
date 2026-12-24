/*
 * test_codes.c - opening codes and random-number health tests, on a PC
 *   - SHA-1 (FIPS 180-4), HMAC-SHA-1 (RFC 2202) and TOTP (RFC 6238, appendix B)
 *   - the guard: a code works once, only near its time, and guessing is slowed
 *   - the health tests pass good bytes and catch five kinds of broken generator
 * Build: see tests/run_tests.sh
 */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "../firmware/sealsense/sealotp.h"
#include "../firmware/sealsense/sealrng.h"

static int fails = 0;
static void ok(const char *name, int good) { printf("%s %s\n", good ? "ok  " : "FAIL", name); fails += !good; }
static int same(const uint8_t *p, size_t n, const char *hex)
{
    char h[65]; size_t i;
    for (i = 0; i < n; i++) sprintf(h + 2 * i, "%02x", p[i]);
    return !strcmp(h, hex);
}

int main(void)
{
    uint8_t d[20], key[80], secret[20];
    size_t i;
    otp_sha1((const uint8_t *)"abc", 3, d);
    ok("SHA-1 \"abc\"", same(d, 20, "a9993e364706816aba3e25717850c26c9cd0d89d"));
    otp_sha1((const uint8_t *)"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", 56, d);
    ok("SHA-1 448-bit", same(d, 20, "84983e441c3bd26ebaae4aa1f95129e5e54670f1"));
    memset(key, 0x0b, 20);
    otp_hmac_sha1(key, 20, (const uint8_t *)"Hi There", 8, d);
    ok("HMAC-SHA-1 RFC 2202 case 1", same(d, 20, "b617318655057264e28bc0b6fb378c8ef146be00"));
    otp_hmac_sha1((const uint8_t *)"Jefe", 4, (const uint8_t *)"what do ya want for nothing?", 28, d);
    ok("HMAC-SHA-1 RFC 2202 case 2", same(d, 20, "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79"));
    memset(key, 0xaa, 80);
    otp_hmac_sha1(key, 80, (const uint8_t *)"Test Using Larger Than Block-Size Key - Hash Key First", 54, d);
    ok("HMAC-SHA-1 RFC 2202 case 6", same(d, 20, "aa4ae5e15272d00e95705637ce8a3b55ed402112"));
    {
        /* RFC 6238 gives 8 digits; ours are the last 6 */
        static const struct { uint64_t t; uint32_t code; } v[] = { {59, 287082}, {1111111109, 81804}, {1111111111, 50471},
            {1234567890, 5924}, {2000000000, 279037}, {20000000000ULL, 353130} };
        int good = 1;
        memcpy(secret, "12345678901234567890", 20);
        for (i = 0; i < 6; i++) good &= otp_code(secret, v[i].t / 30) == v[i].code;
        ok("TOTP RFC 6238, all six SHA-1 examples", good);
    }
    {
        otp_guard g; uint32_t s = 1800000000u / 30, up = 1000, bad, tries = 0;
        memset(&g, 0, sizeof g);
        ok("the current code is accepted", otp_check(&g, secret, s, up, otp_code(secret, s)) == OTP_YES);
        ok("the same code is refused the second time", otp_check(&g, secret, s, up, otp_code(secret, s)) == OTP_NO);
        ok("an older code is refused after a newer one", otp_check(&g, secret, s, up, otp_code(secret, s - 1)) == OTP_NO);
        memset(&g, 0, sizeof g);
        ok("a clock 30 s slow or fast still works", otp_check(&g, secret, s, up, otp_code(secret, s + 1)) == OTP_YES);
        memset(&g, 0, sizeof g);
        ok("a code from 90 s ago is refused", otp_check(&g, secret, s, up, otp_code(secret, s - 3)) == OTP_NO);
        memset(&g, 0, sizeof g); otp_tick(&g, s);
        ok("turning the clock back does not revive an old code", otp_check(&g, secret, s - 20, up, otp_code(secret, s - 20)) == OTP_NO);
        memset(&g, 0, sizeof g);
        for (bad = 0; bad == otp_code(secret, s - 1) || bad == otp_code(secret, s) || bad == otp_code(secret, s + 1); bad++) {}
        ok("two wrong codes", otp_check(&g, secret, s, up, bad) == OTP_NO && otp_check(&g, secret, s, up, bad) == OTP_NO);
        ok("the third wrong code starts a pause", otp_check(&g, secret, s, up, bad) == OTP_PAUSED);
        ok("even the right code must wait then", otp_check(&g, secret, s + 1, up + 59, otp_code(secret, s + 1)) == OTP_WAIT);
        ok("setting the clock forward does not end the pause", otp_check(&g, secret, s + 9, up + 1, otp_code(secret, s + 9)) == OTP_WAIT);
        otp_resume(&g, 5);
        ok("a restart begins the pause again", otp_check(&g, secret, s + 2, 64, otp_code(secret, s + 2)) == OTP_WAIT);
        ok("and the code works again after 60 s", otp_check(&g, secret, s + 2, 65, otp_code(secret, s + 2)) == OTP_YES);
        /* how many guesses fit into 30 days? */
        memset(&g, 0, sizeof g);
        for (up = 0; up < 30u * 86400u; ) {
            uint32_t k = s + up / 30; int r;
            bad = 7;
            while (bad == otp_code(secret, k - 1) || bad == otp_code(secret, k) || bad == otp_code(secret, k + 1)) bad++;
            r = otp_check(&g, secret, k, up, bad);
            if (r == OTP_WAIT) { up = g.until; continue; }
            tries++;
        }
        printf("     guesses possible in 30 days: %u, chance of a hit %.4f %%\n", tries, 100.0 * tries * 3 / 1e6);
        ok("under 200 guesses in 30 days", tries < 200);
    }
    {
        ss_hmac_key a; uint8_t k[32], s1[20], s2[20];
        for (i = 0; i < 32; i++) k[i] = (uint8_t)i;
        ss_hmac_load_key(&a, k, 32);
        otp_secret(&a, 0x5EA15E05, s1); otp_secret(&a, 0x5EA15E06, s2);
        ok("each seal gets its own secret", memcmp(s1, s2, 20) != 0);
        printf("SECRET "); for (i = 0; i < 20; i++) printf("%02x", s1[i]);
        printf("\nOTP %06u\n", otp_code(s1, 1800000000u / 30));
    }
    {
        seal_rng r; static uint8_t b[1 << 20]; size_t n = sizeof b; FILE *f = fopen("/dev/urandom", "rb");
        int alarms = 0, round;
        for (round = 0; round < 64; round++) {
            if (!f || fread(b, 1, n, f) != n) { ok("read /dev/urandom", 0); return 1; }
            rng_start(&r);
            alarms += rng_feed(&r, b, n) != 0;
        }
        fclose(f);
        ok("64 MB of good random bytes: no false alarm", alarms == 0);
        rng_start(&r); memset(b, 0x5a, 64);
        ok("stuck output is caught", rng_feed(&r, b, 64) & RNG_REPEATS);
        rng_start(&r); for (i = 0; i < 4096; i++) b[i] = (uint8_t)((i & 1) ? 0x00 : 0xff);
        ok("alternating output is caught", rng_feed(&r, b, 4096) & RNG_TOO_OFTEN);
        rng_start(&r); srand(1); for (i = 0; i < 4096; i++) b[i] = (uint8_t)(rand() >> 8) | 0x10;
        ok("one stuck bit is caught", rng_feed(&r, b, 4096) & RNG_LEANING);
        rng_start(&r); for (i = 0; i < 4096; i++) b[i] = (uint8_t)((rand() >> 8) % 16);
        ok("only 16 different values is caught", rng_feed(&r, b, 4096) != 0);
        rng_start(&r); for (i = 0; i < 8192; i++) { int k2, x = 0; for (k2 = 0; k2 < 8; k2++) x |= ((rand() >> 7) % 100 < 62) << k2; b[i] = (uint8_t)x; }
        ok("bits that are 1 in 62 % of cases are caught", rng_feed(&r, b, 8192) & RNG_LEANING);
    }
    printf(fails ? "%d FAILED\n" : "all code and random-number tests passed\n", fails);
    return fails != 0;
}
