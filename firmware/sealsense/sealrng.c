/*
 * sealrng.c - health tests for the hardware random number generator
 */
#include "sealrng.h"
#include <string.h>

void rng_start(seal_rng *r)
{
    memset(r, 0, sizeof *r);
    r->last = -1;
}

int rng_feed(seal_rng *r, const uint8_t *p, size_t n)
{
    size_t i;
    int b;
    for (i = 0; i < n; i++) {
        uint8_t x = p[i];
        r->total++;

        /* repetition count */
        if (x == r->last) { if (++r->run >= RNG_REPEAT_LIMIT) r->failed |= RNG_REPEATS; }
        else { r->last = x; r->run = 1; }

        /* adaptive proportion: how often the window's first byte comes back */
        if (!r->in_window) { r->first = x; r->same = 0; }
        if (x == r->first && ++r->same >= RNG_WINDOW_LIMIT) r->failed |= RNG_TOO_OFTEN;
        if (++r->in_window == RNG_WINDOW) r->in_window = 0;

        /* bit balance */
        for (b = 0; b < 8; b++) if (x & (1 << b)) { r->bit[b]++; r->ones++; }
        if (++r->in_balance == RNG_BALANCE_N) {
            for (b = 0; b < 8; b++) {
                int off = (int)r->bit[b] - RNG_BALANCE_N / 2;
                if (off > RNG_BALANCE_LIMIT || off < -RNG_BALANCE_LIMIT) r->failed |= RNG_LEANING;
                r->bit[b] = 0;
            }
            r->in_balance = 0;
        }
    }
    return r->failed;
}
