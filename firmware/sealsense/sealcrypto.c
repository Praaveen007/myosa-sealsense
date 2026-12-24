/*
 * sealcrypto.c - portable SHA-256 / HMAC-SHA256 (FIPS 180-4, RFC 2104)
 */
#include "sealcrypto.h"
#include <string.h>

volatile uint32_t ss_compressions = 0;

static const uint32_t K256[64] = {
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
};

#define ROTR(x,n) (((x) >> (n)) | ((x) << (32 - (n))))
#define CH(x,y,z)  (((x) & (y)) ^ (~(x) & (z)))
#define MAJ(x,y,z) (((x) & (y)) ^ ((x) & (z)) ^ ((y) & (z)))
#define BSIG0(x) (ROTR(x,2)  ^ ROTR(x,13) ^ ROTR(x,22))
#define BSIG1(x) (ROTR(x,6)  ^ ROTR(x,11) ^ ROTR(x,25))
#define SSIG0(x) (ROTR(x,7)  ^ ROTR(x,18) ^ ((x) >> 3))
#define SSIG1(x) (ROTR(x,17) ^ ROTR(x,19) ^ ((x) >> 10))

/* One 64-byte compression. A 16-word circular window holds the schedule,
 * the same structure as our FPGA SHA-1 core. */
static void compress(uint32_t h[8], const uint8_t blk[64])
{
    uint32_t w[16], a, b, c, d, e, f, g, hh, t1, t2;
    int i;
    for (i = 0; i < 16; i++)
        w[i] = ((uint32_t)blk[4*i] << 24) | ((uint32_t)blk[4*i+1] << 16) |
               ((uint32_t)blk[4*i+2] << 8) | blk[4*i+3];
    a = h[0]; b = h[1]; c = h[2]; d = h[3]; e = h[4]; f = h[5]; g = h[6]; hh = h[7];
    for (i = 0; i < 64; i++) {
        uint32_t wi;
        if (i < 16) wi = w[i];
        else {
            wi = SSIG1(w[(i-2) & 15]) + w[(i-7) & 15] + SSIG0(w[(i-15) & 15]) + w[i & 15];
            w[i & 15] = wi;
        }
        t1 = hh + BSIG1(e) + CH(e,f,g) + K256[i] + wi;
        t2 = BSIG0(a) + MAJ(a,b,c);
        hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    ss_compressions++;
}

void ss_sha256_init(ss_sha256_ctx *c)
{
    static const uint32_t iv[8] = {
        0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
    };
    memcpy(c->h, iv, sizeof iv);
    c->total = 0;
    c->buflen = 0;
}

void ss_sha256_update(ss_sha256_ctx *c, const uint8_t *data, size_t len)
{
    c->total += len;
    if (c->buflen) {
        size_t take = 64 - c->buflen;
        if (take > len) take = len;
        memcpy(c->buf + c->buflen, data, take);
        c->buflen += take; data += take; len -= take;
        if (c->buflen == 64) { compress(c->h, c->buf); c->buflen = 0; }
    }
    while (len >= 64) { compress(c->h, data); data += 64; len -= 64; }
    if (len) { memcpy(c->buf, data, len); c->buflen = len; }
}

void ss_sha256_final(ss_sha256_ctx *c, uint8_t out[SHA256_DIGEST])
{
    uint64_t bits = c->total * 8;
    int i;
    c->buf[c->buflen++] = 0x80;
    if (c->buflen > 56) {
        memset(c->buf + c->buflen, 0, 64 - c->buflen);
        compress(c->h, c->buf);
        c->buflen = 0;
    }
    memset(c->buf + c->buflen, 0, 56 - c->buflen);
    for (i = 0; i < 8; i++) c->buf[56 + i] = (uint8_t)(bits >> (56 - 8*i));
    compress(c->h, c->buf);
    for (i = 0; i < 8; i++) {
        out[4*i]   = (uint8_t)(c->h[i] >> 24);
        out[4*i+1] = (uint8_t)(c->h[i] >> 16);
        out[4*i+2] = (uint8_t)(c->h[i] >> 8);
        out[4*i+3] = (uint8_t)(c->h[i]);
    }
}

void ss_sha256(const uint8_t *data, size_t len, uint8_t out[SHA256_DIGEST])
{
    ss_sha256_ctx c;
    ss_sha256_init(&c);
    ss_sha256_update(&c, data, len);
    ss_sha256_final(&c, out);
    secure_zero(&c, sizeof c);
}

void ss_hmac_load_key(ss_hmac_key *k, const uint8_t *key, size_t keylen)
{
    uint8_t kb[64], pad[64];
    int i;
    memset(kb, 0, sizeof kb);
    if (keylen > 64) ss_sha256(key, keylen, kb);   /* RFC 2104: long keys are hashed */
    else memcpy(kb, key, keylen);

    for (i = 0; i < 64; i++) pad[i] = kb[i] ^ 0x36;
    ss_sha256_init(&k->inner);
    ss_sha256_update(&k->inner, pad, 64);          /* exactly one compression */

    for (i = 0; i < 64; i++) pad[i] = kb[i] ^ 0x5c;
    ss_sha256_init(&k->outer);
    ss_sha256_update(&k->outer, pad, 64);          /* exactly one compression */

    secure_zero(kb, sizeof kb);
    secure_zero(pad, sizeof pad);
}

void ss_hmac_mid(const ss_hmac_key *k, const uint8_t *msg, size_t len,
                     uint8_t out[SHA256_DIGEST])
{
    ss_sha256_ctx c;
    uint8_t inner[SHA256_DIGEST];
    c = k->inner;                               /* resume from inner midstate */
    ss_sha256_update(&c, msg, len);
    ss_sha256_final(&c, inner);
    c = k->outer;                               /* resume from outer midstate */
    ss_sha256_update(&c, inner, sizeof inner);
    ss_sha256_final(&c, out);
    secure_zero(&c, sizeof c);
    secure_zero(inner, sizeof inner);
}

void ss_hmac_sha256(const uint8_t *key, size_t keylen, const uint8_t *msg, size_t len,
                 uint8_t out[SHA256_DIGEST])
{
    ss_hmac_key k;
    ss_hmac_load_key(&k, key, keylen);
    ss_hmac_mid(&k, msg, len, out);
    secure_zero(&k, sizeof k);
}

uint32_t truncate_code6(const uint8_t mac[SHA256_DIGEST])
{
    int off = mac[SHA256_DIGEST - 1] & 0x0f;
    uint32_t bin = ((uint32_t)(mac[off] & 0x7f) << 24) | ((uint32_t)mac[off+1] << 16) |
                   ((uint32_t)mac[off+2] << 8) | mac[off+3];
    return bin % 1000000u;
}

void secure_zero(void *p, size_t n)
{
    volatile uint8_t *v = (volatile uint8_t *)p;
    while (n--) *v++ = 0;
}
