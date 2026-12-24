// SHA-256 (FIPS 180-4) and HMAC-SHA256 (RFC 2104) in plain JavaScript.
//
// The website checks every record with this code. It is written separately from
// the seal's C code, so when both agree on a tag, two implementations agree.
import { concat } from './bytes.js';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const W = new Uint32Array(64);
const rotr = (x, n) => (x >>> n) | (x << (32 - n));

export const counter = { compressions: 0 };

// One 64-byte block. Returns the new state; h is not changed.
export function compress(h, block, off = 0) {
  counter.compressions++;
  for (let i = 0; i < 16; i++) W[i] = (block[off + 4 * i] << 24) | (block[off + 4 * i + 1] << 16) | (block[off + 4 * i + 2] << 8) | block[off + 4 * i + 3];
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15], b = W[i - 2];
    W[i] = W[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + W[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10));
  }
  let [a, b, c, d, e, f, g, k] = h;
  for (let i = 0; i < 64; i++) {
    const t1 = (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  return Uint32Array.of(h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e, h[5] + f, h[6] + g, h[7] + k);
}

export const stateBytes = (h) => { const b = new Uint8Array(32); h.forEach((w, i) => { b[4 * i] = w >>> 24; b[4 * i + 1] = w >>> 16; b[4 * i + 2] = w >>> 8; b[4 * i + 3] = w; }); return b; };

// Finish a hash whose first `done` bytes are already inside state h.
export function finish(h, msg, done = 0) {
  const total = done + msg.length, tail = msg.length % 64, padLen = tail < 56 ? 56 - tail : 120 - tail;
  const pad = new Uint8Array(padLen + 8);
  pad[0] = 0x80;
  new DataView(pad.buffer).setUint32(padLen, Math.floor(total / 0x20000000));
  new DataView(pad.buffer).setUint32(padLen + 4, (total << 3) >>> 0);
  const m = concat(msg, pad);
  for (let o = 0; o < m.length; o += 64) h = compress(h, m, o);
  return stateBytes(h);
}

export const sha256 = (msg) => finish(IV, msg);

// HMAC with the two key blocks compressed once ("midstates"), as on the seal.
export function hmacKey(key) {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  return { inner: compress(IV, k.map((x) => x ^ 0x36)), outer: compress(IV, k.map((x) => x ^ 0x5c)) };
}
export const hmac = (k, msg) => finish(k.outer, finish(k.inner, msg, 64), 64);
