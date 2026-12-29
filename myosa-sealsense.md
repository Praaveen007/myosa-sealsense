---
publishDate: 2027-01-08T00:00:00Z

title: "SealSense: A Cryptographically Authenticated, Tamper-Evident Smart Seal for Medicine and Evidence Shipments"

excerpt: A smart seal for medicine and evidence boxes that senses openings, drops and temperature excursions, signs every event on the device, and lets the receiver check without internet that the log was not changed.

image: myosa-sealsense/sealsense-cover.jpg

tags:
  - myosa
  - esp32
  - hardware-security
  - hmac-sha256
  - ecdsa
  - totp
  - cold-chain
---

> SealSense detects when a shipment is tampered with, and proves whether its own log was changed.

**Try it now, without any hardware: [praaveen007.github.io/myosa-sealsense](https://praaveen007.github.io/myosa-sealsense/).** Open the box, follow it on a map, try to change the log, and look into the cryptography.

---

## Acknowledgements

We thank the **IEEE Sensors Council** and the **MYOSA team** for selecting SealSense for MYOSA 7.0. We thank our faculty mentor **Dr. Harikumar Rajaguru**, Department of ECE, **Bannari Amman Institute of Technology**, for his guidance.

| **Name** | **Role** | **Institute** |
| --- | --- | --- |
| Praaveen Hari G S | Team Lead: firmware, cryptography | Bannari Amman Institute of Technology, Sathyamangalam, India |
| Indra Priyadharshani M G | Team Member: sensing, verifier | Bannari Amman Institute of Technology, Sathyamangalam, India |
| Dr. Harikumar Rajaguru | Faculty Mentor | Department of ECE, Bannari Amman Institute of Technology |

---

## Overview

**SealSense** is a small electronic seal that travels inside a medicine or evidence box. It senses drops, knocks, tilts, wrong temperature and lid openings, signs every event on the device, and links the events in a chain. At delivery, the receiver can check whether the box was opened **and** whether the log itself was changed.

**Key features:**

* Two independent sensors for an opening (light and lid switch), plus knock, fall with its height, tilt and temperature
* Every record signed with HMAC-SHA256 and chained to the one before it
* Every hand-over signed with ECDSA P-256, together with who took the box. The private key stays in the seal
* An opening code from Google Authenticator for the person who is allowed to open the box
* Keys made inside the seal from hardware noise that is tested first
* A website that checks every record live, shows the place on a map and prints a custody report. It also works without internet

### **1. The problem: real incidents**

Tampering in transit is often not the only problem. The bigger one is that nobody can **prove** what happened to the box.

| Incident | What went wrong |
| --- | --- |
| **Narcotics evidence, India, September 2026.** The Supreme Court [set aside two convictions](https://www.livelaw.in/supreme-court/ndps-act-unexplained-5-day-gap-in-custody-of-samples-breach-of-s52a-supreme-court-acquits-two-men-after-20-years-550495) (Abdul Rajik v. State of M.P.). | Nobody could explain where the samples were for five days on the way to the laboratory, so the laboratory report was discarded. |
| **Excise evidence, India, December 2026.** The Supreme Court [restored an acquittal](https://supremetoday.ai/supreme-court-restores-acquittal-improper-sealing-20261216089). | One official carried both the seal and the sample, so tampering could not be ruled out, even though the seal looked intact. |
| **Stolen insulin, USA, 2009.** [129,000 vials were stolen](https://www.dotmed.com/news/story/10033) and some reached a medical centre in Houston. | The vials had not been stored properly, and patients reported poor glucose control. Only about 2 % had been recovered by August 2009. |
| **Pharmaceutical cargo theft, worldwide.** BSI [recorded 166 incidents](https://www.bsigroup.com/en-GB/insights-and-media/insights/whitepapers/global-pharmaceutical-cargo-theft-trends-risks-and-outlook/) from 2024 to mid-2026. | About US $42 million was lost in the 56 incidents that reported a value. |

The wider background is serious too: the WHO estimates that [at least 1 in 10 medicines](https://www.who.int/en/news-room/fact-sheets/detail/substandard-and-falsified-medical-products) in low- and middle-income countries is substandard or falsified.

### **2. Existing solutions and the gap**

| Solution | What it does well | What is still open |
| --- | --- | --- |
| Paper, wax or plastic seal | Cheap and simple | Shows no time, place or cause; can be replaced |
| Temperature logger, e.g. [TempTale Ultra](https://www.sensitech.com/es/media/TTUItra_LS_060820_Web_tcm966-133104.pdf) | Validated temperature record with a PDF report | Made for temperature, not for box opening |
| Live tracker, e.g. [Tive Solo Pro](https://www.tive.com/disposable-trackers/solo-pro-tracker) and [Tive Seal](https://tive.com/securityseal) | Location, temperature, light, shock and tilt, with live alerts | Works through the vendor's cloud; the product pages do not say how the log is protected |
| Signed logger, e.g. [Sensified Seguro](https://www.pharmaceutical-technology.com/contractors/supply-chain/sensified-io/) | Signs its data with a 256-bit key | The signature is checked by a cloud server |

This comparison uses public product pages. Earlier MYOSA projects (SentinelTrace, Shipment Sentinel and TamperTrace) also worked on shipment tampering.

**The gap:** a receiver with no internet connection needs to know whether the log can be trusted, who handed the box over, and whether the seal was ever switched off.

### **3. What the industry expects**

* **Records of transport conditions.** India's [CDSCO draft guideline on good distribution practices](https://cdsco.gov.in/opencms/export/sites/CDSCO_WEB/Pdf-documents/New-Drugs/GDP.pdf) asks for special transport conditions to be monitored and recorded, and for deviations to be reported.
* **Records that cannot be quietly changed.** The same draft asks for protection against unauthorised modification. In the USA, [21 CFR Part 11](https://www.ecfr.gov/current/title-21/chapter-I/subchapter-A/part-11/subpart-B/section-11.10) asks for secure, time-stamped audit trails in which a change does not hide the earlier entry.
* **Calibrated instruments.** The CDSCO draft asks for transport loggers to be calibrated at least once a year.
* **An unbroken chain of custody.** Courts need to know where a sample was, and with whom, at every step.
* **Hash values for electronic evidence.** In India, section 63(4) of the Bharatiya Sakshya Adhiniyam, 2023, asks for a certificate that states the hash value of an electronic record. The Supreme Court [upheld this rule in 2026](https://www.livelaw.in/top-stories/supreme-court-rejects-challenge-to-s634-bsa-mandating-hash-value-disclosure-for-electronic-evidence-535950). SealSense prints the SHA-256 value of the log on its custody report. That helps with the certificate; it does not replace it.

### **4. Our solution**

SealSense uses the same sensors as the **MYOSA Mini IoT kit** (MPU6050, BMP180, APDS9960 and an SSD1306 OLED) with an ESP32 board. Each event becomes a 53-byte record, which the board signs with **HMAC-SHA256** and links to the record before it in a **hash chain**. At each hand-over the board also signs the end of the chain with **ECDSA P-256**. The control room holds only the public key for that signature, so it can check a hand-over but cannot forge one.

What this adds to a plain hash-chained logger:

* **Signed hand-overs with a person.** With a shared HMAC key alone, the control room could also create records. Only the seal can create the ECDSA signature. The record holds a hash of the person's name and ID.
* **Check without internet.** The 6-digit code on the OLED must match the code that the website or the laptop works out.
* **Evidence of switching off.** A signed heartbeat every 5 minutes and a signed POWER LOSS record make a gap visible.
* **An authorised way to open.** The officer's phone shows a 6-digit code that changes every 30 seconds. The seal works out the same code by itself, so the two never have to talk to each other. The opening is then signed as allowed.
* **The place.** The courier's phone gives it, and the seal signs it into the chain.
* **Tested random numbers.** The seal makes its keys only after its noise source has passed three health tests.

### **5. How it meets the need**

| Need | What SealSense provides | What a product still needs |
| --- | --- | --- |
| Know if the box was opened | Light sensor and lid switch | Tests on many box types |
| Prove storage temperature | Signed records when the temperature leaves or re-enters 2–8 °C | A calibrated sensor with a certificate |
| Trust the log | An edit, deletion, reordering or copy is detected | Software validation for Part 11 |
| Prove custody | ECDSA signature and a hash of the person at each hand-over; gaps over 7.5 minutes are flagged | A check of the person's identity card |
| Let the right person open it | A code from Google Authenticator, valid for half a minute | Personal codes for several officers |
| Know where it was | Place from the courier's phone, signed by the seal | GSM and GPS inside the seal |
| Work without a network | Log stored on the seal and checked over USB, Bluetooth or from a file | |

For the evidence cases above, a seal of this kind could have shown the gap in custody and any opening that its sensors detected. It supports the legal procedure; it does not replace it.

### **6. Feasibility**

| Aspect | Status |
| --- | --- |
| **Cost** | About ₹1,700–2,400 for the electronics of one prototype at retail prices. The printed box and small parts come on top |
| **Parts** | All are common modules available in India |
| **Computing load** | Two SHA-256 compressions per record |
| **Storage** | 85 bytes per record. The 896 KB log area holds about 10,400 records, which is about 36 days of heartbeats (calculated) |
| **Cryptography** | Checked against the examples of FIPS 180-4, RFC 4231 and RFC 6238 |
| **Firmware** | Compiled for the ESP32 and run in Espressif's ESP32 emulator with sensor values typed in: 50 checks pass, from the first start to a power cut |
| **Box** | Designed for 3D printing: 7 files, about 300 g of filament, no supports |
| **Circuit board** | A carrier board that replaces the breadboard is drawn (99 x 54 mm, one copper layer) and passes KiCad's rule check. Not built yet |
| **Hardware tests** | <!-- TODO before submission: replace with measured values --> Detection rate, signing time, battery life and radio range: to be measured on the prototype |
| **Path to a product** | Secure key chip, secure boot and flash encryption; then all parts on one board, a calibrated sensor and GSM/GPS |

### **7. Target industry and users**

* **First pilot: evidence transport.** Police units and forensic laboratories. The number of boxes is small, each one matters, and proof of custody is the main need.
* **Larger market: medicine cold chain.** Temperature-controlled logistics providers of the kind run in India by Blue Dart, Snowman Logistics, DHL and Kuehne+Nagel, along with vaccine makers and hospital pharmacies. These companies are examples of the target customer; we have no partnership with them.
* **Other uses:** clinical-trial samples, organ and blood transport, and examination papers.

### **8. What it does not do**

* It detects and proves an opening; it does not physically stop one.
* An opening in darkness, without a jolt and with the lid switch held down the whole time, is not noticed. The website shows this trick too.
* It cannot detect a medicine that was already fake before the box was sealed.
* Records cut from the end of a log are detected only if the control room already received a later record or hand-over signature.
* The place comes from the courier's phone. The seal signs what the phone says.
* The prototype's sensors are not calibrated, and its flash encryption and secure boot are not enabled.

---

## Demo / Examples

### Images

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-cover.jpg" width="800"><br/>
  <i>The SealSense box (3D model, ready to print)</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-box-inside.jpg" width="800"><br/>
  <i>Inside the box: breadboard with the ESP32 in front, sensor bar above it, evidence compartment behind the wall (3D model)</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-box-wires.jpg" width="800"><br/>
  <i>The same parts laid out, with every wire (3D model)</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-architecture.png" width="800"><br/>
  <i>System architecture</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-workflow.png" width="800"><br/>
  <i>One trip, from the enrolment to switching off</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-circuit.png" width="800"><br/>
  <i>Circuit: ESP32 board, I²C sensor modules, SPI screen, lid switch, buzzer, LED and battery supply</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-firmware-flow.png" width="800"><br/>
  <i>Firmware: the seal and the network run on separate processor cores</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-record-flow.png" width="800"><br/>
  <i>How events become signed, chained records</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-verifier-flow.png" width="800"><br/>
  <i>How the control room reaches its verdict</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-verifier.png" width="800"><br/>
  <i>The website after the lid of the simulated box was opened: TAMPERED, and the code on the screen matches</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-attack.png" width="800"><br/>
  <i>A changed log: LOG FORGED, pointing to the changed record</i>
</p>

<!-- TODO after the build: remove these two comment lines and add the photos.
<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-hardware.jpg" width="800"><br/>
  <i>The finished prototype from above</i>
</p>

<p align="center">
  <img src="/assets/images/myosa-sealsense/sealsense-oled-tampered.jpg" width="800"><br/>
  <i>OLED after the lid was opened: TAMPERED and the 6-digit check code</i>
</p>
-->

### Videos

**The film, 2 minutes.** What goes wrong on the road, what each part of the seal does, how the cryptography protects the log, and who can use it. This is a computer animation made from our 3D model, not a recording of the prototype.

<video controls width="100%" preload="none" poster="/sealsense-film-poster.jpg">
  <source src="/sealsense-film.mp4" type="video/mp4">
</video>

**The prototype.**

<video controls width="100%">
  <source src="/sealsense-demo.mp4" type="video/mp4">
</video>

---

## Features (Detailed)

### **1. Tamper sensing**

All sensor modules connect to the ESP32 board over I²C (SDA GPIO 21, SCL GPIO 22), and the OLED over SPI. The firmware samples them and raises an event when a threshold is crossed (all values are set in `config.h`):

| Module | What it detects | Default threshold |
| --- | --- | --- |
| APDS9960 (light) | light inside the closed box: the lid was opened | above 5 lux on 2 readings |
| Lid microswitch (added) | second, independent sensor for the lid | open for 50 ms |
| MPU6050 (motion) | knock; fall with its height; tilt from the sealed position | above 3 g; free fall below 0.35 g for 60 ms; above 45° for 2 s |
| BMP180 (temperature + pressure) | temperature leaves its limits, and returns | outside 2–8 °C for 60 s, other limits can be set |
| SSD1306 OLED | state (INTACT, ALERT, TAMPERED), check code, last event, live readings | |

Openings and power loss count as **tampering**. Knocks, falls, tilts and temperature excursions count as **alerts**: the contents may be damaged, but nobody opened the box. The free-fall time gives the height of a fall, h = ½·g·t².

The sensors run on one processor core and the network on the other. If a message broker does not answer, only the network side waits, and the seal goes on watching.

### **2. Signed records and the hash chain**

Each event becomes a 53-byte record:

```plaintext
device ID (4 B) | counter (4 B) | time (4 B) | event (1 B) | 4 sensor values (8 B) | previous tag (32 B)
```

```plaintext
tag_i = HMAC-SHA256(K, record_i)          record_i contains tag_(i-1)
```

The record and its tag are appended to flash (LittleFS) and sent over Wi-Fi/MQTT when a network is available; records written while offline follow later from the log. Editing a record changes its tag. Deleting or reordering records breaks the counter sequence and the chain links. The device ID and counter are inside the signed data, so a log copied from another seal, or an old copy of this one, is rejected.

As in our earlier FPGA HMAC design, the key blocks (K ⊕ ipad) and (K ⊕ opad) are compressed once at start-up and kept as **midstates**; the raw key is then wiped from RAM. A 53-byte record plus SHA-256 padding fits in one 64-byte block, so each record costs exactly **two SHA-256 compressions**. Our test suite checks this count.

### **3. ECDSA hand-over signatures**

When somebody takes the box over, the courier types the name and ID on a phone. The seal writes a HANDOVER record with a hash of that person and signs

```plaintext
SHA-256("SSE1" | device ID | counter | tag)
```

with its ECDSA P-256 private key. The control room stores only the public key. Anyone holding the HMAC key (including the control room) could in principle forge HMAC tags, but nobody except the seal can produce these signatures.

### **4. Keys from tested noise**

At its first start, the ESP32 reads 1,024 bytes from its hardware random number generator and tests them: the same value five times in a row, a value that comes up too often, and a bit that leans to one side. If a test fails, the seal makes no key and stops. Otherwise, 768 more bits are mixed with SHA-256 into the 256-bit HMAC key, and the ECDSA key pair is made. At enrolment the HMAC key leaves the board **once**, over USB, together with the public key.

On the prototype, holding the button shows the noise live on the OLED, with the test result. The website lets visitors break the generator and see the tests catch it.

### **5. Opening codes from Google Authenticator**

The seal derives a phone secret from its key and shows it once, at enrolment, as a QR code on the website. From then on, the authenticator app and the seal work out the same 6 digits every 30 seconds (RFC 6238):

```plaintext
code = 6 digits of HMAC-SHA-1(phone secret, Unix time / 30)
```

They never exchange anything, so no internet is needed. Each code works once. Turning the clock back does not revive an old code. After three wrong codes the seal pauses for a minute, doubles the pause each time, and signs what happened.

### **6. Tracking**

* **Over Wi-Fi/MQTT** the seal sends its records and readings live. Records with a wrong signature are not even stored.
* **Over a courier's phone** the records go from the seal by Bluetooth to the phone and from there, encrypted with AES-256-GCM, to the control room. The phone adds the place, and the seal signs it.
* **A phone can also be the seal** for a demonstration. It runs the same C code with its own motion sensor and GPS.

### **7. Ways to check**

* **Website:** recomputes every tag, checks the chain, counters, heartbeat gaps and ECDSA signatures, and shows the timeline, the map and the first broken record. It runs in the visitor's browser and keeps working without internet after the first visit.
* **Custody report:** a printable page with all records, hand-overs, findings and the SHA-256 value of the log file.
* **OLED code, offline:** a 6-digit code, the RFC 4226 truncation of HMAC(K, "SSC1" | chain head). The website shows which code the OLED should read.
* **Bluetooth:** a random 16-byte challenge that only the enrolled seal can answer.
* **Python tools:** the same check on a laptop, written separately.

### **8. Attack tests**

The website lets anyone try 15 tricks on a simulated seal that runs the real C code. In our tests, 14 of them were caught or refused:

| Attack | Result | How it is caught |
| --- | --- | --- |
| Edit a reading | LOG FORGED | the tag no longer matches the record |
| Delete the lid-opening records | LOG FORGED | counter gap and broken chain link |
| Swap two records | LOG FORGED | counter order and chain link |
| Cut the end of the log | LOG FORGED | it ends before the last record already received |
| Cut the beginning of the log | LOG FORGED | it does not start with a sealing record |
| Rebuild a clean chain with a guessed key | LOG FORGED | no tag matches |
| Rebuild it with the real HMAC key (an insider) | LOG FORGED | the ECDSA hand-over signatures do not fit |
| Use another seal's log | LOG FORGED | wrong device ID inside the signed records |
| Open the lid, in light or in darkness | TAMPERED | light sensor, lid switch |
| Pull the battery first | TAMPERED | missing heartbeats and a signed POWER LOSS record |
| Guess the opening code, or use an old one | refused | a pause after three wrong codes, each code only once |
| Repeat a recorded switch-off command | refused | the token fits only the old end of the chain |
| Open in darkness, without a jolt, holding the switch down | **not noticed** | a limit of the sensors |

### **9. The box**

The box holds the electronics in front and the evidence behind a wall. The light sensor looks through slots into the evidence compartment. A screw in the lid presses the switch about 3 mm before the lid is shut. The front leans back, so the screen can be read from above. Two loops beside the strap take a numbered plastic seal or a cable tie. The files for printing are in `cad/`.

---

## Usage Instructions

The full guide with the test plan is in `docs/deployment-guide.md`. The website does steps 1 to 4 with buttons, in Chrome or Edge on a computer.

**1. Install the firmware.** Website, *Build it*, "Install SealSense". Or open `firmware/sealsense/sealsense.ino` in the Arduino IDE, choose board **ESP32 Dev Module** and **Tools → Partition Scheme → Huge APP**, and upload.

**2. Check the boards.** In the Serial Monitor (115200 baud):

```plaintext
CHECK
BAND 15 40
```

`CHECK` lists every board that answers. `BAND` sets the temperature limits, here for a demo in a warm room.

**3. Enrol the seal** (once, over USB, before sealing):

```plaintext
cd verifier
pip install -r requirements.txt
python enrol.py --port COM5 --phone
```

**4. Connect it to Wi-Fi** (not needed for the seal to work):

```plaintext
WIFI <name><TAB><password>
NET
```

**5. Seal it.** Press the button and close the lid. After three dark seconds the OLED shows **INTACT**, and record 0 is signed.

**6. Hand it over.** On the courier's phone, or from a laptop:

```plaintext
python ble_check.py --handover "Officer A, ID 1042"
```

**7. Open it.** Type the 6 digits from Google Authenticator on the website or the phone, then open the lid within 2 minutes.

**8. Check on arrival.** Compare the OLED code with the website, or read the whole log without a network:

```plaintext
python ble_check.py --log
```

**Try it without hardware:**

```plaintext
python simulate_seal.py --tamper
python attack_demo.py demo_trip.log all
```

Signing a record on the seal (`seallog.c`, simplified):

```c
uint32_t seal_append(seal_chain *ch, const hmac_sha256_key *k, uint32_t t,
                     uint8_t event, const int16_t v[4],
                     uint8_t rec[REC_LEN], uint8_t tag[TAG_LEN])
{
    uint32_t ctr = ch->next_counter;
    put_be32(rec + 0, ch->dev_id);
    put_be32(rec + 4, ctr);
    put_be32(rec + 8, t);
    rec[12] = event;
    for (int i = 0; i < 4; i++) { rec[13 + 2*i] = (uint16_t)v[i] >> 8; rec[14 + 2*i] = (uint8_t)v[i]; }
    memcpy(rec + 21, ch->last_tag, TAG_LEN);       /* link to the previous record */
    hmac_sha256_mid(k, rec, REC_LEN, tag);         /* two SHA-256 compressions    */
    memcpy(ch->last_tag, tag, TAG_LEN);
    ch->next_counter = ctr + 1;
    return ctr;
}
```

Checking the chain on the verifier (`sealsense_core.py`, simplified):

```python
for r in records:
    if not hmac.compare_digest(record_tag(key, r.raw), r.tag):
        report("LOG FORGED", "record #%d: tag does not match" % r.ctr)
    if r.ctr != prev_ctr + 1 or r.prev != prev_tag:
        report("LOG FORGED", "record #%d: chain broken" % r.ctr)
    prev_ctr, prev_tag = r.ctr, r.tag
```

---

## Tech Stack

* **Hardware:** ESP32 WROOM-32 development board with the same sensors as the MYOSA Mini IoT kit (MPU6050, BMP180, APDS9960, SSD1306 OLED); buzzer, LED, lid microswitch; 3.7 V Li-Po with fuse, power switch, TP4056 charger and MT3608 boost converter; 3D-printed box
* **Firmware:** Arduino IDE, ESP32 Arduino core 3.3 or 4.0, MYOSA Arduino libraries, our own portable C code for SHA-256, HMAC, records, detection, opening codes and random-number tests, PSA Crypto (ECDSA P-256), LittleFS, Preferences (NVS), FreeRTOS
* **Communication:** I²C, SPI, Wi-Fi with MQTT (PubSubClient), Bluetooth Low Energy
* **Website:** plain JavaScript without a framework, WebAssembly (the seal's own C code), Web Crypto, Web Serial, Web Bluetooth, three.js, Leaflet with OpenStreetMap, GitHub Pages
* **Tools for a laptop:** Python 3, Flask dashboard, paho-mqtt, pyserial, cryptography, bleak
* **Standards:** SHA-256 (FIPS 180-4), HMAC (RFC 2104, test vectors RFC 4231), HOTP and TOTP (RFC 4226, RFC 6238), ECDSA P-256 (FIPS 186-5), AES-GCM

---

## Requirements / Installation

**Website:** nothing to install. For your own copy:

```bash
python -m http.server 8000
```

**Firmware (Arduino IDE 2.x)**

* ESP32 board package (Espressif), 3.3.x or 4.0.x
* MYOSA Arduino libraries: https://github.com/myosa-sensors/arduino-libraries
* PubSubClient by Nick O'Leary (Library Manager)

**Python tools (PC)**

```bash
pip install -r verifier/requirements.txt
```

**Tests (PC, no hardware)**

```bash
sh tests/run_tests.sh
```

---

## File Structure (Optional)

```
/myosa-sealsense
  ├─ myosa-sealsense.md            this blog
  ├─ sealsense-*.jpg / *.png       images
  ├─ index.html  site/  courier/   the website and the phone page
  ├─ firmware/
  │   ├─ sealsense/                the seal: sealsense.ino, config.h, five portable C files
  │   ├─ release/                  ready-made files for the installer
  │   └─ sensor_test/              first check of every sensor module
  ├─ cad/                          print files (STL, 3MF, STEP), labels, order for the print lab
  ├─ hardware/carrier/             circuit board that replaces the breadboard later (KiCad)
  ├─ docs/
  │   ├─ deployment-guide.md       wiring, installation, test plan, demo script
  │   ├─ box-guide.md              putting the box together
  │   ├─ design.md                 formats, cryptography, limits, what was tested
  │   ├─ parts.md                  parts
  │   └─ diagrams/draw.py          draws the diagrams
  ├─ verifier/                     Python tools: enrol, dump, Bluetooth check, dashboard, attacks
  ├─ tests/                        test vectors, browser tests, ESP32 emulator, MQTT network test
  └─ tools/                        builds the WebAssembly, the 3D data and the offline copy
```

---

## License (Optional)

MIT License.

---

## Contribution Notes (Optional)

Issues and pull requests are welcome. `sealcrypto.c`, `seallog.c`, `sealotp.c` and `sealrng.c` are plain C with no platform code, so any MYOSA project can reuse them to sign its own sensor data. Please run `tests/run_tests.sh` before sending changes. Other people's work in this repository is listed in `THIRD-PARTY.md`.
