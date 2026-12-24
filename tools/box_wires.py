"""
box_wires.py - takes the wires of the CAD model's building steps for the website

  python tools/box_wires.py <build_it.tab.txt> site/data/wires.json
"""
import json
import sys

NET = {"#d3122a": "3v3", "#1b1d20": "gnd", "#1f66d6": "sda", "#f0b400": "scl", "#1f9d55": "lid", "#8b46c7": "buz", "#f07b1a": "led"}
out = []
for step in json.load(open(sys.argv[1]))["steps"]:
    for w in step.get("wires", []):
        for i, colour in enumerate(w["color"]):
            net = NET[colour]
            if net == "3v3" and "battery" in step["title"]:
                net = "bat"
            a, b = w["from"][i], w["to"][i]
            out.append([net, a[0], [round(v, 1) for v in a[1:]], b[0], [round(v, 1) for v in b[1:]]])
json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"))
print(len(out), "wires")
