"""
test_verifier.py - firmware C code and Python verifier must agree byte for byte

Run from the repo root:  python tests/test_verifier.py <chain.txt> <codes.txt> [ecdsa.txt]
  chain.txt : output of `test_crypto chain` (C firmware code, key = 00..1f)
  codes.txt : output of `test_codes` (phone secret and opening code, same key)
  ecdsa.txt : optional output of the mbedTLS ECDSA host check
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "verifier"))
import sealsense_core as core          # noqa: E402
import simulate_seal                   # noqa: E402
import attack_demo                     # noqa: E402

fails = 0


def check(name, ok):
    global fails
    print(("ok   " if ok else "FAIL ") + name)
    fails += not ok


lines = open(sys.argv[1]).read().splitlines()
dev = {"device": "5ea15e05", "hmac_key": bytes(range(32)).hex(), "pubkey": ""}
recs, _ = core.parse_dump("\n".join(lines))
rep = core.verify_log(dev, recs)
check("C-signed chain verifies in Python (%d records)" % len(recs), rep.verdict == "INTACT" and rep.first_bad < 0)
vals = {l.split()[0]: l.split()[1] for l in lines if not l.startswith("REC")}
last = recs[-1]
key = bytes(range(32))
check("OLED check code matches (%s)" % vals["CODE"], core.check_code(key, 0x5EA15E05, last.ctr, last.tag) == vals["CODE"])
chal = bytes(range(0xA0, 0xB0))
check("BLE challenge response matches",
      core.challenge_response(key, 0x5EA15E05, last.ctr, last.tag, chal).hex() == vals["BLE"])
check("disarm token matches", core.command_token(key, 0x5EA15E05, last.ctr, last.tag, "D").hex() == vals["DISARM"])
check("checkpoint digest matches", core.checkpoint_digest(0x5EA15E05, last.ctr, last.tag).hex() == vals["CKPT"])

codes = dict(l.split() for l in open(sys.argv[2]) if l.startswith(("SECRET", "OTP")))
secret = core.phone_secret(key, 0x5EA15E05)
check("secret for Google Authenticator matches", secret.hex() == codes["SECRET"])
check("opening code matches (%s)" % codes["OTP"], core.opening_code(secret, 1800000000) == codes["OTP"])
check("RFC 6238 example: 287082 at 59 s", core.opening_code(b"12345678901234567890", 59) == "287082")

if len(sys.argv) > 3:
    e = {l.split()[0]: l.split()[1] for l in open(sys.argv[3]).read().splitlines()}
    dig, sig = bytes.fromhex(e["DIG"]), bytes.fromhex(e["SIG"])
    check("mbedTLS ECDSA signature verifies in Python", core.ecdsa_verify(e["PUB"], dig, sig))
    bad = bytearray(sig); bad[5] ^= 1
    check("altered ECDSA signature is rejected", not core.ecdsa_verify(e["PUB"], dig, bytes(bad)))

# full trip + every attack
seal = simulate_seal.SimSeal()
simulate_seal.trip(seal, 1767225600, tamper=False)
d = seal.device_json()
recs, ckpts = core.parse_dump("\n".join(seal.lines))
rep = core.verify_log(d, recs, ckpts)
check("honest trip: verdict ALERT (shock, drop, temp) not TAMPERED -> %s" % rep.verdict, rep.verdict == "ALERT")
check("both ECDSA hand-over signatures valid", len(rep.checkpoints) == 2 and all(ok for _, ok in rep.checkpoints))

seal2 = simulate_seal.SimSeal()
simulate_seal.trip(seal2, 1767225600, tamper=True)
r2, c2 = core.parse_dump("\n".join(seal2.lines))
check("unauthorised opening -> TAMPERED", core.verify_log(seal2.device_json(), r2, c2).verdict == "TAMPERED")

for name in ["edit", "delete", "reorder", "truncate", "forge"]:
    ra, ca, _ = attack_demo.attack(name, r2, c2)
    v = core.verify_log(seal2.device_json(), ra, ca, last_seen=r2[-1].ctr).verdict
    check("attack '%s' detected -> %s" % (name, v), v == "LOG FORGED")

# heartbeat gap = seal switched off
seal3 = simulate_seal.SimSeal()
seal3.log(1767225600, "ARMED")
seal3.log(1767225900, "HEARTBEAT", (981, 0, 450, 0))
seal3.log(1767229500, "HEARTBEAT", (981, 0, 450, 0))   # 60 min silence
r3, _ = core.parse_dump("\n".join(seal3.lines))
check("60-minute silence -> TAMPERED", core.verify_log(seal3.device_json(), r3).verdict == "TAMPERED")

# a clock that jumps is reported, and a silence can't be hidden behind it
def clock_log(before, old, new):
    x, u = simulate_seal.SimSeal(), lambda t: (t >> 16 if t >> 16 < 32768 else (t >> 16) - 65536, (t & 0xFFFF) - (65536 if t & 0x8000 else 0), 0, 0)
    x.log(before, "ARMED"); x.log(new, "TIME_SYNC", u(old)); x.log(new + 60, "HEARTBEAT", (981, 0, 450, 0))
    return core.verify_log(x.device_json(), core.parse_dump("\n".join(x.lines))[0])
T = 1798080000
check("clock set right by 20 s: still INTACT", clock_log(T, T + 60, T + 80).verdict == "INTACT")
rep = clock_log(T, T + 60, T + 3660)
check("clock moved by an hour: ALERT that says so", rep.verdict == "ALERT" and "moved the clock by +60 min" in rep.issues[0][1])
rep = clock_log(T, T + 3600, T + 60)
check("an hour of silence hidden by turning the clock back: TAMPERED", rep.verdict == "TAMPERED")
check("first time after a restart: no false alarm", clock_log(T, 42, T + 90).verdict == "INTACT")

# two trips in one log: switched off with a token, sealed again an hour later
def two_trips(second_open, off=True):
    x = simulate_seal.SimSeal()
    x.log(T, "ARMED"); x.log(T + 60, "LID_LIGHT", (240, 5, 990, 0))
    if off: x.log(T + 90, "DISARMED", (1, 0, 0, 0))
    x.log(T + 3690, "ARMED"); x.log(T + 3750, "HEARTBEAT", (981, 0, 450, 0))
    if second_open: x.log(T + 3760, "LID_LIGHT", (240, 5, 990, 0))
    return x, core.parse_dump("\n".join(x.lines))[0]
x, r = two_trips(False); rep = core.verify_log(x.device_json(), r)
check("sealed again after a tampered trip: INTACT, and the old trip is still named", rep.verdict == "INTACT" and rep.earlier == [(0, 2, "TAMPERED")])
x, r = two_trips(True); check("opened on the second trip: TAMPERED", core.verify_log(x.device_json(), r).verdict == "TAMPERED")
x, r = two_trips(False, off=False); check("a new sealing without switching off hides nothing: TAMPERED", core.verify_log(x.device_json(), r).verdict == "TAMPERED")
x, r = two_trips(False); check("a record of the first trip removed: LOG FORGED", core.verify_log(x.device_json(), r[:1] + r[2:]).verdict == "LOG FORGED")

# a different seal's log
other = simulate_seal.SimSeal(dev=0x11112222)
simulate_seal.trip(other, 1767225600, tamper=False)
ro, co = core.parse_dump("\n".join(other.lines))
check("log copied from another seal -> LOG FORGED", core.verify_log(d, ro, co).verdict == "LOG FORGED")

print("\n%s" % ("all verifier tests passed" if not fails else "%d FAILED" % fails))
sys.exit(1 if fails else 0)
