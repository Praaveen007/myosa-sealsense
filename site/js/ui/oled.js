// Draws the seal's 128 x 64 display pixel for pixel: the same 5 x 7 font as the
// MYOSA OLED library (Adafruit GFX, BSD licence) and the same positions as
// serviceDisplay() in sealsense.ino. What you see here is what the box shows.
const FONT = Uint8Array.from(atob('AAAAAAAAAF8AAAAHAAcAFH8UfxQkKn8qEiMTCGRiNklWIFAACAcDAAAcIkEAAEEiHAAqHH8cKggIPggIAIBwMAAICAgICAAAYGAAIBAIBAI+UUlFPgBCf0AAcklJSUYhQUlNMxgUEn8QJ0VFRTk8SklJMUEhEQkHNklJSTZGSUkpHgAAFAAAAEA0AAAACBQiQRQUFBQUAEEiFAgCAVkJBj5BXVlOfBIREnx/SUlJNj5BQUEif0FBQT5/SUlJQX8JCQkBPkFBUXN/CAgIfwBBf0EAIEBBPwF/CBQiQX9AQEBAfwIcAn9/BAgQfz5BQUE+fwkJCQY+QVEhXn8JGSlGJklJSTIDAX8BAz9AQEA/HyBAIB8/QDhAP2MUCBRjAwR4BANhWUlNQwB/QUFBAgQIECAAQUFBfwQCAQIEQEBAQEAAAwcIACBUVHhAfyhERDg4REREKDhERCh/OFRUVBgACH4JAhikpJx4fwgEBHgARH1AACBAQD0AfxAoRAAAQX9AAHwEeAR4fAgEBHg4REREOPwYJCQYGCQkGPx8CAQECEhUVFQkBAQ/RCQ8QEAgfBwgQCAcPEAwQDxEKBAoREyQkJB8RGRUTEQACDZBAAAAdwAAAEE2CAACAQIEAg=='), (c) => c.charCodeAt(0));

function text(px, x, y, s, size = 1) {
  for (const ch of s) {
    const i = ch.charCodeAt(0) - 32;
    if (i >= 0 && i < 95) for (let c = 0; c < 5; c++) for (let r = 0; r < 8; r++) if (FONT[i * 5 + c] >> r & 1) px(x + c * size, y + r * size, size);
    x += 6 * size;
  }
}
const pad = (v, n) => String(v).padStart(n);

const SHORT = ['ARMED', 'HEARTBEAT', 'SHOCK', 'DROP', 'TILT', 'TEMP HIGH', 'TEMP LOW', 'TEMP OK', 'LID LIGHT', 'LID SWITCH', 'AUTH OPEN', 'POWER LOSS', 'HANDOVER', 'DISARMED', 'TIME SYNC', 'LOCATION', 'WRONG CODE'];

// s: { st, n, code, last, t, lux, tilt } as in the seal's STATUS answer.
// Demo screens while the seal is not armed: page 1 with s.noise = { bytes (800),
// ones, total, bad }, page 2 with s.opening = { code, left }.
export function drawOled(ctx, s, { scale = 4, on = '#cfe9ff', off = '#05070a', power = true } = {}) {
  ctx.fillStyle = off;
  ctx.fillRect(0, 0, 128 * scale, 64 * scale);
  if (!power || !s) return;
  ctx.fillStyle = on;
  const gap = scale > 2 ? 1 : 0, px = (x, y, n) => { for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) ctx.fillRect((x + i) * scale, (y + j) * scale, scale - gap, scale - gap); };
  if (s.page === 1 && s.noise) {
    const b = s.noise.bytes;
    for (let y = 0; y < 50; y++) for (let x = 0; x < 128; x++) if (b[y * 16 + (x >> 3)] >> (x & 7) & 1) px(x, y, 1);
    text(px, 0, 55, s.noise.bad ? 'NOISE FAILED' : `Noise ok, ${(s.noise.ones * 12.5 / s.noise.total).toFixed(2)}% ones`);
    return;
  }
  if (s.page === 2 && s.opening) {
    const { code, left } = s.opening;
    text(px, 0, 0, `Opening code   ${pad(left, 2)} s`);
    text(px, 1, 17, `${code.slice(0, 3)} ${code.slice(3)}`, 3);
    ctx.fillRect(0, 46 * scale, Math.floor(128 * left / 30) * scale, 3 * scale);
    text(px, 0, 55, 'Same as on the phone?');
    return;
  }
  text(px, 0, 0, `SealSense  #${s.n}`);
  text(px, 0, 12, s.st === 'ARMING' ? 'CLOSE LID' : s.st, 2);
  text(px, 0, 32, `Code ${s.code.slice(0, 3)} ${s.code.slice(3)}`);
  text(px, 0, 42, s.approved ? 'Opening approved' : `Last: ${SHORT[s.last] ?? '-'}`);
  text(px, 0, 54, `${s.t == null || Number.isNaN(s.t) ? '--.-' : pad(s.t.toFixed(1), 4)}C ${pad(Math.round(s.lux ?? 0), 4)}lx ${pad(Math.round(s.tilt ?? 0), 3)}deg`);
}
