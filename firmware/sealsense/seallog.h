/*
 * seallog.h - SealSense record format, hash chain and verification codes
 *
 * Plain C, shared by the ESP32 firmware and the PC tests.
 *
 * Record (53 bytes, big-endian):
 *   [0..3]   device ID
 *   [4..7]   counter (0 = ARMED, +1 per record, never reused)
 *   [8..11]  time (Unix seconds, or seconds since boot if not yet synced)
 *   [12]     event code
 *   [13..20] four int16 sensor values (meaning depends on the event)
 *   [21..52] tag of the previous record (32 zero bytes before the first)
 *
 * tag_i = HMAC-SHA256(K, record_i)
 * 53 bytes + 0x80 + 8-byte length = 62 <= 64, so the inner hash is one block:
 * two SHA-256 compressions per record with midstates.
 */
#ifndef SEALLOG_H
#define SEALLOG_H

#include <stdint.h>
#include "sealcrypto.h"

#ifdef __cplusplus
extern "C" {
#endif

#define REC_LEN   53
#define TAG_LEN   32

/* Event codes (also decoded by verifier/sealsense_core.py) */
enum {
    EV_ARMED        = 0x00,  /* v: ref gravity x,y,z (cm/s^2), temp*100     */
    EV_HEARTBEAT    = 0x01,  /* v: |a| (cm/s^2), tilt*10, temp*100, lux      */
    EV_SHOCK        = 0x02,  /* v: peak |a| (cm/s^2), tilt*10, temp*100, lux */
    EV_DROP         = 0x03,  /* v: free-fall ms, est. height cm, peak |a|, 0 */
    EV_TILT         = 0x04,  /* v: |a|, tilt*10, temp*100, lux               */
    EV_TEMP_HIGH    = 0x05,  /* v: temp*100, limit*100, pressure hPa*10, 0   */
    EV_TEMP_LOW     = 0x06,
    EV_TEMP_OK      = 0x07,  /* back inside the allowed band                 */
    EV_LIGHT        = 0x08,  /* v: lux, threshold, |a|, 0  (lid opened)      */
    EV_LID_SWITCH   = 0x09,  /* v: 1 = opened, 0 = closed                    */
    EV_AUTH_OPEN    = 0x0A,  /* opening approved. v: how (1 gesture, 2 token
                                of the verifier, 3 opening code), window s   */
    EV_BOOT         = 0x0B,  /* power restored while armed (reset reason)    */
    EV_HANDOVER     = 0x0C,  /* v: 8-byte person hash (0 = none given);
                                ECDSA checkpoint signed at this record       */
    EV_DISARMED     = 0x0D,  /* authenticated disarm at destination          */
    EV_TIME_SYNC    = 0x0E,  /* v: old time hi/lo, 0, 0                      */
    EV_LOCATION     = 0x0F,  /* v: latitude*1e7 hi/lo, longitude*1e7 hi/lo,
                                as reported by the courier's phone           */
    EV_WRONG_CODE   = 0x10   /* v: wrong opening codes in a row, pause in
                                minutes, 0, 0                                */
};

typedef struct {
    uint32_t dev_id;
    uint32_t next_counter;
    uint8_t  last_tag[TAG_LEN];   /* tag of the newest record (zeros if none) */
} seal_chain;

void put_be32(uint8_t *p, uint32_t v);
uint32_t get_be32(const uint8_t *p);

/* Build record i, sign it, and advance the chain. Returns the counter used. */
uint32_t seal_append(seal_chain *ch, const ss_hmac_key *k, uint32_t t,
                     uint8_t event, const int16_t v[4],
                     uint8_t rec[REC_LEN], uint8_t tag[TAG_LEN]);

/* Offline check code shown on the OLED: 6 digits of HMAC(K,"SSC1"|id|ctr|tag) */
uint32_t seal_check_code(const ss_hmac_key *k, const seal_chain *ch);

/* BLE challenge response: HMAC(K, "SSB1"|id|ctr|tag|challenge16) */
void seal_challenge_response(const ss_hmac_key *k, const seal_chain *ch,
                             const uint8_t challenge[16], uint8_t out[TAG_LEN]);

/* Authenticated command token, e.g. disarm: HMAC(K, "SSD1"|id|ctr|cmd) */
void seal_command_token(const ss_hmac_key *k, const seal_chain *ch,
                        uint8_t cmd, uint8_t out[TAG_LEN]);

/* Message digest for the ECDSA checkpoint: SHA-256("SSE1"|id|ctr|tag) */
void seal_checkpoint_digest(const seal_chain *ch, uint8_t out[32]);

/* A LOCATION record holds latitude and longitude as two signed 32-bit numbers
 * (degrees * 1e7, about 1 cm steps), split over the four 16-bit values. */
void seal_pack_location(int32_t lat_e7, int32_t lon_e7, int16_t v[4]);

/* Who took the box: first 8 bytes of SHA-256("SSP1" | name and ID text).
 * The record holds only this hash, so the name stays private in the log but
 * a claimed name can be checked against it later. */
void seal_person_hash(const uint8_t *text, size_t len, int16_t v[4]);

/* Constant-time compare */
int ct_equal(const uint8_t *a, const uint8_t *b, size_t n);

#ifdef __cplusplus
}
#endif
#endif
