/*
 * test_crypto.c - checks the firmware's portable crypto on a PC
 *   - SHA-256 against FIPS 180-4 examples
 *   - HMAC-SHA256 against RFC 4231 test cases 1, 2, 6
 *   - midstate HMAC costs exactly 2 compressions for a 53-byte record
 *   - writes a short signed chain to stdout so the Python verifier can
 *     check that firmware and verifier agree byte for byte
 *
 * Build: see tests/run_tests.sh
 */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "../firmware/sealsense/sealcrypto.h"
#include "../firmware/sealsense/seallog.h"

static int fails = 0;

static void hex(const uint8_t *p, size_t n, char *out)
{
    static const char *d = "0123456789abcdef";
    size_t i;
    for (i = 0; i < n; i++) { out[2*i] = d[p[i] >> 4]; out[2*i+1] = d[p[i] & 15]; }
    out[2*n] = 0;
}

static void check(const char *name, const uint8_t *got, const char *want)
{
    char h[65];
    hex(got, 32, h);
    if (strcmp(h, want)) { printf("FAIL %s\n  got  %s\n  want %s\n", name, h, want); fails++; }
    else printf("ok   %s\n", name);
}

int main(int argc, char **argv)
{
    uint8_t out[32], key[131];
    static uint8_t million[1000000];

    if (argc > 1 && !strcmp(argv[1], "chain")) {
        /* Emit a reference chain: key = 00..1f, dev 0x5EA15E05 */
        ss_hmac_key k;
        seal_chain ch;
        uint8_t rec[REC_LEN], tag[TAG_LEN], kb[32], dig[32];
        char hr[2*REC_LEN+1], ht[65];
        int i;
        for (i = 0; i < 32; i++) kb[i] = (uint8_t)i;
        ss_hmac_load_key(&k, kb, 32);
        memset(&ch, 0, sizeof ch);
        ch.dev_id = 0x5EA15E05;
        for (i = 0; i < 6; i++) {
            int16_t v[4] = { (int16_t)(981 + i), (int16_t)(-12 * i), 450, (int16_t)i };
            seal_append(&ch, &k, 1767225600u + 300u * i, (uint8_t)(i == 0 ? EV_ARMED : EV_HEARTBEAT), v, rec, tag);
            hex(rec, REC_LEN, hr); hex(tag, TAG_LEN, ht);
            printf("REC %s %s\n", hr, ht);
        }
        printf("CODE %06u\n", seal_check_code(&k, &ch));
        {
            uint8_t chal[16], resp[32];
            for (i = 0; i < 16; i++) chal[i] = (uint8_t)(0xA0 + i);
            seal_challenge_response(&k, &ch, chal, resp);
            hex(resp, 32, ht); printf("BLE %s\n", ht);
            seal_command_token(&k, &ch, 'D', resp);
            hex(resp, 32, ht); printf("DISARM %s\n", ht);
        }
        seal_checkpoint_digest(&ch, dig);
        hex(dig, 32, ht); printf("CKPT %s\n", ht);
        return 0;
    }

    ss_sha256((const uint8_t *)"abc", 3, out);
    check("SHA-256 \"abc\"", out, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    ss_sha256((const uint8_t *)"", 0, out);
    check("SHA-256 \"\"", out, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    ss_sha256((const uint8_t *)"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", 56, out);
    check("SHA-256 448-bit", out, "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    memset(million, 'a', sizeof million);
    ss_sha256(million, sizeof million, out);
    check("SHA-256 1M x 'a'", out, "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");

    memset(key, 0x0b, 20);
    ss_hmac_sha256(key, 20, (const uint8_t *)"Hi There", 8, out);
    check("HMAC RFC4231 TC1", out, "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    ss_hmac_sha256((const uint8_t *)"Jefe", 4, (const uint8_t *)"what do ya want for nothing?", 28, out);
    check("HMAC RFC4231 TC2", out, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    memset(key, 0xaa, 131);
    ss_hmac_sha256(key, 131, (const uint8_t *)"Test Using Larger Than Block-Size Key - Hash Key First", 54, out);
    check("HMAC RFC4231 TC6", out, "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");

    {   /* cost: two compressions per 53-byte record once midstates exist */
        ss_hmac_key k;
        uint8_t rec[REC_LEN] = {0}, kb[32] = {1};
        uint32_t before;
        ss_hmac_load_key(&k, kb, 32);
        before = ss_compressions;
        ss_hmac_mid(&k, rec, REC_LEN, out);
        if (ss_compressions - before != 2) {
            printf("FAIL midstate cost = %u compressions\n", ss_compressions - before); fails++;
        } else printf("ok   53-byte record signed with 2 compressions\n");
    }

    {   /* truncation: RFC 4226 example digest (SHA-1 sized, padded) */
        uint8_t mac[32] = {0};
        /* last byte low nibble = 0x0a -> offset 10 */
        mac[31] = 0x0a;
        mac[10] = 0x50; mac[11] = 0xef; mac[12] = 0x7f; mac[13] = 0x19;
        if (truncate_code6(mac) != 872921u) { printf("FAIL truncate (%u)\n", truncate_code6(mac)); fails++; }
        else printf("ok   RFC 4226 truncation -> 872921\n");
    }

    printf(fails ? "\n%d FAILED\n" : "\nall crypto tests passed\n", fails);
    return fails != 0;
}
