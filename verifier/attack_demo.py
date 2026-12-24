"""
attack_demo.py - attack a copy of a SealSense log and see the verifier catch it

  python attack_demo.py demo_trip.log edit      # hide the temperature excursion
  python attack_demo.py demo_trip.log delete    # remove the lid-opening records
  python attack_demo.py demo_trip.log reorder   # swap two records
  python attack_demo.py demo_trip.log truncate  # cut the log before the opening
  python attack_demo.py demo_trip.log forge     # attacker re-signs with a guessed key
  python attack_demo.py demo_trip.log all       # run every attack and print a table

Writes attacked_<name>.log next to the input so it can also be uploaded to the
dashboard during the live demo.
"""
import json
import os
import struct
import sys

import sealsense_core as core

EV = {v: k for k, v in core.EVENTS.items()}


def load(path):
    text = open(path).read()
    head = [l for l in text.splitlines() if l.startswith("DEVICE")]
    recs, ckpts = core.parse_dump(text)
    return head, recs, ckpts


def save(path, head, recs, ckpts):
    lines = head + ["REC %s %s" % (r.raw.hex(), r.tag.hex()) for r in recs]
    lines += ["CKPT %d %s" % (c, s.hex()) for c, s in sorted(ckpts.items())]
    open(path, "w").write("\n".join(lines) + "\nEND\n")


def find(recs, event):
    return [i for i, r in enumerate(recs) if r.event == event]


def attack(name, recs, ckpts):
    recs, ckpts = list(recs), dict(ckpts)
    if name == "edit":            # change 9.1 C to 7.0 C, keep the old tag
        i = (find(recs, "TEMP_HIGH") or [len(recs) // 2])[0]
        r = recs[i]
        raw = r.raw[:13] + struct.pack(">h", 700) + r.raw[15:]
        recs[i] = core.Record.parse(raw, r.tag)
        return recs, ckpts, "edited record #%d (temperature 9.1 C -> 7.0 C)" % r.ctr
    if name == "delete":
        idx = [i for i in find(recs, "LID_LIGHT") + find(recs, "LID_SWITCH") if not recs[i].v[3]]
        idx = idx or [len(recs) // 2]
        removed = [recs[i].ctr for i in idx]
        recs = [r for i, r in enumerate(recs) if i not in idx]
        return recs, ckpts, "deleted record(s) %s" % removed
    if name == "reorder":
        i = len(recs) // 2
        recs[i], recs[i + 1] = recs[i + 1], recs[i]
        return recs, ckpts, "swapped records #%d and #%d" % (recs[i + 1].ctr, recs[i].ctr)
    if name == "truncate":
        cut = (find(recs, "LID_LIGHT") or [len(recs) // 2])[0]
        n = recs[cut].ctr
        recs = recs[:cut]
        ckpts = {c: s for c, s in ckpts.items() if c < n}
        return recs, ckpts, "cut the log before record #%d (pretend nothing happened after)" % n
    if name == "forge":           # rebuild a clean chain with a key the attacker made up
        fake_key = os.urandom(32)
        out, prev = [], bytes(32)
        for r in recs:
            if r.event in ("LID_LIGHT", "LID_SWITCH") and not r.v[3]:
                continue
            raw = r.raw[:4] + struct.pack(">I", len(out)) + r.raw[8:21] + prev
            tag = core.record_tag(fake_key, raw)
            out.append(core.Record.parse(raw, tag))
            prev = tag
        return out, {}, "re-signed a clean-looking chain with a guessed key"
    raise SystemExit("unknown attack " + name)


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    path, which = sys.argv[1], sys.argv[2]
    head, recs, ckpts = load(path)
    devices = json.load(open("devices.json"))
    dev = devices[head[0].split()[1]] if head else next(iter(devices.values()))

    base = core.verify_log(dev, recs, ckpts)
    print("original log: %s (%d records)\n" % (base.verdict, len(recs)))
    names = ["edit", "delete", "reorder", "truncate", "forge"] if which == "all" else [which]
    for n in names:
        r2, c2, what = attack(n, recs, ckpts)
        out = os.path.join(os.path.dirname(path) or ".", "attacked_%s.log" % n)
        save(out, head, r2, c2)
        rep = core.verify_log(dev, r2, c2, last_seen=recs[-1].ctr)
        first = next((m for lvl, m in rep.issues if lvl == rep.verdict), "-")
        print("%-9s %-44s -> %-10s %s" % (n, what[:44], rep.verdict, first))
    print("\nattacked copies written as attacked_<name>.log")


if __name__ == "__main__":
    main()
