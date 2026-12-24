/*
 * seallog.c - SealSense record format and hash chain
 */
#include "seallog.h"
#include <string.h>

void put_be32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);  p[3] = (uint8_t)v;
}

uint32_t get_be32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3];
}

uint32_t seal_append(seal_chain *ch, const ss_hmac_key *k, uint32_t t,
                     uint8_t event, const int16_t v[4],
                     uint8_t rec[REC_LEN], uint8_t tag[TAG_LEN])
{
    uint32_t ctr = ch->next_counter;
    int i;
    put_be32(rec + 0, ch->dev_id);
    put_be32(rec + 4, ctr);
    put_be32(rec + 8, t);
    rec[12] = event;
    for (i = 0; i < 4; i++) {
        rec[13 + 2*i] = (uint8_t)((uint16_t)v[i] >> 8);
        rec[14 + 2*i] = (uint8_t)((uint16_t)v[i]);
    }
    memcpy(rec + 21, ch->last_tag, TAG_LEN);

    ss_hmac_mid(k, rec, REC_LEN, tag);

    memcpy(ch->last_tag, tag, TAG_LEN);
    ch->next_counter = ctr + 1;
    return ctr;
}

/* "label | id | last counter | last tag" header used by the derived values */
static size_t chain_header(const seal_chain *ch, const char label[4], uint8_t *m)
{
    memcpy(m, label, 4);
    put_be32(m + 4, ch->dev_id);
    put_be32(m + 8, ch->next_counter ? ch->next_counter - 1 : 0);
    memcpy(m + 12, ch->last_tag, TAG_LEN);
    return 12 + TAG_LEN;
}

uint32_t seal_check_code(const ss_hmac_key *k, const seal_chain *ch)
{
    uint8_t m[64], mac[TAG_LEN];
    size_t n = chain_header(ch, "SSC1", m);
    ss_hmac_mid(k, m, n, mac);
    return truncate_code6(mac);
}

void seal_challenge_response(const ss_hmac_key *k, const seal_chain *ch,
                             const uint8_t challenge[16], uint8_t out[TAG_LEN])
{
    uint8_t m[64];
    size_t n = chain_header(ch, "SSB1", m);
    memcpy(m + n, challenge, 16);
    ss_hmac_mid(k, m, n + 16, out);
}

void seal_command_token(const ss_hmac_key *k, const seal_chain *ch,
                        uint8_t cmd, uint8_t out[TAG_LEN])
{
    uint8_t m[64];
    size_t n = chain_header(ch, "SSD1", m);
    m[n] = cmd;
    ss_hmac_mid(k, m, n + 1, out);
}

void seal_checkpoint_digest(const seal_chain *ch, uint8_t out[32])
{
    uint8_t m[64];
    size_t n = chain_header(ch, "SSE1", m);
    ss_sha256(m, n, out);
}

void seal_pack_location(int32_t lat_e7, int32_t lon_e7, int16_t v[4])
{
    uint32_t a = (uint32_t)lat_e7, b = (uint32_t)lon_e7;
    v[0] = (int16_t)(uint16_t)(a >> 16); v[1] = (int16_t)(uint16_t)a;
    v[2] = (int16_t)(uint16_t)(b >> 16); v[3] = (int16_t)(uint16_t)b;
}

void seal_person_hash(const uint8_t *text, size_t len, int16_t v[4])
{
    ss_sha256_ctx c;
    uint8_t d[32];
    int i;
    ss_sha256_init(&c);
    ss_sha256_update(&c, (const uint8_t *)"SSP1", 4);
    ss_sha256_update(&c, text, len);
    ss_sha256_final(&c, d);
    for (i = 0; i < 4; i++) v[i] = (int16_t)(uint16_t)((d[2*i] << 8) | d[2*i + 1]);
}

int ct_equal(const uint8_t *a, const uint8_t *b, size_t n)
{
    uint8_t d = 0;
    size_t i;
    for (i = 0; i < n; i++) d |= a[i] ^ b[i];
    return d == 0;
}
