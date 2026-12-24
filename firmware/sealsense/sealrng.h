/*
 * sealrng.h - health tests for the hardware random number generator
 *
 * Plain C, shared by the ESP32 firmware, the PC tests and (as WebAssembly)
 * the website. Raw bytes from the generator pass through these tests before
 * they become a key:
 *   repetition count      the same byte again and again   (SP 800-90B, 4.4.1)
 *   adaptive proportion   one byte value far too often    (SP 800-90B, 4.4.2)
 *   bit balance           one of the 8 bits stuck or leaning (our own check)
 *
 * The limits assume at least 6 bits of entropy in every byte and are set for
 * a false alarm in about one of 2^20 tests. The tests notice a generator that
 * has failed. They can't prove that a working one is random.
 */
#ifndef SEALRNG_H
#define SEALRNG_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define RNG_REPEAT_LIMIT  5         /* 1 + ceil(20 / 6)                      */
#define RNG_WINDOW        512
#define RNG_WINDOW_LIMIT  25        /* 1 + critical value of B(512, 2^-6)    */
#define RNG_BALANCE_N     1024      /* bytes per bit-balance check           */
#define RNG_BALANCE_LIMIT 96        /* 6 standard deviations from 512        */

enum { RNG_OK = 0, RNG_REPEATS = 1, RNG_TOO_OFTEN = 2, RNG_LEANING = 4 };

typedef struct {
    uint32_t total;                 /* bytes seen                            */
    uint32_t ones;                  /* bits that were 1                      */
    int      failed;                /* RNG_* flags, kept once set            */
    /* internal state */
    int      last;
    uint32_t run;
    uint8_t  first;
    uint32_t in_window, same;
    uint32_t bit[8], in_balance;
} seal_rng;

void rng_start(seal_rng *r);
int  rng_feed(seal_rng *r, const uint8_t *p, size_t n);   /* returns the flags */

#ifdef __cplusplus
}
#endif
#endif
