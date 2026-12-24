"""
simulate_seal.py - generate a realistic signed SealSense log without hardware

Writes the same record format, HMAC chain and ECDSA hand-over signatures as the
firmware, so the dashboard and the attack demo can be tried without a board.

  python simulate_seal.py                  # writes demo_device.json + demo_trip.log
  python simulate_seal.py --tamper         # includes an unauthorised opening
"""
import argparse
import json
import os
import struct
import time

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.hazmat.primitives.asymmetric import ec, utils

import sealsense_core as core

EV = {v: k for k, v in core.EVENTS.items()}


class SimSeal:
    def __init__(self, dev=0x5EA15E05):
        self.dev = dev
        self.key = os.urandom(32)
        self.ec = ec.generate_private_key(ec.SECP256R1())
        self.ctr = 0
        self.tag = bytes(32)
        self.lines = []

    def device_json(self):
        pub = self.ec.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        return {"device": "%08x" % self.dev, "hmac_key": self.key.hex(), "pubkey": pub.hex()}

    def log(self, t, event, v=(0, 0, 0, 0)):
        rec = struct.pack(">IIIB4h", self.dev, self.ctr, t, EV[event], *v) + self.tag
        tag = core.record_tag(self.key, rec)
        self.lines.append("REC %s %s" % (rec.hex(), tag.hex()))
        self.ctr += 1
        self.tag = tag

    def handover(self, t, who=""):
        self.log(t, "HANDOVER", struct.unpack(">4h", core.person_hash(who)) if who else (0, 0, 0, 0))
        dig = core.checkpoint_digest(self.dev, self.ctr - 1, self.tag)
        der = self.ec.sign(dig, ec.ECDSA(utils.Prehashed(hashes.SHA256())))
        r, s = utils.decode_dss_signature(der)
        self.lines.append("CKPT %d %s" % (self.ctr - 1, (r.to_bytes(32, "big") + s.to_bytes(32, "big")).hex()))


def trip(seal: SimSeal, start: int, tamper: bool):
    t = start
    seal.log(t, "ARMED", (2, -5, 979, 450))
    for i in range(1, 13):                                   # one hour of heartbeats
        t += 300
        seal.log(t, "HEARTBEAT", (981, 12, 460 + i, 0))
        if i == 3:
            seal.log(t + 41, "SHOCK", (3920, 15, 470, 0))
        if i == 5:
            seal.log(t + 12, "DROP", (180, 16, 6100, 0))     # 180 ms free fall = about 16 cm
        if i == 6:
            seal.handover(t + 30, "Courier B, ID 77")        # courier hand-over
        if i == 8 and tamper:
            seal.log(t + 77, "LID_LIGHT", (240, 5, 990, 0))  # opened, no authorisation
            seal.log(t + 78, "LID_SWITCH", (1, 0, 0, 0))
        if i == 10:
            seal.log(t + 5, "TEMP_HIGH", (912, 800, 10094, 0))
        if i == 11:
            seal.log(t + 5, "TEMP_OK", (765, 800, 10093, 0))
    t += 60
    seal.log(t, "AUTH_OPEN", (3, 120, 0, 0))                 # code from the receiver's phone
    seal.log(t + 20, "LID_LIGHT", (310, 5, 985, 1))
    seal.handover(t + 40, "Laboratory C, ID 12")
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tamper", action="store_true")
    ap.add_argument("--out", default="demo_trip.log")
    ap.add_argument("--device", default="demo_device.json")
    a = ap.parse_args()

    seal = SimSeal()
    trip(seal, int(time.time()) - 4 * 3600, a.tamper)
    with open(a.out, "w") as f:
        f.write("DEVICE %08x\n" % seal.dev + "\n".join(seal.lines) + "\nEND\n")
    devices = {}
    if os.path.exists("devices.json"):
        devices = json.load(open("devices.json"))
    d = seal.device_json()
    devices[d["device"]] = d
    json.dump(devices, open("devices.json", "w"), indent=2)
    json.dump(d, open(a.device, "w"), indent=2)
    print("wrote %s (%d records) and registered device %s in devices.json" % (a.out, seal.ctr, d["device"]))


if __name__ == "__main__":
    main()
