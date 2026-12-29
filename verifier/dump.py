"""
dump.py - read the full signed log from a seal over USB and verify it

  python dump.py --port COM5               # saves trip_<device>.log and prints the verdict

Works with no network at all: the log is checked against devices.json.

Opening the USB port can restart the board, and an armed seal signs that as a
power loss. If the seal is still armed, read it over Bluetooth instead:
  python ble_check.py --log
"""
import argparse
import json
import os

import serial

import sealsense_core as core
from enrol import wake

HERE = os.path.dirname(os.path.abspath(__file__))


def report(text, devices_file):
    """Save and check a log. Used by dump.py and ble_check.py."""
    recs, ckpts = core.parse_dump(text)
    if not recs:
        raise SystemExit("The log is empty: this seal has not been armed yet.")
    dev_id = "%08x" % recs[0].dev
    out = "trip_%s.log" % dev_id
    with open(out, "w") as f:
        f.write(text)
    print("saved %s: %d records, %d hand-over signatures" % (out, len(recs), len(ckpts)))
    devices = json.load(open(devices_file)) if os.path.exists(devices_file) else {}
    if dev_id not in devices:
        raise SystemExit("Seal %s is not in %s, so its log can't be checked. Run enrol.py first." % (dev_id, devices_file))
    rep = core.verify_log(devices[dev_id], recs, ckpts)
    print("VERDICT: %s   (OLED code should read %s)" % (rep.verdict, rep.code))
    for i, (a, b, v) in enumerate(rep.earlier):
        print("  earlier trip %d, #%d to #%d: %s" % (i + 1, a, b, v))
    for lvl, msg in rep.issues:
        print("  [%s] %s" % (lvl, msg))
    return rep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True)
    ap.add_argument("--devices", default=os.path.join(HERE, "devices.json"))
    a = ap.parse_args()
    lines = []
    with serial.serial_for_url(a.port, 115200, timeout=3) as p:
        wake(p)
        p.write(b"DUMP\n")
        while True:
            line = p.readline().decode(errors="replace").strip()
            if not line:
                raise SystemExit("timed out while reading the log")
            if line == "END":
                break
            if line.startswith(("DEVICE", "REC", "CKPT")):
                lines.append(line)
    report("\n".join(lines) + "\nEND\n", a.devices)


if __name__ == "__main__":
    main()
