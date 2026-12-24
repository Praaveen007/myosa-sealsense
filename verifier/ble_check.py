"""
ble_check.py - check a seal over Bluetooth Low Energy (no cable, no Wi-Fi)

  python ble_check.py                                  # is it the genuine, enrolled seal?
  python ble_check.py --handover "Officer A, ID 1042"  # sign who takes the box over
  python ble_check.py --log                            # read the whole log and verify it

The laptop sends a random 16-byte challenge. Only the enrolled seal can answer
with HMAC(K, chain head | challenge). Every request is one letter plus data; the
seal signals when its answer is ready, and the answer starts with the same
letter and 1 for yes or 0 for no (see serviceBle() in sealsense.ino).
"""
import argparse
import asyncio
import json
import os
import struct

import sealsense_core as core

SVC = "5ea15e00-0000-4c3e-9b6a-5ea15e5e0000"
STAT = "5ea15e00-0001-4c3e-9b6a-5ea15e5e0000"
CHAL = "5ea15e00-0002-4c3e-9b6a-5ea15e5e0000"
RESP = "5ea15e00-0003-4c3e-9b6a-5ea15e5e0000"
CMD = "5ea15e00-0004-4c3e-9b6a-5ea15e5e0000"
HERE = os.path.dirname(os.path.abspath(__file__))


class Seal:
    """A connected seal. `client` is a bleak client, or a stand-in in the tests."""

    def __init__(self, client):
        self.c = client
        self.ready = asyncio.Queue()

    async def start(self):
        await self.c.start_notify(RESP, lambda *_: self.ready.put_nowait(True))

    async def status(self):
        state, dev, ctr, code, tag = (await self.c.read_gatt_char(STAT)).decode().split(",")[:5]
        return {"state": state, "dev": dev, "ctr": int(ctr), "code": code, "tag": bytes.fromhex(tag)}

    async def ask(self, data, to=CMD):
        await self.c.write_gatt_char(to, data, response=True)
        await asyncio.wait_for(self.ready.get(), 10)          # the notification only says "ready"
        return bytes(await self.c.read_gatt_char(RESP))       # the full answer needs a read

    async def prove(self, key, dev):
        challenge = os.urandom(16)
        a = await self.ask(challenge, CHAL)                   # 'Q' | 1 | ctr | mac | tag
        ctr = struct.unpack(">I", a[2:6])[0]
        return a[:2] == b"Q\x01" and a[6:38] == core.challenge_response(key, dev, ctr, a[38:70], challenge)

    async def handover(self, who):
        a = await self.ask(b"H" + (core.person_hash(who) if who else b""))   # 'H' | ok | ctr | r||s | tag
        if a[1] != 1:
            raise SystemExit("The seal refused. A hand-over can only be signed while it is armed.")
        return struct.unpack(">I", a[2:6])[0], a[6:70], a[70:102]

    async def log(self):
        lines, n = [], 0
        while True:
            a = await self.ask(b"R" + struct.pack(">IB", n, 5))              # five records at a time
            for i in range(a[1]):
                r = a[2 + i * 85:2 + (i + 1) * 85]
                lines.append("REC %s %s" % (r[:53].hex(), r[53:].hex()))
            n += a[1]
            if a[1] < 5:
                break
        k = 0
        while True:
            a = await self.ask(b"C" + struct.pack(">I", k))
            if a[1] != 1:
                break
            lines.append("CKPT %d %s" % (struct.unpack(">I", a[2:6])[0], a[6:70].hex()))
            k += 1
        return "\n".join(lines) + "\nEND\n"


async def run(client, a, name="seal"):
    seal = Seal(client)
    await seal.start()
    st = await seal.status()
    dev = int(st["dev"], 16)
    print("%s  state %s  record #%d  OLED code %s" % (name, st["state"], st["ctr"], st["code"]))
    devices = json.load(open(a.devices)) if os.path.exists(a.devices) else {}
    if st["dev"] not in devices:
        raise SystemExit("Seal %s is not enrolled here. Run enrol.py first." % st["dev"])
    info = devices[st["dev"]]
    key = bytes.fromhex(info["hmac_key"])

    genuine = await seal.prove(key, dev)
    print("challenge and answer: %s" % ("GENUINE seal" if genuine else "FAILED, this is not the enrolled seal"))
    if not genuine:
        return False
    ok = core.check_code(key, dev, st["ctr"], st["tag"]) == st["code"]
    print("check code: %s" % ("matches" if ok else "DOES NOT MATCH"))
    if a.handover is not None:
        ctr, sig, tag = await seal.handover(a.handover)
        good = core.ecdsa_verify(info["pubkey"], core.checkpoint_digest(dev, ctr, tag), sig)
        print("ECDSA hand-over signature at #%d: %s" % (ctr, "valid" if good else "INVALID"))
        ok = ok and good
    if a.log:
        from dump import report
        report("DEVICE %s\n" % st["dev"] + await seal.log(), a.devices)
    return ok


async def main(a):
    from bleak import BleakClient, BleakScanner
    found = await BleakScanner.find_device_by_filter(lambda d, ad: SVC in ad.service_uuids, timeout=10)
    if not found:
        raise SystemExit("No SealSense found nearby.")
    async with BleakClient(found) as c:
        await run(c, a, found.name)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--handover", nargs="?", const="", metavar="WHO", help='name and ID of the person, e.g. "Officer A, ID 1042"')
    ap.add_argument("--log", action="store_true", help="read and verify the whole log")
    ap.add_argument("--devices", default=os.path.join(HERE, "devices.json"))
    asyncio.run(main(ap.parse_args()))
