"""
enrol.py - register a SealSense board with the verifier (once, over USB)

  python enrol.py --port COM5          (Windows)
  python enrol.py --port /dev/ttyUSB0  (Linux)

Sets the seal's clock, reads its device ID, ECDSA public key and (the first
time only) its HMAC key, and stores them in devices.json. Do this in a trusted
place, before the seal is armed. The website does the same under "Build it".
"""
import argparse
import json
import os
import re
import time

import serial

import sealsense_core as core

HERE = os.path.dirname(os.path.abspath(__file__))
DEVICES = os.path.join(HERE, "devices.json")


def wake(port):
    """Opening the port restarts most boards. While a board starts, only listen.
    The very first start takes longer, because the seal makes its keys."""
    now = time.time()
    starting = False
    while time.time() < now + (45 if starting else 3):
        line = port.readline().decode(errors="replace").strip()
        if "ready, device" in line:
            return
        if re.match(r"rst:0x|configsip|entry 0x|SealSense \S+ starts", line):
            starting = True
    ask(port, "STATUS", "STATUS")


def ask(port, cmd, until, timeout=16, again=4):
    """Send a command, a few times if need be, until the seal answers."""
    end, resend = time.time() + timeout, 0
    while time.time() < end:
        if time.time() > resend:
            port.write((cmd + "\n").encode())
            resend = time.time() + again
        line = port.readline().decode(errors="replace").strip()
        if line.startswith(until):
            return line[len(until):].strip()
        if "refused" in line:
            raise SystemExit("The seal says: " + line)
    raise SystemExit("No answer to %s. Is the seal connected, and is the Serial Monitor closed?" % cmd.split()[0])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True)
    ap.add_argument("--devices", default=DEVICES, help="where to keep the keys (default: devices.json next to this file)")
    ap.add_argument("--phone", action="store_true", help="also print the secret for Google Authenticator")
    a = ap.parse_args()
    with serial.serial_for_url(a.port, 115200, timeout=1) as p:
        wake(p)
        ask(p, "TIME %d" % int(time.time()), "OK")
        info = json.loads(ask(p, "ENROL", "ENROL"))

    devices = json.load(open(a.devices)) if os.path.exists(a.devices) else {}
    old = devices.get(info["device"], {})
    if info.get("hmac_key") is None:
        if not old.get("hmac_key"):
            raise SystemExit("This seal was enrolled before and will not reveal its key again.\n"
                             "Use the devices.json from that enrolment, or send FACTORY to the seal "
                             "(new keys, log wiped) and enrol again.")
        info["hmac_key"] = old["hmac_key"]
    devices[info["device"]] = info
    with open(a.devices, "w") as f:
        json.dump(devices, f, indent=2)
    print("enrolled seal %s\n  ECDSA public key %s..." % (info["device"], info["pubkey"][:24]))
    print("Keep devices.json private: it holds the seal's HMAC key.")
    if a.phone:
        link = core.authenticator_link(bytes.fromhex(info["hmac_key"]), int(info["device"], 16))
        print("\nGoogle Authenticator > + > Enter a setup key > time based:\n  %s" % link.split("secret=")[1].split("&")[0])


if __name__ == "__main__":
    main()
