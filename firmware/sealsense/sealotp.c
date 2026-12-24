/*
 * sealotp.c - SHA-1, HMAC-SHA-1 (RFC 2202) and TOTP codes (RFC 6238)
 */
#include "sealotp.h"
#include "seallog.h"
#include <string.h>

#define ROL(x, n) (((x) << (n)) | ((x) >> (32 - (n))))

static void sha1_block(uint32_t h[5], const uint8_t *b)
{
    uint32_t w[16], a = h[0], c = h[1], d = h[2], e = h[3], f = h[4], t, k, x;
    int i;
    for (i = 0; i < 16; i++) w[i] = get_be32(b + 4 * i);
    for (i = 0; i < 80; i++) {
        if (i >= 16) {
            x = w[(i - 3) & 15] ^ w[(i - 8) & 15] ^ w[(i - 14) & 15] ^ w[i & 15];
            w[i & 15] = ROL(x, 1);
        }
        if (i < 20)      { t = (c & d) | (~c & e);          k = 0x5A827999; }
        else if (i < 40) { t = c ^ d ^ e;                   k = 0x6ED9EBA1; }
        else if (i < 60) { t = (c & d) | (c & e) | (d & e); k = 0x8F1BBCDC; }
        else             { t = c ^ d ^ e;                   k = 0xCA62C1D6; }
        t += ROL(a, 5) + f + k + w[i & 15];
        f = e; e = d; d = ROL(c, 30); c = a; a = t;
    }
    h[0] += a; h[1] += c; h[2] += d; h[3] += e; h[4] += f;
}

void otp_sha1(const uint8_t *p, size_t n, uint8_t out[20])
{
    uint32_t h[5] = { 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0 };
    uint8_t b[128];
    size_t left = n, len;
    int i;
    for (; left >= 64; left -= 64, p += 64) sha1_block(h, p);
    memset(b, 0, sizeof b);
    memcpy(b, p, left);
    b[left] = 0x80;
    len = left < 56 ? 64 : 128;
    put_be32(b + len - 8, (uint32_t)((uint64_t)n >> 29));
    put_be32(b + len - 4, (uint32_t)(n << 3));
    sha1_block(h, b);
    if (len == 128) sha1_block(h, b + 64);
    for (i = 0; i < 5; i++) put_be32(out + 4 * i, h[i]);
    secure_zero(b, sizeof b);
}

/* Messages up to 64 bytes: a TOTP message is 8 bytes. */
void otp_hmac_sha1(const uint8_t *key, size_t klen, const uint8_t *msg, size_t n, uint8_t out[20])
{
    uint8_t k[64], b[128];
    int i;
    memset(k, 0, sizeof k);
    if (klen > 64) otp_sha1(key, klen, k); else memcpy(k, key, klen);
    if (n > 64) n = 64;
    for (i = 0; i < 64; i++) b[i] = k[i] ^ 0x36;
    memcpy(b + 64, msg, n);
    otp_sha1(b, 64 + n, out);
    for (i = 0; i < 64; i++) b[i] = k[i] ^ 0x5c;
    memcpy(b + 64, out, 20);
    otp_sha1(b, 84, out);
    secure_zero(k, sizeof k); secure_zero(b, sizeof b);
}

void otp_secret(const ss_hmac_key *k, uint32_t dev_id, uint8_t secret[OTP_SECRET_LEN])
{
    uint8_t m[8], mac[32];
    memcpy(m, "SSO1", 4);
    put_be32(m + 4, dev_id);
    ss_hmac_mid(k, m, 8, mac);
    memcpy(secret, mac, OTP_SECRET_LEN);
    secure_zero(mac, sizeof mac);
}

uint32_t otp_code(const uint8_t secret[OTP_SECRET_LEN], uint64_t step)
{
    uint8_t m[8], h[20];
    int o;
    put_be32(m, (uint32_t)(step >> 32));
    put_be32(m + 4, (uint32_t)step);
    otp_hmac_sha1(secret, OTP_SECRET_LEN, m, 8, h);
    o = h[19] & 15;
    return (get_be32(h + o) & 0x7fffffff) % 1000000u;
}

uint32_t otp_pause(uint32_t wrong)
{
    uint32_t s = OTP_PAUSE_S, i;
    if (!wrong || wrong % OTP_TRIES) return 0;
    for (i = OTP_TRIES; i < wrong && s < OTP_PAUSE_MAX_S; i += OTP_TRIES) s *= 2;
    return s > OTP_PAUSE_MAX_S ? OTP_PAUSE_MAX_S : s;
}

void otp_tick(otp_guard *g, uint32_t step)
{
    if (step > g->newest_step) g->newest_step = step;
}

/* A restart must not cut a pause short, so it begins again. */
void otp_resume(otp_guard *g, uint32_t uptime)
{
    g->until = uptime + otp_pause(g->wrong);
}

int otp_check(otp_guard *g, const uint8_t secret[OTP_SECRET_LEN], uint32_t step, uint32_t uptime, uint32_t code)
{
    uint32_t hit = 0, i;
    if (uptime < g->until) return OTP_WAIT;
    otp_tick(g, step);
    for (i = 0; i < 3; i++) {                  /* always all three, so the time tells nothing */
        uint32_t s = step - 1 + i;
        if ((otp_code(secret, s) == code) & (s > g->used_step) & (s + 1 >= g->newest_step)) hit = s;
    }
    if (hit) { g->used_step = hit; g->wrong = 0; g->until = 0; return OTP_YES; }
    g->wrong++;
    if (otp_pause(g->wrong)) { g->until = uptime + otp_pause(g->wrong); return OTP_PAUSED; }
    return OTP_NO;
}
