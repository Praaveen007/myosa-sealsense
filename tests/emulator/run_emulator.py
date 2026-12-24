"""
run_emulator.py - run the real SealSense firmware binary in Espressif's ESP32
emulator (QEMU) and check what it signs with the Python verifier.

The binary is the same firmware, compiled by the ESP32 compiler, with the
radio off and the sensor readings typed in over serial (SEAL_EMULATOR in
config.h). Key generation, SHA-256/HMAC, ECDSA, LittleFS, NVS, the hash chain
and all serial commands are the real thing.

  python tests/emulator/run_emulator.py --qemu <qemu-system-xtensa> --flash <merged.bin>
"""
import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "verifier"))
import sealsense_core as core  # noqa: E402

fails = 0


def check(name, ok, extra=""):
    global fails
    print(("ok   " if ok else "FAIL ") + name + (("  " + str(extra)) if extra != "" else ""))
    fails += not ok


class Seal:
    """The emulated board and its serial port."""

    def __init__(self, qemu, flash, port):
        self.args = [qemu, "-nographic", "-machine", "esp32", "-m", "4M",
                     "-drive", "file=%s,if=mtd,format=raw" % flash,
                     "-global", "driver=timer.esp32.timg,property=wdt_disable,value=true",
                     "-serial", "tcp:127.0.0.1:%d,server=on,wait=on" % port,
                     "-monitor", "none", "-net", "none"]
        self.port = port
        self.log = []
        self.start()

    def launch(self):
        self.p = subprocess.Popen(self.args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        time.sleep(0.5)

    def start(self):
        self.launch()
        self.connect()

    def connect(self):
        for _ in range(100):
            try:
                self.s = socket.create_connection(("127.0.0.1", self.port), timeout=5)
                break
            except OSError:
                time.sleep(0.1)
        self.s.settimeout(0.2)
        self.buf = b""

    def stop(self):
        self.p.kill()
        self.p.wait()
        self.s.close()

    def lines(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            try:
                d = self.s.recv(4096)
                if not d:
                    return
                self.buf += d
            except socket.timeout:
                pass
            while b"\n" in self.buf:
                l, self.buf = self.buf.split(b"\n", 1)
                l = l.decode(errors="replace").strip()
                self.log.append(l)
                yield l

    def wait(self, pattern, seconds=20):
        for l in self.lines(seconds):
            m = re.search(pattern, l)
            if m:
                return m
        return None

    def cmd(self, text, pattern=None, seconds=20):
        self.s.sendall((text + "\n").encode())
        return self.wait(pattern, seconds) if pattern else None

    def sensors(self, ax=0, ay=0, az=981, t=5.0, p=100900, lux=0, lid=0):
        self.cmd("SET %g %g %g %g %g %g %d" % (ax, ay, az, t, p, lux, lid))

    def dump(self):
        self.s.sendall(b"DUMP\n")
        out = []
        for l in self.lines(20):
            if l.startswith(("DEVICE", "REC", "CKPT")):
                out.append(l)
            if l == "END":
                break
        return core.parse_dump("\n".join(out))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--qemu", required=True)
    ap.add_argument("--flash", required=True)
    ap.add_argument("--port", type=int, default=5599)
    ap.add_argument("--save", help="write the final log and device file here")
    a = ap.parse_args()
    tmp = tempfile.mkdtemp()
    flash = os.path.join(tmp, "flash.bin")
    shutil.copy(a.flash, flash)
    seal = Seal(a.qemu, flash, a.port)
    try:
        m = seal.wait(r"ready, device ([0-9a-f]{8}), next record #(\d+), (\w+)", 60)
        check("firmware boots, makes its keys and reports ready", bool(m) and m[3] == "DISARMED", m and m[0])
        dev_id = m[1]
        check("clock can be set", bool(seal.cmd("TIME %d" % int(time.time()), "^OK")))
        info = json.loads(seal.cmd("ENROL", r"^ENROL (\{.*\})")[1])
        check("enrolment gives the public key and, once, the HMAC key",
              len(info["pubkey"]) == 130 and len(info["hmac_key"] or "") == 64)
        again = json.loads(seal.cmd("ENROL", r"^ENROL (\{.*\})")[1])
        check("second enrolment does not reveal the HMAC key again", again["hmac_key"] is None)

        # random numbers, as the website's noise picture reads them
        first = json.loads(seal.cmd("TRNG NEW", r"^TRNG (\{.*\})")[1])
        got = b""
        for _ in range(32):
            j = json.loads(seal.cmd("TRNG", r"^TRNG (\{.*\})")[1])
            got += bytes.fromhex(j["hex"])
        ones = sum(bin(x).count("1") for x in got) / len(got) / 8
        check("random bytes: 2,048 read, health tests pass, about half are ones",
              first["n"] == 64 and j["n"] == 64 * 33 and j["bad"] == 0 and 0.47 < ones < 0.53, "%.2f %% ones" % (ones * 100))
        check("  no two blocks are the same", len({got[i:i + 64] for i in range(0, len(got), 64)}) == 32)

        # temperature limits and the code for Google Authenticator
        check("temperature limits can be set", bool(seal.cmd("BAND 1.5 9", "^OK")) and
              json.loads(seal.cmd("CHECK", r"^CHECK (\{.*\})")[1])["band"] == [1.5, 9.0])
        check("  nonsense limits are refused", bool(seal.cmd("BAND 9 1", "refused")))
        secret = core.phone_secret(bytes.fromhex(info["hmac_key"]), int(dev_id, 16))
        check("an opening code is refused while not armed", bool(seal.cmd("OTP " + core.opening_code(secret, time.time()), "OTP not armed")))

        seal.sensors(lid=1, lux=200)
        time.sleep(0.5)
        check("button/ARM waits while the lid is open", bool(seal.cmd("ARM", "ARMING")) and
              seal.cmd("STATUS", r"^STATUS (\w+)")[1] == "ARMING")
        time.sleep(4)
        check("  still waiting after 4 s", seal.cmd("STATUS", r"^STATUS (\w+)")[1] == "ARMING")
        seal.sensors()
        check("  arms itself once the lid is closed and it is dark", bool(seal.wait(r"\[0\] ARMED", 15)))
        check("  enrolment is refused while armed", bool(seal.cmd("ENROL", "refused")))

        lat, lon = 115048000, 772384000                          # 11.5048 N, 77.2384 E
        check("location from the courier's phone is signed", bool(seal.cmd("LOC %d %d" % (lat, lon), "LOCATION")))
        check("a second one right after it is refused: nobody can flood the log", bool(seal.cmd("LOC %d %d" % (lat, lon), "LOC refused")))
        check("impossible location is refused", bool(seal.cmd("LOC 950000000 0", "LOC refused")))

        who = core.person_hash("Officer A, ID 1042")
        check("hand-over is signed with ECDSA", bool(seal.cmd("HANDOVER " + who.hex(), r"^CKPT 2 [0-9a-f]{128}")))

        seal.sensors(az=0); time.sleep(0.30)
        seal.sensors(az=4900); time.sleep(0.03)
        seal.sensors()
        m = seal.wait(r"DROP +REC ([0-9a-f]+) ([0-9a-f]+)", 40)
        r = core.Record.parse(bytes.fromhex(m[1]), bytes.fromhex(m[2])) if m else None
        check("0.3 s of free fall is a DROP with its height", bool(r) and 25 <= r.v[1] <= 75, r and r.describe())

        time.sleep(2.2)
        seal.sensors(ax=3900); time.sleep(0.05); seal.sensors()
        check("a knock is a SHOCK", bool(seal.wait(r"SHOCK +REC", 40)))
        seal.sensors(ax=850, az=490)
        check("tipping the box for 2 s is a TILT", bool(seal.wait(r"TILT +REC", 40)))
        seal.sensors()

        recs, ck = seal.dump()
        rep = core.verify_log(info, recs, ck)
        check("log so far: verdict ALERT, signature valid", rep.verdict == "ALERT" and rep.checkpoints == [(2, True)], rep.verdict)
        st = seal.cmd("STATUS", r"^STATUS (.*)")[1].split(",")
        check("OLED code equals the verifier's code", st[3] == core.check_code(bytes.fromhex(info["hmac_key"]), int(dev_id, 16), recs[-1].ctr, recs[-1].tag), st[3])

        bad = "00" * 32
        check("disarm with a wrong token is rejected", bool(seal.cmd("DISARM " + bad, "rejected")))
        # opening code from the phone: the same sum on both sides, nothing sent between them
        check("the clock of an armed seal can't be moved by an hour", bool(seal.cmd("TIME %d" % (int(time.time()) - 3600), "TIME refused")))
        check("  nor can its temperature limits", bool(seal.cmd("BAND 0 40", "refused")))
        check("a code from 5 minutes ago is refused", bool(seal.cmd("OTP " + core.opening_code(secret, time.time() - 300), "^OTP wrong")))
        seal.s.sendall(("OTP " + core.opening_code(secret, time.time()) + "\n").encode())
        m = seal.wait(r"AUTH OPEN +REC ([0-9a-f]+) ([0-9a-f]+)", 10)
        r = core.Record.parse(bytes.fromhex(m[1]), bytes.fromhex(m[2])) if m else None
        check("the code on the phone allows the opening", bool(r) and r.v[0] == 3 and bool(seal.wait("^OTP ok", 5)), r and r.describe())
        check("  the same code does not work twice", bool(seal.cmd("OTP " + core.opening_code(secret, time.time()), "^OTP wrong")))
        good = {core.opening_code(secret, time.time() + d) for d in (-60, -30, 0, 30, 60)}
        wrong = next(c for c in ("111111", "222222", "333333", "444444", "555555", "666666") if c not in good)
        check("  two more wrong ones are signed as WRONG CODE and start a pause",
              bool(seal.cmd("OTP " + wrong, "^OTP wrong")) and bool(seal.cmd("OTP " + wrong, "WRONG CODE")) and bool(seal.cmd("OTP " + wrong, "^OTP wait")))
        recs, ck = seal.dump()

        head = recs[-1]
        tok = core.command_token(bytes.fromhex(info["hmac_key"]), int(dev_id, 16), head.ctr, head.tag, "A").hex()
        check("authorised opening with the verifier's token", bool(seal.cmd("AUTH " + tok, "AUTH OPEN")))
        check("  the same token does not work twice", bool(seal.cmd("AUTH " + tok, "rejected")))
        seal.sensors(lux=300, lid=1)
        check("  opening inside the window is marked authorised", bool(seal.wait(r"LID SWITCH", 5)))
        time.sleep(1)
        check("  and the seal is not TAMPERED", seal.cmd("STATUS", r"^STATUS (\w+)")[1] == "ALERT")
        seal.sensors()

        n_before = len(seal.dump()[0])
        seal.stop(); time.sleep(0.5); seal.start()               # pull the battery, put it back
        m = seal.wait(r"\[(\d+)\] POWER LOSS", 60)
        check("cutting the power while armed is recorded", bool(m) and int(m[1]) == n_before, m and m[0][:20])
        check("  state after that is TAMPERED", seal.cmd("STATUS", r"^STATUS (\w+)")[1] == "TAMPERED")
        check("  an opening code needs the clock first", bool(seal.cmd("OTP 123456", "OTP clock not set")))
        check("  after a power cut the clock can be set again, and that is signed", bool(seal.cmd("TIME %d" % int(time.time()), "TIME SYNC")))
        n = json.loads(seal.cmd("CHECK", r"^CHECK (\{.*\})")[1])["room"]
        check("  the right time again changes nothing", bool(seal.cmd("TIME %d" % int(time.time()), "^OK")) and json.loads(seal.cmd("CHECK", r"^CHECK (\{.*\})")[1])["room"] == n)
        check("  a small correction is signed too, and a second one within the hour refused",
              bool(seal.cmd("TIME %d" % (int(time.time()) + 20), "TIME SYNC")) and bool(seal.cmd("TIME %d" % (int(time.time()) + 45), "TIME refused")))
        check("  the pause for wrong codes survives the power cut", bool(seal.cmd("OTP 123456", "^OTP wait")))
        check("  so do the temperature limits", json.loads(seal.cmd("CHECK", r"^CHECK (\{.*\})")[1])["band"] == [1.5, 9.0])
        seal.sensors(lux=250, lid=1)
        check("unauthorised opening is recorded", bool(seal.wait(r"LID (SWITCH|LIGHT)", 5)))
        time.sleep(1.5)

        recs, ck = seal.dump()
        rep = core.verify_log(info, recs, ck)
        check("final log: chain unbroken over the restart, verdict TAMPERED", rep.verdict == "TAMPERED" and rep.first_bad < 0,
              "%d records" % len(recs))
        if a.save:
            os.makedirs(a.save, exist_ok=True)
            with open(os.path.join(a.save, "emulator.log"), "w") as f:
                f.write("DEVICE %s\n" % dev_id + "".join("REC %s %s\n" % (r.raw.hex(), r.tag.hex()) for r in recs) +
                        "".join("CKPT %d %s\n" % (c, s.hex()) for c, s in ck.items()) + "END\n")
            json.dump(info, open(os.path.join(a.save, "emulator_device.json"), "w"))
        head = recs[-1]
        tok = core.command_token(bytes.fromhex(info["hmac_key"]), int(dev_id, 16), head.ctr, head.tag, "D").hex()
        check("disarm with a fresh token works", bool(seal.cmd("DISARM " + tok, "DISARMED")))
        m = seal.cmd("BENCH", r"^BENCH (\{.*\})", 120)
        check("BENCH runs (times in an emulator mean nothing)", bool(m))
        # the Python tools, talking to the same board through the emulated USB port
        seal.stop(); time.sleep(0.5)
        shutil.copy(a.flash, flash)                              # a new board, straight from the shop
        seal.launch()
        here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "verifier")
        dev = os.path.join(tmp, "devices.json")
        tool = lambda name: subprocess.run([sys.executable, os.path.join(here, name), "--port", "socket://127.0.0.1:%d" % seal.port, "--devices", dev],
                                           cwd=tmp, capture_output=True, text=True, timeout=120)
        r = tool("enrol.py")
        check("enrol.py registers a new seal", r.returncode == 0 and "enrolled seal" in r.stdout and len(json.load(open(dev))) == 1, r.stderr[-200:])
        r = tool("enrol.py")
        check("  a second time, it uses the key it already has", r.returncode == 0 and len(next(iter(json.load(open(dev)).values()))["hmac_key"]) == 64, r.stderr[-200:])
        seal.connect()
        seal.sensors()
        check("  arming that seal", bool(seal.cmd("ARM NOW", r"\[0\] ARMED")) and bool(seal.cmd("HANDOVER", "^CKPT")))
        seal.s.close()
        r = tool("dump.py")
        check("dump.py reads and verifies its log", "VERDICT: INTACT" in r.stdout and "2 records, 1 hand-over" in r.stdout, r.stdout[-200:] + r.stderr[-200:] if "INTACT" not in r.stdout else "")

        crashed = [l for l in seal.log if "Guru Meditation" in l or "abort()" in l or "Backtrace" in l]
        check("no crash in the whole run", not crashed, crashed[:1] if crashed else "")
    finally:
        seal.stop()
        shutil.rmtree(tmp, ignore_errors=True)
    print("\n%s" % ("all emulator tests passed" if not fails else "%d FAILED" % fails))
    if fails:
        print("\n".join(seal.log[-60:]))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
