"""
box_mesh.py - packs the CAD model of the box for the website's 3D view

  python tools/box_mesh.py built.json <folder with the part files> site/data/box.bin.gz

built.json is the CAD program's mesh export with the lid shut. Every body keeps
its own axes, so the page can move it. Positions are stored in hundredths of a
millimetre (int16), normals as int8. The paper card and the front label are
left out: the page draws them as pictures.
"""
import base64
import gzip
import json
import re
import struct
import sys

import numpy as np

SKIP = {"label", "card"}
SAME = {"bar_screws[1]": "bar_screws[0]", "bar_screws[2]": "bar_screws[0]", "press_screw": "bar_screws[0]",
        "pins[1]": "pins[0]", "tubes[1]": "tubes[0]", "tubes[2]": "tubes[0]"}
DROP = {"oled": {"picture"}}                     # the page draws the live screen


def colours(text):
    base = re.search(r'^  color "(#\w+)"', text, re.M)[1]
    return base, {m[1]: (m[2], bool(m[3])) for m in ((x, x[1], x[3], x[2]) for x in re.finditer(r'^  color (\w+)(\.floor)? "(#\w+)"', text, re.M))}


def main(src, parts, out):
    b = json.load(open(src))
    names = [n for n, _ in b["plan"]["bodies"]]
    head, blob = [], b""

    def put(a):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        at = len(blob)
        blob += a.tobytes()
        return at

    for name, body in zip(names, b["bodies"]):
        if name in SKIP:
            continue
        e = {"name": name, "matrix": [round(v, 5) for v in body["matrix"]]}
        if name in SAME:
            head.append({**e, "same": SAME[name]})
            continue
        s = b["shapes"][body["shape"]]
        pos = np.frombuffer(base64.b64decode(s["positions"]), "<f4").reshape(-1, 3)
        nor = np.frombuffer(base64.b64decode(s["normals"]), "<f4").reshape(-1, 3)
        raw = base64.b64decode(s["indices"])
        idx = np.frombuffer(raw, "<u4")
        base, named = colours(open("%s/%s.txt" % (parts, body["file"])).read())
        groups = {}
        for i, f in enumerate(s["faces"]):
            feats = body["faces"][i]["features"]
            if DROP.get(name) and DROP[name] & set(feats):
                continue
            col = base
            for ft in feats:
                if ft in named:
                    c, floor = named[ft]
                    if not floor or (f["kind"] == "plane" and is_floor(s, body, ft, f)):
                        col = c
            groups.setdefault(col, []).append(idx[3 * f["first"]:3 * (f["first"] + f["count"])])
        order, tri = [], []
        for col, chunks in groups.items():
            a = np.concatenate(chunks)
            order.append([col, int(sum(len(x) for x in tri)), len(a)])
            tri.append(a)
        tri = np.concatenate(tri)
        used, tri = np.unique(tri, return_inverse=True)
        pos, nor = pos[used], nor[used]
        assert np.abs(pos).max() < 327 and len(pos) < 65536, name
        n8 = np.zeros((len(nor), 4), "i1")
        n8[:, :3] = np.round(nor * 127)
        e.update(verts=len(pos), count=len(tri), groups=order, pos=put(np.round(pos * 100).astype("<i2")), nor=put(n8), idx=put(tri.astype("<u2")))
        head.append(e)
    h = json.dumps({"bodies": head}, separators=(",", ":")).encode()
    h += b" " * (-len(h) % 4)
    raw = b"SBOX" + struct.pack("<I", len(h)) + h + blob
    with open(out, "wb") as f, gzip.GzipFile("", "wb", 9, f, mtime=0) as z:
        z.write(raw)
    tris = sum(x.get("count", 0) // 3 for x in head)
    print("%d bodies, %d triangles, %d kB, %d kB packed" % (len(head), tris, len(raw) // 1000, len(open(out, "rb").read()) // 1000))


def is_floor(s, body, feat, face):
    """The floor of a cut is its flat face with the most area in one direction."""
    area = {}
    for i, f in enumerate(s["faces"]):
        if feat in body["faces"][i]["features"] and f["kind"] == "plane":
            k = tuple(np.round(f["normal"], 2))
            area[k] = area.get(k, 0) + f["area"]
    return tuple(np.round(face["normal"], 2)) == max(area, key=area.get)


if __name__ == "__main__":
    main(*sys.argv[1:4])
