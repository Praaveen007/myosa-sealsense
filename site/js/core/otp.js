// Opening codes, the same as Google Authenticator (TOTP, RFC 6238).
//
// The phone and the seal share a 20-byte secret and know the time. Each works
// out the same 6 digits by itself, a new code every 30 seconds. Written
// separately from the seal's sealotp.c, so the two check each other.
import { be32, concat, rd32, utf8 } from './bytes.js';
import { hmac } from './sha256.js';

const rotl = (x, n) => (x << n) | (x >>> (32 - n));

export function sha1(msg) {
  const len = msg.length, m = new Uint8Array(((len + 8 >> 6) + 1) * 64), w = new Int32Array(80);
  m.set(msg); m[len] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(m.length - 8, Math.floor(len / 0x20000000)); dv.setUint32(m.length - 4, (len << 3) >>> 0);
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0].map((x) => x | 0);
  for (let o = 0; o < m.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + 4 * i);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [d ^ (b & (c ^ d)), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (d & (b | c)), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    h = [h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e].map((x) => x | 0);
  }
  return concat(...h.map((x) => be32(x >>> 0)));
}

export function hmacSha1(key, msg) {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha1(key) : key);
  return sha1(concat(k.map((x) => x ^ 0x5c), sha1(concat(k.map((x) => x ^ 0x36), msg))));
}

export const STEP = 30;                                   // seconds per code
export const stepOf = (t) => Math.floor(t / STEP);
export const secondsLeft = (t) => STEP - Math.floor(t) % STEP;

// What the QR code gives to the phone. The seal's own key K can't be worked out from it.
export const phoneSecret = (k, dev) => hmac(k, concat(utf8('SSO1'), be32(dev))).slice(0, 20);

export function codeAt(secret, step) {
  const mac = hmacSha1(secret, concat(be32(Math.floor(step / 2 ** 32)), be32(step % 2 ** 32))), o = mac[19] & 15;
  return String((rd32(mac, o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const openingCode = (secret, time = Date.now() / 1000) => codeAt(secret, stepOf(time));

export function base32(b) {
  let out = '', bits = 0, n = 0;
  for (const x of b) { bits = (bits << 8) | x; n += 8; while (n >= 5) { out += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(bits >> (n - 5)) & 31]; n -= 5; } bits &= (1 << n) - 1; }
  return n ? out + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[(bits << (5 - n)) & 31] : out;
}

// The text inside the QR code, in the form every authenticator app reads.
export const authenticatorLink = (secret, id) => `otpauth://totp/SealSense:${id}?secret=${base32(secret)}&issuer=SealSense`;
