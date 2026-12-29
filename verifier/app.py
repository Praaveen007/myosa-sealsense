"""
app.py - SealSense verifier dashboard (Flask)

  python app.py                          # http://localhost:5000
  python app.py --mqtt broker.hivemq.com    # also receive live records from seals

Live records arrive over MQTT (topic sealsense/<device>/rec and /ckpt). Anyone
can send to a public broker, so only records of enrolled seals with a correct
signature are stored, in logs/<device>.log. A log retrieved later over USB
(dump.py) or an attacked copy (attack_demo.py) can be uploaded and is checked
against what the dashboard already received.

The page shows switch-off tokens, so only this computer can open it. The
website (praaveen007.github.io/myosa-sealsense) does the same job and more.
"""
import argparse
import json
import os
import threading

from flask import Flask, redirect, render_template_string, request, url_for

import sealsense_core as core

HERE = os.path.dirname(os.path.abspath(__file__))
DEVICES = os.path.join(HERE, "devices.json")
LOGS = os.path.join(HERE, "logs")
os.makedirs(LOGS, exist_ok=True)
lock = threading.Lock()
app = Flask(__name__)


def devices():
    return json.load(open(DEVICES)) if os.path.exists(DEVICES) else {}


def live_log(dev_id):
    p = os.path.join(LOGS, dev_id + ".log")
    return open(p).read() if os.path.exists(p) else ""


def live_records(dev_id):
    """Radio messages can arrive twice or out of order, so sort them by number."""
    recs, ck = core.parse_dump(live_log(dev_id))
    return sorted({r.ctr: r for r in recs}.values(), key=lambda r: r.ctr), ck


def last_seen(dev_id):
    recs = live_records(dev_id)[0]
    return max((r.ctr for r in recs), default=None)


PAGE = """
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SealSense Verifier</title>
<style>
 :root{--bg:#f4f6fa;--card:#fff;--ink:#14213d;--mute:#5b6475;--ok:#1b7f4b;--al:#b7791f;--bad:#c0392b;--line:#e3e7ee}
 body{margin:0;font-family:system-ui,Segoe UI,Arial,sans-serif;background:var(--bg);color:var(--ink)}
 header{background:var(--ink);color:#fff;padding:14px 24px;display:flex;gap:16px;align-items:center}
 header b{font-size:20px} header a{color:#cfd8ea;text-decoration:none;margin-left:auto}
 main{max-width:1100px;margin:20px auto;padding:0 16px}
 .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 20px;margin-bottom:16px}
 .verdict{font-size:28px;font-weight:700;padding:14px 20px;border-radius:10px;color:#fff}
 .INTACT{background:var(--ok)} .ALERT{background:var(--al)} .TAMPERED,.LOG-FORGED{background:var(--bad)}
 table{border-collapse:collapse;width:100%;font-size:14px} th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
 th{color:var(--mute);font-weight:600}
 tr.bad td{background:#fdecea} tr.tamper td{background:#fff1e6} tr.alert td{background:#fff8e1}
 .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;background:#eef1f6}
 .mono{font-family:ui-monospace,Consolas,monospace;font-size:13px;word-break:break-all}
 .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
 .big{font-size:26px;font-weight:700;letter-spacing:2px}
 input,button,select{font:inherit;padding:6px 10px} button{background:var(--ink);color:#fff;border:0;border-radius:6px;cursor:pointer}
 ul.iss li{margin:4px 0}
</style></head><body>
<header><b>SealSense Verifier</b><span>tamper-evident seal logs</span><a href="{{ url_for('index') }}">Devices</a></header>
<main>{{ body|safe }}</main></body></html>
"""

INDEX = """
<div class="card"><h2>Enrolled seals</h2>
{% if not devs %}<p>No seals yet. Run <span class="mono">python enrol.py --port COM5</span>
or <span class="mono">python simulate_seal.py</span>.</p>{% endif %}
<table><tr><th>Device</th><th>Live records</th><th>Verdict</th><th></th></tr>
{% for d, n, v in devs %}<tr><td class="mono">{{ d }}</td><td>{{ n }}</td>
<td><span class="pill">{{ v }}</span></td><td><a href="{{ url_for('device', dev_id=d) }}">open</a></td></tr>{% endfor %}
</table></div>
<div class="card"><h2>Verify a log file</h2>
<form method="post" action="{{ url_for('upload') }}" enctype="multipart/form-data">
<input type="file" name="log" required> <button>Verify</button></form>
<p style="color:#5b6475">Upload a log read from the seal over USB (<span class="mono">dump.py</span>) or a copy changed with
<span class="mono">attack_demo.py</span>.</p></div>
"""

REPORT = """
<div class="verdict {{ rep.verdict|replace(' ','-') }}">{{ rep.verdict }}</div>
<div class="card grid">
 <div><div style="color:#5b6475">Device</div><div class="mono">{{ dev_id }}</div></div>
 <div><div style="color:#5b6475">Records checked</div><div class="big">{{ rep.rows|length }}</div></div>
 <div><div style="color:#5b6475">Expected OLED check code</div><div class="big">{{ rep.code }}</div></div>
 <div><div style="color:#5b6475">ECDSA hand-over signatures</div>
  <div class="big">{{ rep.checkpoints|selectattr(1)|list|length }} / {{ rep.checkpoints|length }}</div></div>
</div>
{% if rep.earlier %}<div class="card"><h3>Earlier trips in this log</h3><p>{% for a, b, v in rep.earlier %}#{{ a }} to #{{ b }}: {{ v }}<br>{% endfor %}</p></div>{% endif %}
{% if rep.issues %}<div class="card"><h3>Findings</h3><ul class="iss">
{% for lvl, msg in rep.issues %}<li><span class="pill">{{ lvl }}</span> {{ msg }}</li>{% endfor %}</ul></div>{% endif %}
{% if token %}<div class="card"><h3>Commands for the current chain head (#{{ head }})</h3>
<p>Disarm: <span class="mono">DISARM {{ token.D }}</span></p>
<p>Authorised opening: <span class="mono">AUTH {{ token.A }}</span></p>
<p style="color:#5b6475">Each token is valid only until the seal writes its next record.</p></div>{% endif %}
<div class="card"><h3>Journey timeline</h3><table>
<tr><th>#</th><th>Time</th><th>Event</th><th>Details</th><th>Check</th></tr>
{% for r, st, note in rep.rows %}
<tr class="{{ 'bad' if st in ('BAD TAG','CHAIN BROKEN','COUNTER GAP','wrong device','bad start') else 'tamper' if st in ('TAMPER','GAP') else 'alert' if st=='alert' else '' }}">
<td>{{ r.ctr }}</td><td>{{ r.time_str() }}</td><td><b>{{ r.event.replace('_',' ') }}</b></td><td>{{ note }}</td><td>{{ st }}</td></tr>
{% endfor %}</table></div>
"""


@app.route("/")
def index():
    rows = []
    for d, info in devices().items():
        recs, ck = live_records(d)
        v = core.verify_log(info, recs, ck).verdict if recs else "-"
        rows.append((d, len(recs), v))
    return render_template_string(PAGE, body=render_template_string(INDEX, devs=rows))


@app.route("/device/<dev_id>")
def device(dev_id):
    info = devices().get(dev_id)
    if not info:
        return redirect(url_for("index"))
    recs, ck = live_records(dev_id)
    if not recs:
        return render_template_string(PAGE, body="<div class='card'>No live records yet for %s.</div>" % dev_id)
    rep = core.verify_log(info, recs, ck)
    key = bytes.fromhex(info["hmac_key"])
    head = recs[-1]
    tok = {c: core.command_token(key, head.dev, head.ctr, head.tag, c).hex() for c in "DA"}
    body = render_template_string(REPORT, rep=rep, dev_id=dev_id, token=tok, head=head.ctr)
    return render_template_string(PAGE, body=body)


@app.route("/upload", methods=["POST"])
def upload():
    text = request.files["log"].read().decode(errors="replace")
    recs, ck = core.parse_dump(text)
    if not recs:
        return render_template_string(PAGE, body="<div class='card'>No REC lines found in that file.</div>")
    dev_id = "%08x" % recs[0].dev
    info = devices().get(dev_id)
    if not info:
        return render_template_string(PAGE, body="<div class='card'>Device %s is not enrolled.</div>" % dev_id)
    rep = core.verify_log(info, recs, ck, last_seen=last_seen(dev_id))
    return render_template_string(PAGE, body=render_template_string(REPORT, rep=rep, dev_id=dev_id, token=None, head=0))


def store(dev_id, kind, data):
    """Keep one message from the broker if the enrolled seal really signed it."""
    info = devices().get(dev_id)
    if not info:
        return False
    dev = int(dev_id, 16)
    if kind == "rec":
        r = core.Record.parse(bytes.fromhex(data["rec"]), bytes.fromhex(data["tag"]))
        good = r.dev == dev and core.record_tag(bytes.fromhex(info["hmac_key"]), r.raw) == r.tag
        line = "REC %s %s" % (r.raw.hex(), r.tag.hex())
    else:
        sig, ctr = bytes.fromhex(data["sig"]), int(data["ctr"])
        mine = {r.ctr: r for r in core.parse_dump(live_log(dev_id))[0]}
        good = ctr in mine and core.ecdsa_verify(info["pubkey"], core.checkpoint_digest(dev, ctr, mine[ctr].tag), sig)
        line = "CKPT %d %s" % (ctr, sig.hex())
    if not good:
        return False
    with lock:
        if line not in live_log(dev_id):
            with open(os.path.join(LOGS, dev_id + ".log"), "a") as f:
                f.write(line + "\n")
    return True


def start_mqtt(host, port):
    import paho.mqtt.client as mqtt

    def on_message(client, userdata, msg):
        try:
            _, dev_id, kind = msg.topic.split("/")
            if not store(dev_id, kind, json.loads(msg.payload)):
                print("ignored a message for %s: unknown seal or wrong signature" % dev_id[:16])
        except Exception as e:  # keep the listener alive on bad input
            print("bad MQTT message:", e)

    try:
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    except AttributeError:            # paho-mqtt 1.x
        client = mqtt.Client()
    client.on_message = on_message
    client.connect(host, port)
    client.subscribe("sealsense/+/rec")
    client.subscribe("sealsense/+/ckpt")
    client.loop_start()
    print("listening for seals on mqtt://%s:%d" % (host, port))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--mqtt", help="MQTT broker address, e.g. broker.hivemq.com")
    ap.add_argument("--mqtt-port", type=int, default=1883)
    ap.add_argument("--port", type=int, default=5000)
    a = ap.parse_args()
    if a.mqtt:
        start_mqtt(a.mqtt, a.mqtt_port)
    app.run(host="127.0.0.1", port=a.port)
