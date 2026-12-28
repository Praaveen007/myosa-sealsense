"""Draws the diagrams of the report as SVG and saves them as PNG in the repository root.
   python docs/diagrams/draw.py        needs: pip install playwright, and Google Chrome or Chromium"""
import asyncio
import html
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
YELLOW, RED, GREEN, BLUE, TINT = "#ffc70a", "#d3122a", "#0a7d4f", "#2340c8", "#eef1f6"
E = html.escape


class Pic:
    def __init__(self, w, h):
        self.w, self.h, self.o = w, h, []

    def text(self, x, y, s, size=22, weight=450, color="#000", anchor="start", mono=False):
        self.o.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" fill="{color}" text-anchor="{anchor}"'
                      + (' font-family="AM"' if mono else '') + f'>{E(s)}</text>')

    def group(self, x, y, w, h, title):
        self.o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{TINT}"/>')
        self.text(x + 20, y + 36, title, 26, 800)

    def box(self, x, y, w, h, title, lines=(), fill="#fff", stroke="#000", color="#000", size=21, center=False, sw=2.5):
        self.o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
        n = len(lines)
        top = y + (h - (30 + n * (size + 6))) / 2 + 24
        tx, an = (x + w / 2, "middle") if center else (x + 16, "start")
        self.text(tx, top, title, 23, 750, color, an)
        for i, l in enumerate(lines):
            self.text(tx, top + 29 + i * (size + 6), l, size, 450, color, an)

    def arrow(self, pts, label=None, at=None, dash=False, both=False, color="#000", anchor="middle"):
        d = "M" + " L".join(f"{x} {y}" for x, y in pts)
        self.o.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="3"' + (' stroke-dasharray="3 9" stroke-linecap="round"' if dash else '')
                      + ' marker-end="url(#a)"' + (' marker-start="url(#b)"' if both else '') + '/>')
        if label:
            x, y = at
            w = len(label) * 10.6 + 12
            x0 = x - w / 2 if anchor == "middle" else x - 6
            self.o.append(f'<rect x="{x0}" y="{y - 21}" width="{w}" height="29" fill="#fff"/>')
            self.text(x, y, label, 20, 600, anchor=anchor)

    def tent(self, x, y, n, w=64, h=74, fill=YELLOW, color="#000"):
        self.o.append(f'<path d="M{x + w * .1} {y}h{w * .8}l{w * .1} {h}h{-w}z" fill="{fill}"/>')
        self.text(x + w / 2, y + h * .66, str(n), 34, 820, color, "middle")

    def svg(self):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}">'
                '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0L10 5L0 10z"/></marker>'
                '<marker id="b" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M10 0L0 5L10 10z"/></marker></defs>'
                f'<rect width="{self.w}" height="{self.h}" fill="#fff"/>' + "".join(self.o) + "</svg>")


def architecture():
    p = Pic(1600, 900)
    p.group(30, 24, 840, 850, "In the box")
    for i, (a, b) in enumerate([("Light", "APDS9960"), ("Lid switch", "KW10"), ("Motion", "MPU6050"), ("Temperature", "BMP180")]):
        p.box(56 + i * 198, 84, 184, 84, a, [b], center=True)
        p.arrow([(148 + i * 198, 168), (148 + i * 198, 210)])
    p.box(56, 212, 778, 86, "Detector", ["opened, dropped, knocked, tipped, too warm, too cold, switched off"], center=True)
    p.arrow([(445, 298), (445, 340)])
    p.box(56, 342, 778, 86, "Record, 53 bytes", ["seal, number, time, event, values, tag of the record before"], center=True)
    p.arrow([(190, 428), (190, 480)])
    p.box(56, 482, 268, 96, "HMAC-SHA256", ["signs every record"], YELLOW, center=True)
    p.box(566, 482, 268, 96, "ECDSA P-256", ["signs every hand-over"], YELLOW, center=True)
    p.box(352, 632, 186, 212, "Noise", ["true random bits", "from the chip,", "tested, made", "into two keys"], center=True)
    p.arrow([(445, 632), (445, 530), (326, 530)])
    p.arrow([(445, 560), (445, 530), (564, 530)])
    p.box(56, 632, 268, 212, "Screen", ["INTACT, ALERT or", "TAMPERED, and", "a 6-digit check code"], center=True)
    p.arrow([(190, 578), (190, 630)])
    p.box(566, 632, 268, 212, "Log in flash", ["every record and", "every signature,", "for about 36 days"], center=True)
    p.arrow([(700, 578), (700, 630)])
    p.arrow([(300, 578), (300, 606), (610, 606), (610, 630)])

    p.group(1210, 24, 360, 850, "Control room")
    p.box(1236, 84, 308, 74, "Keys", ["from the enrolment, once"], center=True)
    p.box(1236, 214, 308, 180, "Website", ["checks every record", "again, shows the map,", "prints the report"], YELLOW, center=True)
    p.arrow([(1390, 158), (1390, 212)])
    p.box(1236, 688, 308, 156, "Python tools", ["the same check on a", "laptop, no internet"], center=True)

    p.box(944, 226, 200, 156, "Broker", ["passes the", "records on"], center=True)
    p.box(944, 456, 200, 156, "Courier's phone", ["place and name,", "by Bluetooth"], center=True)
    p.box(944, 84, 200, 104, "Officer's phone", ["6-digit code"], center=True)
    p.arrow([(834, 720), (892, 720), (892, 304), (942, 304)], "Wi-Fi", (892, 430))
    p.arrow([(1144, 304), (1234, 304)])
    p.arrow([(1044, 456), (1044, 384)], "encrypted", (1044, 428))
    p.arrow([(872, 534), (942, 534)], both=True)
    p.arrow([(944, 136), (872, 136)])
    p.arrow([(834, 790), (1234, 790)], "USB cable", (1044, 797))
    return p


def workflow():
    p = Pic(1600, 400)
    steps = [("Enrol", ["The seal gives its", "signing key away", "once, over USB."]), ("Seal", ["Press the button,", "close the lid.", "Record 0."]),
             ("On the way", ["Every event is", "signed, and every 5", "minutes a heartbeat."]), ("Hand over", ["The seal signs", "who takes the box,", "with ECDSA."]),
             ("Check", ["Verdict on the", "website. The 6", "digits must match."]), ("Open", ["With a code from", "the Authenticator", "app on a phone."]),
             ("Switch off", ["With a token that", "works only once."])]
    for i, (t, l) in enumerate(steps):
        x = 34 + i * 222
        p.tent(x, 40, i + 1, 92, 108)
        if i < 6:
            p.arrow([(x + 108, 96), (x + 208, 96)])
        p.text(x, 200, t, 27, 780)
        for j, s in enumerate(l):
            p.text(x, 236 + j * 29, s, 21)
    p.arrow([(34 + 3 * 222 + 46, 34), (34 + 3 * 222 + 46, 16), (34 + 2 * 222 + 46, 16), (34 + 2 * 222 + 46, 34)])
    p.text(34 + 2 * 222, 350, "3 and 4 repeat with every courier.", 21, 600)
    return p


def firmware_flow():
    p = Pic(1600, 860)
    p.group(30, 20, 1540, 206, "Start")
    b = [("Power on", ["find the boards,", "open the log"], 220), ("First start?", ["read 1,024 random bytes,", "test them, make two keys"], 300), ("Load", ["the keys and the end", "of the chain"], 260),
         ("Was it watching?", ["then sign POWER LOSS:", "the state is TAMPERED"], 300)]
    x = 60
    for i, (t, l, w) in enumerate(b):
        p.box(x, 82, w, 118, t, l, YELLOW if i == 3 else "#fff", center=True)
        if i < 3:
            p.arrow([(x + w, 141), (x + w + 64, 141)])
        x += w + 66
    p.arrow([(800, 226), (800, 262)])
    p.group(30, 266, 1540, 334, "Processor core 1: the seal")
    p.box(60, 330, 330, 176, "Look at the sensors", ["motion, 100 times a second", "lid switch, every round", "light, 5 times a second", "temperature, every 10 s"])
    p.box(60, 524, 330, 56, "Heartbeat, every 5 min")
    p.box(446, 330, 260, 88, "Something happened", ["what, and how strong?"], center=True)
    p.box(446, 440, 260, 140, "Somebody asks", ["button, USB cable,", "Bluetooth"], center=True)
    p.arrow([(390, 374), (444, 374)])
    p.arrow([(390, 552), (418, 552), (418, 429), (738, 429), (738, 452), (770, 452)])
    p.arrow([(706, 374), (738, 374), (738, 424)])
    p.arrow([(706, 510), (738, 510), (738, 462)])
    p.box(772, 392, 190, 120, "Record", ["number, time,", "values, last tag"], center=True)
    p.box(1026, 392, 190, 120, "Sign", ["HMAC-SHA256"], YELLOW, center=True)
    p.box(1280, 392, 262, 120, "Write to flash", ["then the new end", "of the chain"], center=True)
    p.arrow([(962, 452), (1024, 452)])
    p.arrow([(1216, 452), (1278, 452)])
    p.arrow([(1411, 512), (1411, 696)])
    p.text(1394, 628, "number of finished records", 20, 600, anchor="end")
    p.group(30, 640, 1540, 200, "Processor core 0: the network")
    p.box(1130, 700, 412, 116, "Send new records", ["from the log, also those that", "were written without Wi-Fi"], center=True)
    p.box(690, 700, 376, 116, "Send again from record n", ["if the control room asks.", "It can't ask for anything else."], center=True)
    p.box(60, 700, 566, 116, "Keep Wi-Fi and the message broker connected", ["If they don't answer, only this side waits.", "The seal goes on watching."], center=True)
    p.arrow([(1130, 758), (1068, 758)])
    return p


def record_flow():
    p = Pic(1600, 700)
    cols = [("seal", 4, "#d5e0fb"), ("number", 4, "#fde68f"), ("time", 4, "#cdeedd"), ("event", 1, "#fdcdc9"), ("4 values", 8, "#e2d8fb"), ("tag of the record before", 32, "#dfe3ea")]

    def rec(y, n, what, vals, tag, prev):
        p.text(34, y - 16, f"Record {n}: {what}", 25, 780)
        x = 34
        for (name, b, c), v in zip(cols, vals):
            w = {1: 92, 4: 138, 8: 196, 32: 372}[b]
            p.o.append(f'<rect x="{x}" y="{y}" width="{w - 5}" height="92" fill="{c}"/>')
            p.text(x + (w - 5) / 2, y + 34, name, 19, 560, anchor="middle")
            p.text(x + (w - 5) / 2, y + 68, v, 21, 600, anchor="middle", mono=True)
            x += w
        p.text(34, y + 122, "53 bytes", 20, 450)
        p.arrow([(x + 2, y + 46), (x + 52, y + 46)])
        p.box(x + 54, y - 8, 196, 108, "HMAC", ["with the seal's", "secret key"], YELLOW, center=True)
        p.arrow([(x + 250, y + 46), (x + 296, y + 46)])
        p.box(x + 298, y - 8, 178, 108, "Tag", ["32 bytes"], center=True)
        p.text(x + 387, y + 128, tag, 20, 600, anchor="middle", mono=True)
        return x
    x = rec(70, 41, "knock", ["5ea15e05", "41", "10:42:07", "02", "3920  15", "9c1f…  (from 40)"], "7d04a1…", None)
    rec(350, 42, "lid opened", ["5ea15e05", "42", "10:42:31", "09", "1  0", "7d04a1…"], "c86e30…", None)
    p.arrow([(x + 387, 212), (x + 387, 268), (920, 268), (920, 346)], "goes into the next record", (1180, 275))
    p.text(34, 560, "Change one bit of record 41, and its tag no longer fits. Take record 41 out, and record 42 points at a tag that isn't there.", 23, 600)
    p.text(34, 604, "After every record, the screen shows 6 digits made from the newest tag. At a hand-over, ECDSA P-256 signs the newest tag,", 23)
    p.text(34, 638, "and with it everything before.", 23)
    return p


def verifier_flow():
    p = Pic(1600, 640)
    rows = [("Is a tag wrong, a number missing, a link broken,", "or a hand-over signature invalid?", "LOG FORGED", RED, "#fff", RED),
            ("Was the box opened without permission? Did the seal lose", "power, or say nothing for more than 7.5 minutes?", "TAMPERED", "#fff", RED, RED),
            ("Was it knocked, dropped or tipped, too warm or too cold?", "Wrong opening codes, or the clock moved?", "ALERT", YELLOW, "#000", "#000"),
            ("None of these", None, "INTACT", "#fff", GREEN, GREEN)]
    for i, (a, b, v, fill, col, st) in enumerate(rows):
        y = 26 + i * 154
        p.o.append(f'<rect x="34" y="{y}" width="900" height="{112 if b else 84}" fill="#fff" stroke="#000" stroke-width="2.5"/>')
        p.text(60, y + (48 if b else 52), a, 27, 650)
        if b:
            p.text(60, y + 84, b, 27, 650)
        h = 112 if b else 84
        p.arrow([(934, y + h / 2), (1118, y + h / 2)], "yes" if b else None, (1020, y + h / 2 + 7))
        p.o.append(f'<rect x="1122" y="{y + h / 2 - 40}" width="440" height="80" fill="{fill}" stroke="{st}" stroke-width="5"/>')
        p.text(1342, y + h / 2 + 15, v, 43, 850, col, "middle")
        if i < 3:
            p.arrow([(140, y + h), (140, y + 152)], "no", (186, y + h + 28))
    return p


def circuit():
    p = Pic(1600, 1560)
    K, PURPLE, ORANGE = "#000", "#8e44c8", "#f07d1a"

    def wire(pts, c, dash=False):
        p.o.append('<path d="M' + " L".join(f"{x} {y}" for x, y in pts) + f'" fill="none" stroke="{c}" stroke-width="5" stroke-linejoin="round"' + (' stroke-dasharray="9 8"' if dash else '') + '/>')

    def dot(x, y, c):
        p.o.append(f'<circle cx="{x}" cy="{y}" r="7.5" fill="{c}"/>')

    def ground(x, y):
        wire([(x, y), (x, y + 20)], K)
        for i, w in enumerate((22, 14, 6)):
            wire([(x - w, y + 22 + 10 * i), (x + w, y + 22 + 10 * i)], K)

    def pin(x, y, name, anchor, c):
        dot(x, y, c)
        p.text(x + (18 if anchor == "start" else -18), y + 7, name, 21, 650, anchor=anchor)
    bus = {"3V3": (905, RED), "GND": (955, K), "SDA": (1005, BLUE), "SCL": (1055, "#e0a800")}
    mods = [("Motion", "MPU6050 (GY-521)", "0x69", ["VCC", "GND", "SDA", "SCL", "AD0"], None),
            ("Temperature", "BMP180 (GY-68)", "0x77", ["VIN", "GND", "SDA", "SCL"], None), ("Light", "APDS9960", "0x39", ["VCC", "GND", "SDA", "SCL"], None),
            ("Or: screen, 4 pins", "OLED SSD1306", "0x3C", ["VCC", "GND", "SDA", "SCL"], True), ("Clock, not needed", "DS3231", "0x68", ["VCC", "GND", "SDA", "SCL"], True)]
    y, ends = 40, {}
    p.o.append("<g id='bus'></g>")
    boxes = []
    for name, chip, addr, pins, dash in mods:
        h = 38 * len(pins) + 30
        boxes.append((y, h, name, chip, addr, pins, dash))
        for i, q in enumerate(pins):
            net = ["3V3", "GND", "SDA", "SCL", "3V3"][i]
            yy = y + 34 + 38 * i
            wire([(bus[net][0], yy), (1140, yy)], bus[net][1], dash)
            ends[net] = max(ends.get(net, 0), yy if not dash else 0)
        y += h + 20
    at = {"3V3": 93, "GND": 131, "SDA": 207, "SCL": 270}
    for n, (x, c) in bus.items():
        first = 40 + 34 + 38 * ["3V3", "GND", "SDA", "SCL"].index(n)
        wire([(x, min(first, at[n])), (x, ends[n])], c)
        last = boxes[-1][0] + 34 + 38 * ["3V3", "GND", "SDA", "SCL"].index(n)
        wire([(x, ends[n]), (x, last)], c, True)
        wire([(840, at[n]), (x, at[n])], c)
        dot(x, at[n], c)
    for y0, h, name, chip, addr, pins, dash in boxes:
        p.o.append(f'<rect x="1140" y="{y0}" width="420" height="{h}" fill="{"#fff" if dash else TINT}" stroke="#000" stroke-width="2.5"' + (' stroke-dasharray="8 8"' if dash else '') + '/>')
        p.text(1262, y0 + h / 2 - 18, name, 25, 780)
        p.text(1262, y0 + h / 2 + 12, chip, 21)
        p.text(1262, y0 + h / 2 + 42, "I²C address " + addr, 21)
        for i, q in enumerate(pins):
            net = ["3V3", "GND", "SDA", "SCL", "3V3"][i]
            yy = y0 + 34 + 38 * i
            if not dash:
                dot(bus[net][0], yy, bus[net][1])
            pin(1140, yy, q, "start", bus[net][1])
    p.o.append('<rect x="560" y="40" width="280" height="972" fill="#000"/>')
    p.text(700, 466, "ESP32", 44, 850, "#fff", "middle")
    p.text(700, 502, "38 pins, ESP-WROOM-32", 21, 450, "#fff", "middle")
    p.text(700, 690, "BOOT button: seal it", 21, 450, "#fff", "middle")
    for n, yy in at.items():
        dot(840, yy, bus[n][1])
        p.text(824, yy + 7, {"SDA": "GPIO 21  SDA", "SCL": "GPIO 22  SCL"}.get(n, n), 21, 650, "#fff", "end")

    def part(y0, h, name, sub):
        p.o.append(f'<rect x="40" y="{y0}" width="330" height="{h}" fill="{TINT}" stroke="#000" stroke-width="2.5"/>')
        p.text(60, y0 + 42, name, 25, 780)
        for i, l in enumerate(sub):
            p.text(60, y0 + 74 + 28 * i, l, 20)

    def sig(yy, name, c):
        wire([(370, yy), (560, yy)], c)
        dot(560, yy, c)
        p.text(578, yy + 7, name, 21, 650, "#fff")
    part(40, 150, "Lid switch", ["KW10, KW12", "pin NC stays free"])
    pin(370, 82, "NO", "end", "#0a8a4a"); sig(82, "GPIO 33", "#0a8a4a"); dot(370, 82, "#0a8a4a")
    pin(370, 152, "COM", "end", K); wire([(370, 152), (430, 152)], K); ground(430, 152)
    part(270, 190, "Buzzer module", ["active"])
    pin(370, 312, "VCC", "end", RED); wire([(370, 312), (430, 312)], RED); p.text(440, 319, "3V3", 21, 650, RED)
    pin(370, 366, "I/O", "end", PURPLE); sig(366, "GPIO 25", PURPLE); dot(370, 366, PURPLE)
    pin(370, 420, "GND", "end", K); wire([(370, 420), (430, 420)], K); ground(430, 420)
    p.o.append(f'<rect x="250" y="560" width="120" height="56" fill="{TINT}" stroke="#000" stroke-width="2.5"/>')
    p.text(310, 596, "220 Ω", 22, 700, anchor="middle"); sig(588, "GPIO 2", ORANGE); dot(370, 588, ORANGE)
    p.o.append(f'<rect x="100" y="560" width="96" height="56" fill="{TINT}" stroke="#000" stroke-width="2.5"/>')
    p.text(148, 596, "LED", 22, 700, anchor="middle"); wire([(196, 588), (250, 588)], ORANGE)
    wire([(100, 588), (62, 588), (62, 616)], K); ground(62, 616)
    p.text(196, 546, "long leg", 19, 450, anchor="middle"); p.text(100, 646, "short leg", 19)
    part(700, 296, "Screen, 7 pins", ["OLED SSD1306", "SPI"])
    pin(370, 734, "VCC", "end", RED); wire([(370, 734), (430, 734)], RED); p.text(440, 741, "3V3", 21, 650, RED)
    for i, (q, g, c) in enumerate([("D0", 19, "#0f8f9c"), ("D1", 18, "#d6408f"), ("RES", 17, "#8a5a2b"), ("DC", 16, "#74818f"), ("CS", 4, "#6aa51e")]):
        yy = 772 + 38 * i
        pin(370, yy, q, "end", c); sig(yy, f"GPIO {g}", c); dot(370, yy, c)
    pin(370, 962, "GND", "end", K); wire([(370, 962), (430, 962)], K); ground(430, 962)
    p.text(40, 1062, "All boards get 3.3 V, never 5 V. AD0 to 3.3 V moves the MPU6050 to 0x69.", 22, 600)
    p.text(40, 1094, "Use one screen: with 7 pins (left) or with 4 pins (right).", 22, 600)

    top = 1160
    p.o.append(f'<path d="M40 {top}H1560" stroke="#000" stroke-width="3"/>')
    p.text(40, top + 46, "Battery supply: add it last, together with the lab", 27, 800)
    ry, by = top + 128, top + 262
    chain = [(40, 170, "Battery", ["Li-Po 3.7 V", "1000 mAh"]), (272, 120, "Fuse", ["1.1 A,", "resets"]), (454, 250, "Charger", ["TP4056 with protection", "R3 changed to 2.4 kΩ,", "so it charges at 0.5 A"]),
             (782, 140, "Switch", ["KCD11"]), (1000, 220, "Booster", ["MT3608, set to 5.0 V", "before you connect it"]), (1330, 230, "ESP32", ["pins 5V and GND"])]
    for (x, w, t, l), (x2, *_) in zip(chain, chain[1:]):
        wire([(x + w, ry), (x2, ry)], RED)
    wire([(210, by), (454, by)], K); wire([(704, by), (1000, by)], K); wire([(1220, by), (1330, by)], K)
    for x, w, t, l in chain:
        small = t in ("Fuse", "Switch")
        h = 96 if small else 210
        p.o.append(f'<rect x="{x}" y="{ry - (48 if small else 38)}" width="{w}" height="{h}" fill="{"#000" if t == "ESP32" else TINT}" stroke="#000" stroke-width="2.5"/>')
        c = "#fff" if t == "ESP32" else "#000"
        yy = ry - 12 if small else ry + 36
        p.text(x + w / 2, yy, t, 25, 780, c, "middle")
        for i, s in enumerate(l):
            p.text(x + w / 2, yy + 28 + 26 * i, s, 19 if len(s) > 18 or small else 20, 450, c, "middle")
    for x, yy, s in [(222, ry - 12, "+"), (222, by - 12, "−"), (466, ry - 10, "B+"), (466, by + 4, "B−"), (692, ry - 10, "OUT+"), (692, by + 4, "OUT−"), (1012, ry - 10, "VIN+"), (1012, by + 4, "VIN−"), (1208, ry - 10, "VOUT+"), (1208, by + 4, "VOUT−")]:
        p.text(x, yy, s, 19, 700, anchor="end" if s.startswith(("OUT", "VOUT")) else "start")
    return p


async def main(names):
    from playwright.async_api import async_playwright
    font = (ROOT / "site/vendor/fonts").as_uri()
    async with async_playwright() as pw:
        b = await pw.chromium.launch(channel="chrome", args=["--no-sandbox", "--allow-file-access-from-files"])
        for n in names:
            pic = globals()[n.replace("-", "_")]()
            tmp = ROOT / f"docs/diagrams/.{n}.html"
            tmp.write_text(f'<!doctype html><meta charset="utf-8"><style>@font-face{{font-family:A;src:url({font}/archivo.woff2);font-weight:100 900;font-stretch:62% 125%}}'
                           f'@font-face{{font-family:AM;src:url({font}/atkinson-mono.woff2);font-weight:200 800}}body{{margin:0}}svg{{display:block;font-family:A}}</style>' + pic.svg())
            pg = await b.new_page(viewport={"width": pic.w, "height": pic.h})
            await pg.goto(tmp.as_uri())
            await pg.evaluate("document.fonts.ready")
            await pg.wait_for_timeout(150)
            await pg.screenshot(path=str(ROOT / f"sealsense-{n}.png"))
            tmp.unlink()
            print(f"sealsense-{n}.png")
        await b.close()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:] or ["architecture", "workflow", "firmware-flow", "record-flow", "verifier-flow", "circuit"]))
