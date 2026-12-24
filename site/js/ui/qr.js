// A QR code as SVG.
import qrcode from '../../vendor/qrcode.js';
import { h } from './dom.js';

export function qr(text, label) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return h('div.qr', { html: `<svg viewBox="-4 -4 ${n + 8} ${n + 8}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path fill="#fff" d="M-4-4h${n + 8}v${n + 8}h-${n + 8}z"/><path d="${d}"/></svg>` });
}
