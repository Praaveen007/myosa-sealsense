/*
 * sealotp.h - opening codes that match Google Authenticator
 *
 * Plain C, shared by the ESP32 firmware, the PC tests and the website.
 *
 * The phone and the seal hold the same 20-byte secret and know the time. Each
 * works out the same 6-digit code by itself, a new one every 30 seconds
 * (TOTP, RFC 6238). Nothing passes between them, so it works offline.
 * Authenticator apps expect HMAC-SHA-1 here, the hash we also built in
 * hardware for our OTP token. SHA-1 is broken for signatures, but not in HMAC.
 *
 * The secret is HMAC(K, "SSO1" | device ID): the phone never learns the seal's
 * own key K, and a stolen phone can't forge a record.
 */
#ifndef SEALOTP_H
#define SEALOTP_H

#include <stdint.h>
#include <stddef.h>
#include "sealcrypto.h"

#ifdef __cplusplus
extern "C" {
#endif

#define OTP_SECRET_LEN  20
#define OTP_STEP_S      30          /* a new code every 30 seconds           */
#define OTP_TRIES       3           /* wrong codes before a pause            */
#define OTP_PAUSE_S     60          /* first pause; each further one doubles */
#define OTP_PAUSE_MAX_S 86400

void otp_sha1(const uint8_t *p, size_t n, uint8_t out[20]);
void otp_hmac_sha1(const uint8_t *key, size_t klen, const uint8_t *msg, size_t n, uint8_t out[20]);

void     otp_secret(const ss_hmac_key *k, uint32_t dev_id, uint8_t secret[OTP_SECRET_LEN]);
uint32_t otp_code(const uint8_t secret[OTP_SECRET_LEN], uint64_t step);

/* Judges a typed code: right for this 30-second step, the one before or the
 * one after, never used before, and not older than the newest step seen (so
 * turning the clock back does not bring an old code to life).
 * "step" comes from the clock, "uptime" (s) does not: the pause after wrong
 * codes can't be skipped by changing the clock. */
enum { OTP_NO = 0, OTP_YES = 1, OTP_WAIT = 2, OTP_PAUSED = 3 };   /* PAUSED: this wrong code started a pause */
typedef struct {
    uint32_t used_step;             /* newest step whose code was accepted   */
    uint32_t newest_step;           /* newest step seen on the clock         */
    uint32_t wrong;                 /* wrong codes since the last right one  */
    uint32_t until;                 /* no new try before this uptime         */
} otp_guard;

void     otp_tick(otp_guard *g, uint32_t step);              /* call about once a second */
void     otp_resume(otp_guard *g, uint32_t uptime);          /* after a restart          */
int      otp_check(otp_guard *g, const uint8_t secret[OTP_SECRET_LEN], uint32_t step, uint32_t uptime, uint32_t code);
uint32_t otp_pause(uint32_t wrong); /* seconds to wait after this many wrong */

#ifdef __cplusplus
}
#endif
#endif
