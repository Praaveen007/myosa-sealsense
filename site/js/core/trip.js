// The demo trip: an evidence box driven from Sathyamangalam to a laboratory in
// Coimbatore. The box is simulated (twin.js); the times, the places and the
// people are made up. The road line is stored in site/data/route.json.
import { personHash } from './seal.js';
import { hex } from './bytes.js';

export const PEOPLE = ['Sending officer, ID 1042', 'Courier A, ID 7', 'Courier B, ID 12', 'Laboratory reception, desk 2'];
const MIN = 60e3;

const rad = Math.PI / 180;
export function metres([a, b], [c, d]) {
  const x = Math.sin((c - a) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin((d - b) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}

export class Line {
  constructor(points) {
    this.p = points; this.at = [0];
    for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1] + metres(points[i - 1], points[i]));
    this.length = this.at.at(-1);
  }
  // the point a fraction of the way along
  point(f) {
    const d = Math.max(0, Math.min(1, f)) * this.length;
    let i = this.at.findIndex((x) => x >= d);
    if (i <= 0) return this.p[0];
    const k = (d - this.at[i - 1]) / (this.at[i] - this.at[i - 1] || 1), [a, b] = [this.p[i - 1], this.p[i]];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
}

export class Trip {
  static minutes = 112;
  constructor(twin, route) {
    this.twin = twin; this.route = route; this.line = new Line(route.line); this.t0 = twin.ms; this.done = new Set(); this.nextFix = 0; this.finished = false;
    this.half = route.stop ?? 0.4;                       // where the second courier takes over
  }

  // [minute, what happens, how the page describes it]
  script = [
    [0, (t) => t.handover(PEOPLE[1]), 'Courier A takes the box and signs for it'],
    [4, (t) => { t.road = 55; t.outside = 6.9; t.tau = 5400; }, 'The van leaves Sathyamangalam'],
    [23, (t) => t.knock(3.9), 'A pothole near Puliampatti'],
    [47, (t) => { t.road = 0; }, 'The van stops to change couriers'],
    [50, (t) => t.handover(PEOPLE[2]), 'Courier B takes over'],
    [53, (t) => { t.road = 55; }, 'On the road again'],
    [100, (t) => { t.road = 0; }, 'The van arrives in Coimbatore'],
    [103, (t) => t.drop(32), 'The box slips while it is unloaded'],
    [108, (t) => t.handover(PEOPLE[3]), 'The laboratory takes the box'],
  ];

  get minute() { return (this.twin.ms - this.t0) / MIN; }
  get progress() { return Math.min(1, this.minute / Trip.minutes); }

  place(m = this.minute) {
    const ease = (x) => x * x * (3 - 2 * x), leg = (a, b) => ease(Math.max(0, Math.min(1, (m - a) / (b - a))));
    return this.line.point(this.half * leg(4, 47) + (1 - this.half) * leg(53, 100));
  }

  // Called after every step of simulated time.
  update() {
    const m = this.minute;
    for (const [i, [at, act, text]] of this.script.entries()) if (m >= at && !this.done.has(i)) { this.done.add(i); act(this.twin); this.now = text; }
    if (m >= this.nextFix && this.twin.powered) { const [lat, lon] = this.place(); this.twin.locate(lat, lon); this.nextFix = m + 4; }
    if (m >= Trip.minutes) this.finished = true;
  }
}

export const peopleMap = (names) => new Map(names.map((n) => [hex(personHash(n)), n]));
