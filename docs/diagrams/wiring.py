"""Draws the step-by-step wiring guide: docs/wiring-guide.pdf, and the pictures
and texts of the same steps for the website (site/img/wiring, site/data/wiring.json).
   python docs/diagrams/wiring.py      needs: pip install playwright pillow, and Google Chrome
Every wire is checked against the pins in firmware/sealsense/config.h first."""
import asyncio
import base64
import html
import io
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
P, X0 = 30, 95                                       # hole pitch, first column
RED, BLK, BLU, YEL, GRN, PUR, ORG = "#d3122a", "#111", "#2340c8", "#dba400", "#0a7d4f", "#8a3fc4", "#ee7a1a"
TEA, PNK, BRN, GRY, LIM = "#0f8f9c", "#d6408f", "#8a5a2b", "#74818f", "#6aa51e"
COLOUR = {RED: "red", BLK: "black", BLU: "blue", YEL: "yellow", GRN: "green", PUR: "purple", ORG: "orange", TEA: "turquoise", PNK: "pink", BRN: "brown", GRY: "grey", LIM: "light green"}

# The USB socket is on the left and hangs over the breadboard's end with number 63.
# Drawn from the left, slot 1 is number 63, slot 2 is 62, and so on. Row a is at the top.
num = lambda slot: 64 - slot
Y = {"t+": 470, "t-": 500}
y = 570
for r in "abcde":
    Y[r] = y
    y += P
y += 60
for r in "fghij":
    Y[r] = y
    y += P
Y["b+"], Y["b-"] = y + 30, y + 60
BOT = y + 95
TOP = "5V CMD SD3 SD2 13 GND 12 14 27 26 25 33 32 35 34 SVN SVP EN 3V3".split()
LOW = "CLK SD0 SD1 15 2 0 4 16 17 5 18 19 GND 21 RX TX 22 23 GND".split()
E = html.escape


def cx(n):                                           # x of a hole's number
    return X0 + (63 - n) * P


def T(x, y, s, size=20, w=500, c="#000", a="start", rot=None, more=""):
    return (f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{c}" text-anchor="{a}"'
            + (f' transform="rotate({rot} {x} {y})"' if rot is not None else "") + f"{more}>{E(s)}</text>")


def board():
    o = [f'<rect x="45" y="440" width="1150" height="{BOT - 440}" rx="8" fill="#fbfbf8" stroke="#999" stroke-width="2"/>']
    for s in "tb":
        yp, yn = Y[s + "+"], Y[s + "-"]
        o.append(f'<path d="M70 {yp - 15}H1195" stroke="{RED}" stroke-width="3"/><path d="M70 {yn + 15}H1195" stroke="{BLU}" stroke-width="3"/>')
        o.append(T(58, yp + 7, "+", 22, 800, RED, "middle") + T(58, yn + 7, "–", 22, 800, BLU, "middle"))
        for k in range(1, 37):
            if k % 6:
                o += [f'<rect x="{cx(num(k)) - 5}" y="{yy - 5}" width="10" height="10" rx="2" fill="#444"/>' for yy in (yp, yn)]
    o.append(f'<rect x="45" y="{Y["e"] + 32}" width="1150" height="26" fill="#e4e4de"/>')
    for r in "abcdefghij":
        o.append(T(59, Y[r] + 7, r, 19, 700, "#666", "middle"))
        o += [f'<rect x="{cx(num(k)) - 5}" y="{Y[r] - 5}" width="10" height="10" rx="2" fill="#444"/>' for k in range(1, 37)]
    for n in (63, 60, 58, 55, 53, 52, 50, 47, 45, 43, 41, 38, 35, 33, 30):
        o += [T(cx(n), yy, str(n), 15, 700, "#555", "middle") for yy in (Y["a"] - 14, Y["j"] + 27)]
    o.append(f'<path d="M1195 430l-12 40 20 60-20 80 20 90-20 90 20 90-14 {BOT - 870}" fill="none" stroke="#fff" stroke-width="14"/>')
    return "".join(o)


ESP = {("b", 64 - 1 - i): t for i, t in enumerate(TOP)} | {("i", 64 - 1 - i): t for i, t in enumerate(LOW)}


def esp(used):
    a, b = Y["b"] - 13, Y["i"] + 13
    m = (a + b) / 2
    o = [f'<rect x="{cx(63) - 17}" y="{a}" width="{18 * P + 53}" height="{b - a}" rx="6" fill="#16181d"/>',
         f'<rect x="{cx(63) - 40}" y="{m - 30}" width="58" height="60" rx="5" fill="#b9bdc4" stroke="#555"/>', T(cx(63) - 11, m + 6, "USB", 15, 800, "#000", "middle"),
         f'<rect x="{cx(52)}" y="{m - 46}" width="150" height="92" fill="#c9ccd1"/>', T(cx(50) + 15, m + 7, "ESP32", 22, 800, "#000", "middle"), T(cx(58) + 10, m + 7, "38 pins", 19, 600, "#fff", "middle")]
    for (r, n), t in ESP.items():
        on = (r, n) in used
        o.append(f'<circle cx="{cx(n)}" cy="{Y[r]}" r="7" fill="{"#ffc70a" if on else "#8d929b"}"/>')
        o.append(T(cx(n) - 6, Y[r] + (14 if r == "b" else -14), t, 16, 800 if on else 500, "#ffc70a" if on else "#a7acb5", "start" if r == "b" else "end", 90))
    return "".join(o)


# module: x, width, title, chip, pins, fill, ink, below the board?
M = {"sw": (45, 140, "Lid switch", "KW10", ["COM", "NO", "NC"], "#dfe3ea", "#000", 0),
     "bz": (205, 160, "Buzzer", "3 pins, active", ["GND", "I/O", "VCC"], "#dfe3ea", "#000", 0),
     "o4": (380, 170, "Screen", "4 pins", ["GND", "VCC", "SCL", "SDA"], "#1f4fa8", "#fff", 0),
     "mp": (570, 250, "Motion", "MPU6050", ["VCC", "GND", "SCL", "SDA", "XDA", "XCL", "AD0", "INT"], "#1f4fa8", "#fff", 0),
     "bm": (840, 165, "Temperature", "BMP180", ["VIN", "GND", "SCL", "SDA"], "#5a2d91", "#fff", 0),
     "ap": (1025, 170, "Light", "APDS9960", ["GND", "VCC", "SDA", "SCL", "INT"], "#8a2a8f", "#fff", 0),
     "o7": (800, 210, "Screen", "7 pins", ["GND", "VCC", "D0", "D1", "RES", "DC", "CS"], "#1f4fa8", "#fff", 1)}
MY, UY = 300, BOT + 45                               # pin edge of the modules above and below


def px(m, p):
    x, w, *_, = M[m]
    ps = M[m][4]
    return x + w / len(ps) * (ps.index(p) + .5)


def module(m, op=1):
    x, w, t, s, ps, f, c, low = M[m]
    if low:
        o = [f'<g opacity="{op}"><rect x="{x}" y="{UY}" width="{w}" height="185" rx="8" fill="{f}" stroke="#000" stroke-width="1.5"/>',
             f'<rect x="{x + 12}" y="{UY + 58}" width="{w - 24}" height="112" fill="#0b0f1c"/>', T(x + w / 2, UY + 108, t, 23, 800, c, "middle"), T(x + w / 2, UY + 134, s, 18, 500, c, "middle")]
        for p in ps:
            o.append(f'<rect x="{px(m, p) - 4}" y="{UY - 14}" width="8" height="20" fill="#d9b13a"/>' + T(px(m, p) + 6, UY + 12, p, 16, 700, c, "end", -90))
    else:
        o = [f'<g opacity="{op}"><rect x="{x}" y="150" width="{w}" height="{MY - 150}" rx="8" fill="{f}" stroke="#000" stroke-width="1.5"/>', T(x + w / 2, 186, t, 23, 800, c, "middle"), T(x + w / 2, 212, s, 18, 500, c, "middle")]
        for p in ps:
            o.append(T(px(m, p) + 6, MY - 14, p, 17, 700, c, "start", -90) + f'<rect x="{px(m, p) - 4}" y="{MY - 6}" width="8" height="20" fill="#d9b13a"/>')
    return "".join(o) + "</g>"


# An end of a wire: "a43" a hole, "+7" / "-7" a hole of the upper rails (slot counted from the left), "mp.SDA" a module's pin.
def pos(e):
    if e[0] in "+-":
        assert int(e[1:]) % 6, e
        return cx(num(int(e[1:]))), Y["t" + e[0]]
    if "." in e:
        m, p = e.split(".")
        return px(m, p), (UY - 12 if M[m][7] else MY + 12)
    return cx(int(e[1:])), Y[e[0]]


# step: wires as (from, to, colour, bend)
S = {"base": [("a45", "+20", RED, "s"), ("a58", "-7", BLK, "s"), ("j50", "e43", BLU, "u1"), ("j47", "e41", YEL, "u2")],
     "o7": [("o7.GND", "-25", BLK, "v"), ("o7.VCC", "+26", RED, "v"), ("o7.D0", "j52", TEA, "f"), ("o7.D1", "j53", PNK, "f"), ("o7.RES", "j55", BRN, "f"), ("o7.DC", "j56", GRY, "f"), ("o7.CS", "j57", LIM, "f")],
     "o4": [("o4.GND", "-11", BLK, 0), ("o4.VCC", "+13", RED, 0), ("o4.SCL", "d41", YEL, -75), ("o4.SDA", "d43", BLU, -75)],
     "mp": [("mp.VCC", "+16", RED, 0), ("mp.GND", "-17", BLK, 0), ("mp.SCL", "a41", YEL, 0), ("mp.SDA", "a43", BLU, 0), ("mp.AD0", "+23", RED, 0)],
     "bm": [("bm.VIN", "+25", RED, 0), ("bm.GND", "-27", BLK, 0), ("bm.SCL", "b41", YEL, 75), ("bm.SDA", "b43", BLU, 75)],
     "ap": [("ap.GND", "-29", BLK, 0), ("ap.VCC", "+31", RED, 0), ("ap.SDA", "c43", BLU, 95), ("ap.SCL", "c41", YEL, 95)],
     "sw": [("sw.COM", "-1", BLK, 0), ("sw.NO", "a52", GRN, 0)],
     "led": [("j59", "j35", ORG, "d1"), ("j45", "j30", BLK, "d2")],
     "bz": [("bz.GND", "-5", BLK, 0), ("bz.I/O", "a53", PUR, 0), ("bz.VCC", "+9", RED, 0)],
     "b2": [("a53", "b37", PUR, "o"), ("d32", "-34", BLK, "s"), ("d31", "+35", RED, "s")]}
# parts pushed into the breadboard: name of the leg -> hole
LEGS = {"led": {"R220.1": "i35", "R220.2": "i31", "LED.long": "g31", "LED.short": "g30"},
        "b2": {"R1k.1": "d37", "R1k.2": "d33", "T.C": "e34", "T.B": "e33", "T.E": "e32", "BZ.-": "a34", "BZ.+": "a31"}}


def wire(w, op):
    a, b, c, st = w
    (x1, y1), (x2, y2) = pos(a), pos(b)
    if st in ("u1", "u2"):
        lane, deep = (cx(44) + 15, 75) if st == "u1" else (cx(42), 95)
        d = f"M{x1} {y1}C{x1} {y1 + deep} {lane} {y1 + deep} {lane} {y1 - 30}V{y2 + 60}Q{lane} {y2 + 12} {x2} {y2}"
    elif st in ("d1", "d2"):
        k = 150 if st == "d1" else 95
        d = f"M{x1} {y1}C{x1 + 20} {y1 + k} {x2 - 20} {y1 + k} {x2} {y2}"
    elif st == "o":
        d = f"M{x1} {y1}C{x1 + 20} {y1 - 150} {x2 - 40} {y1 - 150} {x2} {y2}"
    elif st == "s":
        d = f"M{x1} {y1}Q{x2 + 8} {(y1 + y2) / 2 + 10} {x2} {y2}"
    elif st == "v":
        d = f"M{x1} {y1}V{y2}"
    elif st == "f":
        d = f"M{x1} {y1}C{x1} {y1 - 95} {x2} {y2 + 175} {x2} {y2}"
    else:
        k = (y2 - y1) * .55
        d = f"M{x1} {y1}C{x1} {y1 + k} {x2 + st} {y2 - k} {x2} {y2}"
    o = f'<g opacity="{op}">' + (f'<path d="{d}" fill="none" stroke="#fff" stroke-width="10"/>' if op == 1 else "")
    o += f'<path d="{d}" fill="none" stroke="{c}" stroke-width="6" stroke-linecap="round"/>'
    return o + "</g>"


def ends(w, op):                                     # drawn after all wires, so that none hides a hole
    dots = "".join(f'<circle cx="{pos(e)[0]}" cy="{pos(e)[1]}" r="9" fill="{w[2]}" stroke="#fff" stroke-width="2.5"/>' for e in w[:2] if "." not in e)
    return f'<g opacity="{op}">{dots}</g>'


def resistor(n1, r, bands, label):
    x, yy = cx(n1), Y[r]
    return (f'<path d="M{x} {yy}H{x + 4 * P}" stroke="#777" stroke-width="4"/><rect x="{x + 28}" y="{yy - 10}" width="64" height="20" rx="8" fill="#d9c39a" stroke="#7a6640"/>'
            + "".join(f'<rect x="{x + d}" y="{yy - 10}" width="6" height="20" fill="{c}"/>' for d, c in zip((36, 48, 60, 78), bands))
            + f'<circle cx="{x}" cy="{yy}" r="6" fill="#777"/><circle cx="{x + 4 * P}" cy="{yy}" r="6" fill="#777"/>' + T(x + 60, yy - 15, label, 16, 800, a="middle"))


def led(op):
    x, yy = (cx(31) + cx(30)) / 2, Y["f"] - 42
    return (f'<g opacity="{op}">' + resistor(35, "i", ("#c00", "#c00", "#7a4a1e", "#caa22c"), "220 Ω")
            + f'<path d="M{cx(31)} {Y["g"]}V{yy}M{cx(30)} {Y["g"]}V{yy}" stroke="#777" stroke-width="4"/><circle cx="{x}" cy="{yy}" r="22" fill="#e8303a" stroke="#8d1018" stroke-width="2"/>' + T(x + 30, yy + 7, "LED", 19, 800) + "</g>")


def two_legs():
    x, yy, bx = cx(33), Y["e"], (cx(34) + cx(31)) / 2
    return (resistor(37, "d", ("#7a4a1e", "#111", "#c00", "#caa22c"), "1 kΩ")
            + f'<path d="M{x - 38} {yy + 14}A38 30 0 0 1 {x + 38} {yy + 14}Z" fill="#222"/>' + T(x, yy + 9, "C  B  E", 15, 800, "#fff", "middle", more=' xml:space="preserve"') + T(x - 46, yy + 16, "BC547", 16, 800, a="end")
            + f'<circle cx="{bx}" cy="{Y["a"]}" r="58" fill="#26282d" stroke="#000"/><circle cx="{bx}" cy="{Y["a"]}" r="9" fill="#000" stroke="#777"/>' + T(bx - 32, Y["a"] + 7, "–", 26, 800, "#fff", "middle")
            + T(bx + 34, Y["a"] + 8, "+", 26, 800, "#fff", "middle") + T(bx, Y["a"] - 24, "buzzer", 16, 700, "#fff", "middle"))


def scene(done, new):
    used = {(k[0].replace("a", "b").replace("j", "i"), int(k[1:])) for s in done + new for w in S[s] for k in w[:2] if k[0] in "aj" and "." not in k and int(k[1:]) >= 45}
    o = [board(), esp(used)] + [module(m, 1 if m in new else .3) for m in done + new if m in M]
    for s in done:
        o += [wire(w, .22) for w in S[s]] + [ends(w, .22) for w in S[s]] + ([led(.25)] if s == "led" else [])
    o += ([two_legs()] if "b2" in new else []) + ([led(1)] if "led" in new else [])
    return "".join(o + [f(w, 1) for f in (wire, ends) for s in new for w in S[s]])


# ------------------------------------------------------------------ the check
def netlist(steps):
    """Follows every wire through the breadboard: leg -> the ESP32 pins it meets."""
    parent = {}

    def find(a):
        parent.setdefault(a, a)
        while parent[a] != a:
            a = parent[a]
        return a

    def join(a, b):
        parent[find(a)] = find(b)

    def node(e):
        if e[0] in "+-":
            return "rail" + e[0]
        return e if "." in e else ("strip", "ae" if e[0] in "abcde" else "fj", int(e[1:]))
    taken = {}
    for (r, n), t in ESP.items():
        join(("strip", "ae" if r == "b" else "fj", n), "esp:" + t)
        taken[f"{r}{n}"] = "ESP32"
    for s in steps:
        for a, b, *_ in S[s]:
            for e in (a, b):
                assert e not in taken, f"{e} is used twice: {taken[e]} and {s}"
                taken[e] = s
            join(node(a), node(b))
        for leg, hole in LEGS.get(s, {}).items():
            assert hole not in taken, f"{hole} is used twice"
            taken[hole] = s
            join(leg, node(hole))
    return lambda leg: {k[4:] for k in list(parent) if isinstance(k, str) and k.startswith("esp:") and find(k) == find(leg)}, lambda a, b: find(a) == find(b)


def check():
    cfg = dict(re.findall(r"#define\s+(PIN_\w+)\s+(\d+)", (ROOT / "firmware/sealsense/config.h").read_text()))
    sda, scl = {cfg["PIN_SDA"]}, {cfg["PIN_SCL"]}
    want = {"mp": {"VCC": {"3V3"}, "AD0": {"3V3"}, "GND": {"GND"}, "SDA": sda, "SCL": scl}, "bm": {"VIN": {"3V3"}, "GND": {"GND"}, "SDA": sda, "SCL": scl},
            "ap": {"VCC": {"3V3"}, "GND": {"GND"}, "SDA": sda, "SCL": scl}, "o4": {"VCC": {"3V3"}, "GND": {"GND"}, "SDA": sda, "SCL": scl},
            "o7": {"VCC": {"3V3"}, "GND": {"GND"}, "D0": {cfg["PIN_OLED_D0"]}, "D1": {cfg["PIN_OLED_D1"]}, "RES": {cfg["PIN_OLED_RES"]}, "DC": {cfg["PIN_OLED_DC"]}, "CS": {cfg["PIN_OLED_CS"]}},
            "sw": {"COM": {"GND"}, "NO": {cfg["PIN_LID_SWITCH"]}}, "bz": {"VCC": {"3V3"}, "GND": {"GND"}, "I/O": {cfg["PIN_BUZZER"]}}}
    n = 0
    for screen in ("o7", "o4"):
        for buzzer in ("bz", "b2"):
            steps = ["base", screen, "mp", "bm", "ap", "sw", "led", buzzer]
            pins, same = netlist(steps)
            for m, ps in want.items():
                for p, w in ps.items() if m in steps else ():
                    assert pins(f"{m}.{p}") == w, (m, p, pins(f"{m}.{p}"), w)
                    n += 1
            assert pins("R220.1") == {cfg["PIN_LED"]} and same("R220.2", "LED.long") and not pins("LED.long") and pins("LED.short") == {"GND"}
            if buzzer == "b2":
                assert pins("R1k.1") == {cfg["PIN_BUZZER"]} and same("R1k.2", "T.B") and not pins("T.B") and pins("T.E") == {"GND"} and same("T.C", "BZ.-") and not pins("T.C") and pins("BZ.+") == {"3V3"}
    print(f"wiring matches config.h: {n} module pins in 4 variants, no hole used twice")


# ------------------------------------------------------------------ the pages
RAIL = {"+": "red + rail", "-": "blue – rail"}
NAME = {"o7": "Screen", "o4": "Screen", "mp": "MPU6050", "bm": "BMP180", "ap": "APDS9960", "sw": "Switch", "bz": "Buzzer"}


def end(e):
    if e[0] in "+-":
        return RAIL[e[0]]
    if "." in e:
        m, p = e.split(".")
        return f"{NAME[m]} {p}"
    t = ESP.get(({"a": "b", "j": "i"}.get(e[0]), int(e[1:])))
    what = {"21": ", SDA", "22": ", SCL"}.get(t, "")
    return e + (f" ({'P' if t.isdigit() else ''}{t}{what})" if t else "")


def rows(s):
    return [[end(a), end(b), f"{COLOUR[c]}, male–{'female' if s in M else 'male'}", c] for a, b, c, _ in S[s]]


ORDER = "Pin order differs between shops. Follow the name printed on the module, not its place in the picture."
HIDE = "The screen's wires are left out of this picture, so that you can see the new ones."
led_rows = rows("led")
led_rows[1:1] = [["220 Ω resistor, one end i35", "other end i31", "either way round", None], ["LED long leg", "g31", "", None], ["LED short leg", "g30", "", None]]
STEPS = [
    dict(id="all", tab="All", title="The whole picture", sub="Don't build from this one. Go step by step, then compare with it.", done=[], new=["base", "o7", "mp", "bm", "ap", "sw", "led", "bz"], rows=[],
         notes=["Names of holes: letter = row, number as printed on the breadboard. So a43 is row a, number 43.", "The 5 holes a to e of one number are joined inside. So are f to j. The middle gap separates them.",
                "All holes along the red line are joined, and all along the blue line. Any free hole there is fine. Use the strip beside row a. On some breadboards blue is the outer line: follow the colour.",
                "The empty part of the breadboard is not drawn. If the red and blue lines have a break in the middle, join both sides with two short wires: red to red, blue to blue."],
         check=["USB power only. No battery yet. Unplug the USB cable every time you change a wire.", "The boards get 3.3 V, never the 5V pin. The wires' colours don't matter, their ends do."]),
    dict(id="base", tab="1 ESP32", title="Step 1. ESP32 and the four main wires", sub="USB socket at the end with number 63, chip up. The pins go into rows b and i.", done=[], new=["base"], rows=rows("base"),
         notes=["From now on, number 43 (a to d) is SDA and number 41 (a to d) is SCL.", "Is your ESP32 too wide for rows b and i? Use a and i. Then no hole is left for the wires of 45, 52, 53 and 58, so put those into row c BEFORE you press the board in."],
         check=["3V3 is the very last pin, in the corner away from the USB socket. The pin beside it is EN: easy to mix up.", "Leave 63 (5V) and 62 (CMD) empty. On some boards the print CMD looks like GND."]),
    dict(id="o7", tab="2 Screen, 7 pins", title="Step 2. Screen with 7 pins", sub="For a screen marked GND, VCC, D0, D1, RES, DC, CS. Needs SealSense 2.3.0 or newer.", done=["base"], new=["o7"], rows=rows("o7"),
         notes=[], check=["Leave j54 (P5) empty. VCC on red, GND on blue: swapped, the screen can be destroyed.", "Plug in the USB cable: the screen shows “Welcome!!!”, then “MYOSA”. Then unplug it and go on."]),
    dict(id="o4", tab="2 Screen, 4 pins", title="Step 2, other way. Screen with 4 pins", sub="For a screen marked GND, VCC, SCL, SDA. Use this page instead of the one before.", done=["base"], new=["o4"], rows=rows("o4"),
         notes=[], check=[ORDER, "VCC on red, GND on blue: swapped, the screen can be destroyed."]),
    dict(id="mp", tab="3 Motion", title="Step 3. Motion sensor (MPU6050)", sub="5 wires. AD0 goes to 3.3 V too. XDA, XCL and INT stay empty.", done=["base"], new=["mp"], rows=rows("mp"), notes=[HIDE, "Only male–male wires left? Push the module into free holes further right, pins in row f, and start each wire in row j of the same number. The other end goes to the same hole as here."],
         check=[ORDER, "Don't forget AD0. Without it the program doesn't find this sensor."]),
    dict(id="bm", tab="4 Temperature", title="Step 4. Temperature sensor (BMP180)", sub="4 wires", done=["base", "mp"], new=["bm"], rows=rows("bm"), notes=[HIDE], check=[ORDER, "If your board has both VIN and 3.3V pins, use VIN."]),
    dict(id="ap", tab="5 Light", title="Step 5. Light sensor (APDS9960)", sub="4 wires. INT and VL (if there is one) stay empty.", done=["base", "mp", "bm"], new=["ap"], rows=rows("ap"), notes=[HIDE], check=[ORDER, "Not arrived yet? Skip this step. The rest works without it."]),
    dict(id="sw", tab="6 Lid switch", title="Step 6. Lid switch", sub="2 wires. NC stays empty.", done=["base", "mp", "bm", "ap"], new=["sw"], rows=rows("sw"), notes=[HIDE], check=["Read COM, NO and NC on the side of the switch.", "The metal legs may be too wide for a jumper. Use crocodile clips now and solder it later."]),
    dict(id="led", tab="7 LED", title="Step 7. LED and resistor", sub="The resistor has the colours red, red, brown (or red, red, black, black, brown).", done=["base", "mp", "bm", "ap", "sw"], new=["led"], rows=led_rows, notes=[HIDE],
         check=["The long leg must be on the resistor's side. Turned round, the LED stays dark but isn't harmed."]),
    dict(id="bz", tab="8 Buzzer, 3 pins", title="Step 8. Buzzer with 3 pins", sub="Everything else works without it. You can add it later.", done=["base", "mp", "bm", "ap", "sw", "led"], new=["bz"], rows=rows("bz"), notes=[HIDE], check=["It must be an active buzzer. A buzzer with 2 legs? Use the next page instead."]),
    dict(id="b2", tab="8 Buzzer, 2 legs", title="Step 8, other way. Buzzer with 2 legs", sub="Needs a BC547 transistor and a 1 kΩ resistor. The program stays the same.", done=["base", "mp", "bm", "ap", "sw", "led"], new=["b2"],
         rows=[["Resistor 1 kΩ, one end d37", "other end d33", "brown, black, red", None], ["BC547, flat side to the middle gap", "C e34, B e33, E e32", "", None]] + rows("b2") + [["Buzzer – (short leg)", "a34", "", None], ["Buzzer + (long leg)", "a31", "", None]],
         notes=[HIDE], check=["It must be an active buzzer. Too quiet, and marked 5 V? Move only the end of its + wire from the red rail to a63 (5V)."])]


def wrap(s, n):
    out = [""]
    for w in s.split():
        if len(out[-1]) + len(w) + 1 > n:
            out.append("")
        out[-1] = (out[-1] + " " + w).strip()
    return out


def lift(st):                                        # pages without a module above the board start higher
    return 0 if any(m in M and not M[m][7] for m in st["done"] + st["new"]) else 275


def foot(st):
    return BOT + (245 if "o7" in st["new"] else 0)


def page(st, n):
    up = lift(st)
    o = [T(45, 62, ("SealSense wiring: the whole picture" if st["id"] == "all" else st["title"]), 40, 800), T(45, 102, st["sub"], 22, 500, "#333"), f'<g transform="translate(0 {-up})">{scene(st["done"], st["new"])}</g>']
    y = foot(st) - up + 65
    if st["rows"]:
        o.append(T(110, y, "From", 20, 800) + T(520, y, "To", 20, 800) + T(830, y, "Wire", 20, 800))
        y += 14
        for a, b, w, c in st["rows"]:
            o.append(f'<path d="M45 {y}H1195" stroke="#ccc"/>')
            y += 33
            if c:
                o.append(f'<path d="M50 {y - 7}H90" stroke="{c}" stroke-width="8" stroke-linecap="round"/>')
            o.append(T(110, y, a, 23, 700) + T(520, y, b, 23, 700) + T(830, y, w, 21))
            y += 11
        y += 34
    for s in st["notes"]:
        for l in wrap(s, 112):
            o.append(T(45, y, l, 21))
            y += 29
        y += 6
    ls = [l for s in st["check"] for l in wrap(s, 106)]
    o.append(f'<rect x="45" y="{y - 10}" width="1150" height="{len(ls) * 31 + 22}" fill="#fff3c4"/>')
    for l in ls:
        y += 27
        o.append(T(62, y, l, 21, 600))
        y += 4
    assert y < 1735, (st["title"], y)
    return sheet("".join(o), n)


def sheet(body, n):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1240 1754">{body}{T(1195, 1735, str(n), 18, 600, "#777", "end")}</svg>'


def last(n):
    img = base64.b64encode((ROOT / "sealsense-circuit.png").read_bytes()).decode()
    ls = ["1.  Look over every wire once more. Red never meets blue, and nothing is on the 5V pin.", "2.  Plug in the USB cable. If anything gets warm, unplug it at once.",
          "3.  Open the website praaveen007.github.io/myosa-sealsense, page Build it, in Chrome or Edge.", "4.  Step 3 there: Install SealSense, port CP2102 or CH340. If it fails, hold BOOT, press EN once, and click Install.",
          "5.  Step 4 there: Connect and check. Every sensor must have a green tick. If not, check its wires on its page.", "6.  A screen with 7 pins can't answer the check. It works if it shows text."]
    return sheet(T(45, 62, "Circuit diagram", 40, 800) + T(45, 102, "The same connections as a schematic. The battery part at the bottom comes last, with the lab.", 22, 500, "#333")
                 + f'<image href="data:image/png;base64,{img}" x="30" y="140" width="1180" height="1150.5"/>' + T(45, 1375, "Then test it", 30, 800) + "".join(T(45, 1420 + 36 * i, l, 22) for i, l in enumerate(ls)), n)


async def main():
    from PIL import Image
    from playwright.async_api import async_playwright
    check()
    font = (ROOT / "site/vendor/fonts/archivo.woff2").as_uri()
    css = f"@font-face{{font-family:A;src:url({font});font-weight:100 900;font-stretch:62% 125%}}@page{{size:A4;margin:0}}body{{margin:0}}svg{{display:block;font-family:A}}"
    tmp, out = ROOT / "docs/diagrams/.wiring.html", ROOT / "site/img/wiring"
    out.mkdir(exist_ok=True)
    async with async_playwright() as pw:
        b = await pw.chromium.launch(channel="chrome", args=["--no-sandbox", "--allow-file-access-from-files"])
        pages = [page(st, i + 1) for i, st in enumerate(STEPS)] + [last(len(STEPS) + 1)]
        tmp.write_text(f'<!doctype html><meta charset="utf-8"><title>SealSense wiring guide</title><style>{css}svg{{width:210mm;height:296.9mm;break-after:page}}svg:last-child{{break-after:auto}}</style>' + "".join(pages))
        pg = await b.new_page()
        await pg.goto(tmp.as_uri())
        await pg.evaluate("document.fonts.ready")
        await pg.pdf(path=str(ROOT / "docs/wiring-guide.pdf"), prefer_css_page_size=True, print_background=True)
        web = []
        for st in STEPS:
            y0, y1 = 425 if lift(st) else 135, foot(st) + 10
            tmp.write_text(f'<!doctype html><meta charset="utf-8"><style>{css}</style><svg xmlns="http://www.w3.org/2000/svg" width="1240" height="{y1 - y0}" viewBox="0 {y0} 1240 {y1 - y0}"><rect y="{y0}" width="1240" height="{y1 - y0}" fill="#fff"/>{scene(st["done"], st["new"])}</svg>')
            await pg.set_viewport_size({"width": 1240, "height": y1 - y0})
            await pg.goto(tmp.as_uri())
            await pg.evaluate("document.fonts.ready")
            Image.open(io.BytesIO(await pg.screenshot())).convert("RGB").save(out / f'{st["id"]}.webp', quality=82, method=6)
            web.append({k: st[k] for k in ("id", "tab", "title", "sub", "rows", "notes", "check")} | {"h": y1 - y0})
        tmp.unlink()
        await b.close()
    (ROOT / "site/data/wiring.json").write_text(json.dumps(web, ensure_ascii=False, separators=(",", ":")))
    print(f"docs/wiring-guide.pdf, {len(web)} pictures for the website")


if __name__ == "__main__":
    asyncio.run(main())
