// The carrier board: a picture on which each soldering step lights up.
import { a, h } from './dom.js';

// left, top, width and height of each part in percent of the picture
const AT = { R1: [46.7, 19.2, 12, 5.2], R2: [34.3, 19.2, 12, 5.2], R3: [6.9, 78.8, 12, 5.2], D1: [6.6, 17.3, 12.6, 5.6], C1: [29.4, 13.3, 6.9, 5.2], C3: [68.5, 9.8, 6.9, 5.2], C2: [20, 8.2, 6.7, 11.9], C4: [72.8, 80.1, 5.4, 9.7],
  J1: [80.3, 12.7, 10.4, 4.7], J2: [77.9, 30.2, 12.9, 4.7], J3: [80.3, 47.7, 10.4, 4.7], J4: [80.3, 65.1, 10.4, 4.7], J5: [80.3, 82.6, 10.4, 4.7], J6: [38.8, 5.6, 8.2, 11.8], J7: [26.9, 5.7, 7.9, 4.7], J8: [9.4, 87, 5.4, 4.7], J9: [9.4, 5.3, 8.2, 11.8], J10: [20.2, 84.4, 17.8, 4.7], U1: [6, 25.5, 50.2, 49] };
const STEPS = [
  ['Resistors', 'R1 10 kΩ, R2 1 kΩ, R3 220 Ω', ['R1', 'R2', 'R3']],
  ['Diode', 'D1, 1N5819. The stripe goes to K', ['D1']],
  ['Small capacitors', 'C1 and C3, 100 nF', ['C1', 'C3']],
  ['Pin headers', 'For the sensors, the screen with 4 or 7 pins, the buzzer and the LED', ['J1', 'J2', 'J3', 'J4', 'J5', 'J7', 'J8', 'J10']],
  ['White sockets', 'JST-XH, 2 pins, for the lid switch and the 5 V cable', ['J6', 'J9']],
  ['Sockets for the ESP32', 'Two rows of 19. Measure the distance between its pin rows first', ['U1']],
  ['Round capacitors', 'C2 100 µF, C4 10 µF. The long leg goes to +', ['C2', 'C4']],
];

export function carrier() {
  const board = h('div.board', h('img', { src: 'site/img/carrier.webp', width: 1700, height: 951, loading: 'lazy', alt: 'Drawing of the blue carrier board with the ESP32, seven small parts and ten plugs in place' }));
  const show = (e, parts) => {
    const on = e.getAttribute('aria-pressed') !== 'true';
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(on && b === e));
    board.querySelectorAll('i').forEach((i) => i.remove());
    if (on) board.append(...parts.map((p) => h('i', { style: ['left', 'top', 'width', 'height'].map((k, n) => `${k}:${AT[p][n]}%`).join(';') })));
  };
  const list = h('ol.partlist', STEPS.map(([name, text, parts]) => h('li', h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => show(e.currentTarget, parts) }, h('span', name, h('span.d', text))))));
  const guide = 'https://github.com/Praaveen007/myosa-sealsense/tree/main/hardware/carrier';
  return h('section#carrier.part', h('div.wrap', h('h2', 'Later: one board instead of loose wires'), h('p.lead', 'This carrier board replaces the breadboard. The ESP32 plugs into two sockets, and every sensor gets its own plug.'),
    h('p.note', { style: 'margin-top:14px' }, 'Nobody has built this board yet. It has been drawn and checked by computer only. Get the seal working on the breadboard first.'),
    h('div.carrier', board, h('div', h('h3', 'Solder it in this order'), list)),
    h('div.row', { style: 'margin-top:22px' }, h('a.btn', { href: 'hardware/carrier/sealsense-carrier-gerbers.zip', download: '' }, 'Files for the board maker'), a('hardware/carrier/sealsense-carrier-schematic.pdf', 'Circuit diagram'), a(guide, 'Parts list and guide'))));
}
