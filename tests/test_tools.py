"""
test_tools.py - the Bluetooth check and the dashboard, without radio or board

Run from the repo root:  python tests/test_tools.py
A stand-in seal answers with the same bytes as serviceBle() in sealsense.ino.
"""
import argparse
import asyncio
import io
import json
import os
import struct
import sys
import tempfile
import contextlib

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "verifier"))
import sealsense_core as core          # noqa: E402
import simulate_seal                   # noqa: E402
import ble_check                       # noqa: E402

fails = 0


def check(name, ok):
    global fails
    print(("ok   " if ok else "FAIL ") + name)
    fails += not ok


class FakeClient:
    """Stands in for a bleak client."""

    def __init__(self, seal, key=None):
        self.s, self.key, self.answer = seal, key or seal.key, b""
        self.recs = [tuple(map(bytes.fromhex, l.split()[1:])) for l in seal.lines if l.startswith("REC")]
        self.sigs = [(int(l.split()[1]), bytes.fromhex(l.split()[2])) for l in seal.lines if l.startswith("CKPT")]

    async def start_notify(self, uuid, fn):
        self.ready = fn

    async def read_gatt_char(self, uuid):
        if uuid == ble_check.STAT:
            c = self.s.ctr - 1
            return ("ALERT,%08x,%d,%s,%s,450,1012,100,0,0,1767225600" % (self.s.dev, c, core.check_code(self.s.key, self.s.dev, c, self.s.tag), self.s.tag.hex())).encode()
        return self.answer

    async def write_gatt_char(self, uuid, data, response=True):
        c, tag = self.s.ctr - 1, self.s.tag
        if uuid == ble_check.CHAL:
            self.answer = b"Q\x01" + struct.pack(">I", c) + core.challenge_response(self.key, self.s.dev, c, tag, data) + tag
        elif data[:1] == b"R":
            n, want = struct.unpack(">IB", data[1:])
            got = self.recs[n:n + min(want, 5)]
            self.answer = b"R" + bytes([len(got)]) + b"".join(r + t for r, t in got)
        elif data[:1] == b"C":
            k = struct.unpack(">I", data[1:])[0]
            self.answer = b"C\x01" + struct.pack(">I", self.sigs[k][0]) + self.sigs[k][1] if k < len(self.sigs) else b"C\x00"
        elif data[:1] == b"H":
            self.s.log(self.s.now, "HANDOVER", struct.unpack(">4h", data[1:]) if len(data) == 9 else (0, 0, 0, 0))
            from cryptography.hazmat.primitives import hashes
            from cryptography.hazmat.primitives.asymmetric import ec, utils
            r, s = utils.decode_dss_signature(self.s.ec.sign(core.checkpoint_digest(self.s.dev, self.s.ctr - 1, self.s.tag), ec.ECDSA(utils.Prehashed(hashes.SHA256()))))
            sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
            self.recs.append(tuple(map(bytes.fromhex, self.s.lines[-1].split()[1:])))
            self.s.lines.append("CKPT %d %s" % (self.s.ctr - 1, sig.hex()))
            self.sigs.append((self.s.ctr - 1, sig))
            self.answer = b"H\x01" + struct.pack(">I", self.s.ctr - 1) + sig + self.s.tag
        self.ready(None, self.answer[:20])


def ble(seal, devices, key=None, **kw):
    a = argparse.Namespace(handover=None, log=False, devices=devices)
    a.__dict__.update(kw)
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        good = asyncio.run(ble_check.run(FakeClient(seal, key), a))
    return good, out.getvalue()


with tempfile.TemporaryDirectory() as tmp:
    here = os.getcwd()
    os.chdir(tmp)
    try:
        seal = simulate_seal.SimSeal()
        seal.now = simulate_seal.trip(seal, 1767225600, tamper=False) + 60
        d = seal.device_json()
        dev = os.path.join(tmp, "devices.json")
        json.dump({d["device"]: d}, open(dev, "w"))

        good, text = ble(seal, dev)
        check("Bluetooth: the enrolled seal is genuine and its code matches", good and "GENUINE" in text and "matches" in text)
        good, text = ble(seal, dev, key=os.urandom(32))
        check("Bluetooth: a copy without the key is found out", not good and "FAILED" in text)
        good, text = ble(seal, dev, handover="Officer A, ID 1042")
        check("Bluetooth: hand-over to a named person is signed", good and "valid" in text and "INVALID" not in text)
        good, text = ble(seal, dev, log=True)
        check("Bluetooth: the whole log arrives and verifies", "VERDICT: ALERT" in text and "%d records, 3 hand-over" % seal.ctr in text)

        import app
        app.DEVICES, app.LOGS = dev, os.path.join(tmp, "logs")
        os.makedirs(app.LOGS)
        rec = [l.split() for l in seal.lines if l.startswith("REC")]
        sig = [l.split() for l in seal.lines if l.startswith("CKPT")]
        check("dashboard: genuine radio messages are stored, in any order, once", all(app.store(d["device"], "rec", {"rec": r[1], "tag": r[2]}) for r in rec[::-1] + rec[:3]) and
              all(app.store(d["device"], "ckpt", {"ctr": int(c[1]), "sig": c[2]}) for c in sig) and len(app.live_records(d["device"])[0]) == len(rec))
        fake = bytearray.fromhex(rec[3][1]); fake[14] ^= 1
        check("dashboard: a record with a wrong signature is not stored", not app.store(d["device"], "rec", {"rec": fake.hex(), "tag": rec[3][2]}))
        check("dashboard: a message for an unknown seal is not stored", not app.store("00000001", "rec", {"rec": rec[0][1], "tag": rec[0][2]}))
        page = app.app.test_client().get("/device/" + d["device"]).data.decode()
        check("dashboard: shows the verdict, the timeline and the tokens", ">ALERT<" in page and "HANDOVER" in page and "DISARM " in page)
        cut = "\n".join(l for l in seal.lines[:-6]) + "\n"
        page = app.app.test_client().post("/upload", data={"log": (io.BytesIO(cut.encode()), "cut.log")}).data.decode()
        check("dashboard: an uploaded log that ends too early is LOG FORGED", ">LOG FORGED<" in page)
    finally:
        os.chdir(here)

print("\n%s" % ("all tool tests passed" if not fails else "%d FAILED" % fails))
sys.exit(1 if fails else 0)
