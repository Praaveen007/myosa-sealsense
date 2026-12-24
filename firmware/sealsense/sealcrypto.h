/*
 * sealcrypto.h - portable SHA-256 and HMAC-SHA256 (with precomputed midstates)
 *
 * Plain C, no platform dependencies: the same file builds in the Arduino
 * sketch (ESP32) and on a PC for the test vectors in tests/.
 *
 * Standards: SHA-256 (FIPS 180-4), HMAC (RFC 2104), HOTP truncation (RFC 4226).
 */
#ifndef SEALCRYPTO_H
#define SEALCRYPTO_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SHA256_BLOCK   64
#define SHA256_DIGEST  32

typedef struct {
    uint32_t h[8];        /* chaining state                     */
    uint64_t total;       /* bytes hashed so far                */
    uint8_t  buf[64];     /* partial block                      */
    size_t   buflen;
} ss_sha256_ctx;

/* Plain SHA-256 */
void ss_sha256_init(ss_sha256_ctx *c);
void ss_sha256_update(ss_sha256_ctx *c, const uint8_t *data, size_t len);
void ss_sha256_final(ss_sha256_ctx *c, uint8_t out[SHA256_DIGEST]);
void ss_sha256(const uint8_t *data, size_t len, uint8_t out[SHA256_DIGEST]);

/* Number of 64-byte compressions performed since boot (for the cost study) */
extern volatile uint32_t ss_compressions;

/*
 * HMAC with midstates.
 * (K xor ipad) and (K xor opad) are each exactly one block, so they are
 * compressed once at key load. After that the raw key is not needed and every
 * HMAC of a message <= 55 bytes costs exactly two compressions.
 */
typedef struct {
    ss_sha256_ctx inner;     /* state after compressing K xor ipad */
    ss_sha256_ctx outer;     /* state after compressing K xor opad */
} ss_hmac_key;

void ss_hmac_load_key(ss_hmac_key *k, const uint8_t *key, size_t keylen);
void ss_hmac_mid(const ss_hmac_key *k, const uint8_t *msg, size_t len,
                     uint8_t out[SHA256_DIGEST]);
void ss_hmac_sha256(const uint8_t *key, size_t keylen, const uint8_t *msg, size_t len,
                 uint8_t out[SHA256_DIGEST]);

/* RFC 4226 dynamic truncation of a 32-byte MAC to a 6-digit code */
uint32_t truncate_code6(const uint8_t mac[SHA256_DIGEST]);

/* Wipe memory in a way the compiler will not remove */
void secure_zero(void *p, size_t n);

#ifdef __cplusplus
}
#endif
#endif
