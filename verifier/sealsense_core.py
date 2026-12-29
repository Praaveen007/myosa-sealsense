"""
sealsense_core.py - SealSense verifier logic (no web or hardware code here)

Mirrors firmware/sealsense/seallog.c byte for byte:
  record (53 B) = id(4) | counter(4) | time(4) | event(1) | 4 x int16 | prev_tag(32)
  tag_i         = HMAC-SHA256(K, record_i)
  check code    = 6 digits of HMAC(K, "SSC1" | id | last_ctr | last_tag)
  BLE response  = HMAC(K, "SSB1" | id | last_ctr | last_tag | challenge16)
  command token = HMAC(K, "SSD1" | id | last_ctr | last_tag | cmd)
  checkpoint    = ECDSA-P256 over SHA-256("SSE1" | id | ctr | tag_ctr)
  person hash   = first 8 bytes of SHA-256("SSP1" | name and ID text)
  phone secret  = first 20 bytes of HMAC(K, "SSO1" | id), for Google Authenticator
  opening code  = TOTP (RFC 6238): 6 digits of HMAC-SHA-1(phone secret, time / 30 s)
"""
import base64
import hashlib
import hmac
import struct
from dataclasses import dataclass, field

REC_LEN = 53
TAG_LEN = 32
UNSYNCED_LIMIT = 1_000_000_000       # times below this are "seconds since boot"

EVENTS = {
    0x00: "ARMED", 0x01: "HEARTBEAT", 0x02: "SHOCK", 0x03: "DROP", 0x04: "TILT",
    0x05: "TEMP_HIGH", 0x06: "TEMP_LOW", 0x07: "TEMP_OK", 0x08: "LID_LIGHT",
    0x09: "LID_SWITCH", 0x0A: "AUTH_OPEN", 0x0B: "POWER_LOSS", 0x0C: "HANDOVER",
    0x0D: "DISARMED", 0x0E: "TIME_SYNC", 0x0F: "LOCATION",
    0x10: "WRONG_CODE",
}
OPENED_BY = {1: "gesture code", 2: "verifier token", 3: "opening code"}
HANDLING = {"SHOCK", "DROP", "TILT", "TEMP_HIGH", "TEMP_LOW"}


# ----------------------------------------------------------------- crypto
def record_tag(key: bytes, rec: bytes) -> bytes:
    return hmac.new(key, rec, hashlib.sha256).digest()


def _header(label: bytes, dev: int, last_ctr: int, last_tag: bytes) -> bytes:
    return label + struct.pack(">II", dev, last_ctr) + last_tag


def truncate_code6(mac: bytes) -> int:
    off = mac[-1] & 0x0F
    return (int.from_bytes(mac[off:off + 4], "big") & 0x7FFFFFFF) % 1_000_000


def check_code(key, dev, last_ctr, last_tag) -> str:
    return "%06d" % truncate_code6(hmac.new(key, _header(b"SSC1", dev, last_ctr, last_tag), hashlib.sha256).digest())


def challenge_response(key, dev, last_ctr, last_tag, challenge: bytes) -> bytes:
    return hmac.new(key, _header(b"SSB1", dev, last_ctr, last_tag) + challenge, hashlib.sha256).digest()


def command_token(key, dev, last_ctr, last_tag, cmd: str) -> bytes:
    """cmd 'D' = disarm, 'A' = authorised opening. Bound to the current chain head."""
    return hmac.new(key, _header(b"SSD1", dev, last_ctr, last_tag) + cmd.encode(), hashlib.sha256).digest()


def phone_secret(key, dev) -> bytes:
    """What the QR code puts into the authenticator app. K can't be worked out from it."""
    return hmac.new(key, b"SSO1" + struct.pack(">I", dev), hashlib.sha256).digest()[:20]


def opening_code(secret: bytes, t: float) -> str:
    """The 6 digits Google Authenticator shows at Unix time t."""
    mac = hmac.new(secret, struct.pack(">Q", int(t) // 30), hashlib.sha1).digest()
    return "%06d" % truncate_code6(mac)


def authenticator_link(key, dev) -> str:
    """The text inside the QR code."""
    return "otpauth://totp/SealSense:%08x?secret=%s&issuer=SealSense" % (dev, base64.b32encode(phone_secret(key, dev)).decode())


def checkpoint_digest(dev, ctr, tag) -> bytes:
    return hashlib.sha256(_header(b"SSE1", dev, ctr, tag)).digest()


def person_hash(text: str) -> bytes:
    """The 8 bytes a HANDOVER record holds for "who took the box"."""
    return hashlib.sha256(b"SSP1" + text.encode()).digest()[:8]


def ecdsa_verify(pubkey_hex: str, digest: bytes, sig: bytes) -> bool:
    """Verify a raw r||s P-256 signature made by the seal over a 32-byte digest."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec, utils

    pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), bytes.fromhex(pubkey_hex))
    der = utils.encode_dss_signature(int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big"))
    try:
        pub.verify(der, digest, ec.ECDSA(utils.Prehashed(hashes.SHA256())))
        return True
    except InvalidSignature:
        return False


# ----------------------------------------------------------------- records
@dataclass
class Record:
    raw: bytes
    tag: bytes
    dev: int = 0
    ctr: int = 0
    time: int = 0
    event: str = ""
    code: int = 0
    v: tuple = ()
    prev: bytes = b""

    @classmethod
    def parse(cls, raw: bytes, tag: bytes):
        if len(raw) != REC_LEN or len(tag) != TAG_LEN:
            raise ValueError("bad record length")
        dev, ctr, t, ev = struct.unpack(">IIIB", raw[:13])
        v = struct.unpack(">4h", raw[13:21])
        return cls(raw, tag, dev, ctr, t, EVENTS.get(ev, "UNKNOWN_%02X" % ev), ev, v, raw[21:])

    def describe(self) -> str:
        v0, v1, v2, v3 = self.v
        e = self.event
        if e in ("HEARTBEAT", "SHOCK", "TILT"):
            temp = "--" if v2 == -32768 else "%.1f C" % (v2 / 100)
            return "|a| %.2f g, tilt %.1f deg, %s, %d lux" % (v0 / 981, v1 / 10, temp, v3)
        if e == "DROP":
            return "free fall %d ms = about %d cm drop, impact %.1f g" % (v0, v1, v2 / 981)
        if e in ("TEMP_HIGH", "TEMP_LOW", "TEMP_OK"):
            return "%.1f C (limit %.1f C), %.1f hPa" % (v0 / 100, v1 / 100, v2 / 10)
        if e == "LID_LIGHT":
            return "%d lux inside the box%s" % (v0, " (authorised window)" if v3 else "")
        if e == "LID_SWITCH":
            return ("opened" if v0 else "closed") + (" (authorised window)" if v1 else "")
        if e == "AUTH_OPEN":
            return "authorised opening by %s, %d s window" % (OPENED_BY.get(v0, "unknown means"), v1)
        if e == "WRONG_CODE":
            return "%d wrong opening codes in a row, paused for %d min" % (v0, v1)
        if e == "POWER_LOSS":
            return "power restored while armed (reset reason %d)" % v0
        if e == "ARMED":
            return "reference gravity (%d, %d, %d) cm/s2" % (v0, v1, v2)
        if e == "LOCATION":
            lat, lon = self.location()
            return "%.5f, %.5f (from the courier's phone)" % (lat, lon)
        if e == "HANDOVER":
            who = self.raw[13:21]
            return "hand-over" + (", person hash " + who.hex() if any(who) else "")
        if e == "DISARMED":
            return "disarmed with verifier token" + (" after tampering" if v0 else "")
        if e == "TIME_SYNC":
            old = self.old_time()
            return "clock set for the first time since the start" if old < UNSYNCED_LIMIT else "clock moved by %+d s" % (self.time - old)
        return ""

    def old_time(self):
        """What the clock showed before it was set (TIME_SYNC records only)."""
        return (self.v[0] & 0xFFFF) << 16 | (self.v[1] & 0xFFFF)

    def location(self):
        """Latitude and longitude in degrees (LOCATION records only)."""
        lat, lon = struct.unpack(">ii", self.raw[13:21])
        return lat / 1e7, lon / 1e7

    def time_str(self) -> str:
        import datetime
        if self.time < UNSYNCED_LIMIT:
            return "boot+%ds" % self.time
        return datetime.datetime.fromtimestamp(self.time, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def parse_dump(text: str):
    """Parse the firmware's DUMP / serial output: REC <hex> <hex>, CKPT <ctr> <sig>."""
    recs, ckpts = [], {}
    for line in text.splitlines():
        p = line.split()
        if len(p) >= 3 and p[0] == "REC":
            recs.append(Record.parse(bytes.fromhex(p[1]), bytes.fromhex(p[2])))
        elif len(p) == 3 and p[0] == "CKPT":
            ckpts[int(p[1])] = bytes.fromhex(p[2])
    return recs, ckpts


# ----------------------------------------------------------------- verification
@dataclass
class Report:
    verdict: str = "INTACT"            # INTACT / ALERT / TAMPERED / LOG FORGED
    issues: list = field(default_factory=list)
    rows: list = field(default_factory=list)  # (Record, status, note)
    first_bad: int = -1
    checkpoints: list = field(default_factory=list)
    code: str = ""
    earlier: list = field(default_factory=list)   # (first record, last record, verdict) of the trips before

    def add(self, level, msg):
        self.issues.append((level, msg))
        rank = {"INTACT": 0, "ALERT": 1, "TAMPERED": 2, "LOG FORGED": 3}
        if rank[level] > rank[self.verdict]:
            self.verdict = level

    def next_trip(self, first, last, verdict):
        """The seal was switched off with a valid token and sealed again: the verdict is
        about the last trip from here on. A forged record spoils all trips."""
        self.earlier.append((first, last, verdict))
        note = "trip %d (#%d to #%d), " % (len(self.earlier), first, last)
        self.issues = [(l, m if l == "LOG FORGED" or m.startswith("trip ") else note + m) for l, m in self.issues]
        if self.verdict != "LOG FORGED":
            self.verdict = "INTACT"


def verify_log(device: dict, recs, ckpts=None, heartbeat_s=300, last_seen=None) -> Report:
    """
    device: {"device": "5ea15e05", "hmac_key": hex, "pubkey": hex}
    last_seen: highest counter the verifier has already received for this seal
               (from MQTT); a log that ends earlier is an old copy (replay).
    """
    key = bytes.fromhex(device["hmac_key"])
    dev = int(device["device"], 16)
    rep = Report()
    ckpts = ckpts or {}
    prev_tag = None
    prev_ctr = None
    prev_time = None
    auth_until = -1
    armed = False
    prev_event = None
    trip_from = recs[0].ctr if recs else 0

    if not recs:
        rep.add("LOG FORGED", "empty log")
        return rep

    for i, r in enumerate(recs):
        status, note = "ok", r.describe()
        bad = False
        if r.dev != dev:
            status, bad = "wrong device", True
            rep.add("LOG FORGED", "record #%d belongs to device %08x, not %08x" % (r.ctr, r.dev, dev))
        if not hmac.compare_digest(record_tag(key, r.raw), r.tag):
            status, bad = "BAD TAG", True
            rep.add("LOG FORGED", "record #%d: tag does not match its contents (edited or forged)" % r.ctr)
        if prev_ctr is None:
            if r.ctr == 0 and r.prev != bytes(32):
                status, bad = "bad start", True
                rep.add("LOG FORGED", "record #0 does not start from an empty chain")
            elif r.event != "ARMED":        # the seal writes nothing before it is armed
                status, bad = "bad start", True
                rep.add("LOG FORGED", "log starts at #%d, which is not a sealing record: the beginning was cut off" % r.ctr)
        else:
            if r.ctr != prev_ctr + 1:
                status, bad = "COUNTER GAP", True
                rep.add("LOG FORGED", "records #%d..#%d are missing or reordered" % (prev_ctr + 1, r.ctr - 1)
                        if r.ctr > prev_ctr + 1 else "record #%d appears out of order" % r.ctr)
            if r.prev != prev_tag:
                status, bad = "CHAIN BROKEN", True
                rep.add("LOG FORGED", "record #%d does not link to the record before it" % r.ctr)
        if bad and rep.first_bad < 0:
            rep.first_bad = i

        # physical events
        sealing = r.event == "ARMED" and not armed
        if sealing and prev_event == "DISARMED":
            rank = {"INTACT": 0, "ALERT": 1, "TAMPERED": 2}
            worst = max((l for l, m in rep.issues if l in rank and not m.startswith("trip ")), key=rank.get, default="INTACT")
            rep.next_trip(trip_from, prev_ctr, worst)
            trip_from, auth_until = r.ctr, -1
        if r.event == "ARMED":
            armed = True
        elif r.event == "DISARMED":
            armed = False
        elif r.event == "AUTH_OPEN":
            auth_until = r.time + r.v[1]
        elif r.event in ("LID_LIGHT", "LID_SWITCH") and armed:
            opened = r.event == "LID_LIGHT" or r.v[0] == 1
            authorised = (r.v[3] if r.event == "LID_LIGHT" else r.v[1]) or r.time <= auth_until
            if opened and not authorised:
                status = "TAMPER"
                rep.add("TAMPERED", "record #%d: box opened without authorisation (%s)" % (r.ctr, r.time_str()))
        elif r.event == "POWER_LOSS" and armed:
            status = "TAMPER"
            rep.add("TAMPERED", "record #%d: seal lost power while armed" % r.ctr)
        elif r.event == "WRONG_CODE":
            status = "alert"
            rep.add("ALERT", "record #%d: %s" % (r.ctr, note))
        elif r.event in HANDLING and armed:
            status = "alert"
            rep.add("ALERT", "record #%d: %s - %s" % (r.ctr, r.event.replace("_", " ").lower(), note))

        # heartbeat gap: seal switched off or removed. If the clock was moved, count
        # with what it showed before, and say so if it was more than a minute.
        at = r.old_time() if r.event == "TIME_SYNC" else r.time
        if armed and r.event == "TIME_SYNC" and at >= UNSYNCED_LIMIT and abs(r.time - at) > 60:
            status = "alert" if status == "ok" else status
            rep.add("ALERT", "record #%d: something moved the clock by %+d min" % (r.ctr, round((r.time - at) / 60)))
        if armed and not sealing and prev_time is not None and at >= UNSYNCED_LIMIT and prev_time >= UNSYNCED_LIMIT:
            gap = at - prev_time
            if gap > 1.5 * heartbeat_s:
                rep.add("TAMPERED", "no records for %d min before #%d: seal was off or removed" % (gap // 60, r.ctr))
                if status == "ok":
                    status = "GAP"
            if gap < 0:
                rep.add("ALERT", "record #%d: time went backwards" % r.ctr)

        if r.ctr in ckpts:
            ok = ecdsa_verify(device["pubkey"], checkpoint_digest(dev, r.ctr, r.tag), ckpts[r.ctr])
            rep.checkpoints.append((r.ctr, ok))
            if not ok:
                rep.add("LOG FORGED", "ECDSA hand-over signature at #%d is invalid" % r.ctr)
            note += "  [ECDSA hand-over signature %s]" % ("valid" if ok else "INVALID")

        rep.rows.append((r, status, note))
        prev_ctr, prev_tag, prev_time, prev_event = r.ctr, r.tag, r.time, r.event

    for c in ckpts:
        if c not in {r.ctr for r in recs}:
            rep.add("LOG FORGED", "hand-over signature for #%d has no matching record (log cut short)" % c)
    if last_seen is not None and prev_ctr < last_seen:
        rep.add("LOG FORGED", "log ends at #%d but the seal already reported #%d: old copy or records removed"
                % (prev_ctr, last_seen))

    rep.code = check_code(key, dev, prev_ctr, prev_tag)
    return rep
