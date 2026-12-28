# How SealSense works

Team ByteForge, MYOSA 7.0 (IEEE Sensors Council, IEEE APSCON 2027). This document describes the firmware 2.3.0, the data formats, the cryptography, the checks and the limits. How to build one: [deployment-guide.md](deployment-guide.md).

## 1. What it has to do

A seal travels inside a box and writes down what happens to it. Nobody may be able to change, delete, reorder, replay or invent an entry without being noticed.

| No. | Requirement | How it is met |
| --- | --- | --- |
| R1 | Notice an opening | Light inside the box and a lid switch, independent of each other |
| R2 | Notice rough handling | Knock, fall with its height, tilt from the sealed position |
| R3 | Notice a broken cold chain | Temperature limits with a hold time |
| R4 | Every entry provably from this seal | HMAC-SHA256 tag with a key made inside the seal |
| R5 | No entry can go missing | Each record holds its number and the tag of the record before |
| R6 | Switching it off must show | A signed heartbeat every 5 minutes, and a signed record after a power loss |
| R7 | The control room can't forge a log either | ECDSA P-256 signature at every hand-over. The private key never leaves the chip |
| R8 | Check without internet | 6-digit code on the screen, USB cable, Bluetooth, saved log file |
| R9 | Only the right person may open or switch off | Opening code that changes every 30 seconds, one-time tokens |
| R10 | Say where the box was | The courier's phone gives the place, and the seal signs it |

![Architecture](../sealsense-architecture.png)

## 2. Hardware

ESP32 board (ESP-WROOM-32, 38 pins) with three sensor boards on one I²C bus at 400 kHz: MPU6050 (0x69), BMP180 (0x77) and APDS9960 (0x39). The SSD1306 screen is either on the same bus (4 pins, 0x3C) or on SPI (7 pins: D0 on GPIO 19, D1 on 18, RES on 17, DC on 16, CS on 4). At the start the firmware looks for a screen on I²C and uses SPI if none answers. A DS3231 clock (0x68) is possible but not needed. Lid switch on GPIO 33 with the internal pull-up, buzzer on GPIO 25, LED on GPIO 2, BOOT button on GPIO 0. The MPU6050 runs at ±8 g.

![Circuit](../sealsense-circuit.png)

## 3. Firmware

| File | Content |
| --- | --- |
| `sealcrypto.c` | SHA-256 and HMAC-SHA256 with prepared key states |
| `seallog.c` | Records, chain, check code, Bluetooth answer, tokens, hand-over digest |
| `sealdetect.c` | From sensor values to events |
| `sealotp.c` | Opening codes (RFC 6238) and the pauses after wrong ones |
| `sealrng.c` | Health tests of the random numbers |
| `sealsense.ino` | Boards, storage, radio, screen, commands |

The five C files know nothing about the ESP32. The same files run on the PC in the tests and, compiled to WebAssembly, in the website.

![Program flow](../sealsense-firmware-flow.png)

**Two processor cores.** The seal runs on core 1 and never waits for the network. Wi-Fi and MQTT run in a task of their own on core 0. A message broker that takes the connection and then says nothing can only hold up that task. `CHECK` reports the longest pause between two looks at the sensors (`pause_ms`).

**Writing order.** First the record goes into the log file, then the new end of the chain into the settings memory. If the power fails in between, the seal finds one record too many at the next start, checks its tag and carries on from there.

**Full log.** 896 KB hold about 10,400 records, or 36 days of heartbeats. After that the chain stops, so that everything up to there can still be checked, and the screen says LOG FULL.

**Requests from outside.** Anyone close by can ask for a hand-over or a location record over Bluetooth. There is a pause of 3 and 5 seconds between them, and the last tenth of the log is kept for the seal's own events.

## 4. Data

### Record, 53 bytes, big-endian

| Bytes | Field | Notes |
| --- | --- | --- |
| 0 to 3 | seal number | first 4 bytes of SHA-256 of the chip's address |
| 4 to 7 | record number | 0, 1, 2, … and never used twice |
| 8 to 11 | time | Unix seconds. Below 10⁹: seconds since the start, clock not set |
| 12 | event | table below |
| 13 to 20 | four values, int16 | depend on the event |
| 21 to 52 | tag of the record before | zeros in record 0 |

A record and its 32-byte tag take 85 bytes in `/seal.log`.

| Code | Event | Values | Counts as |
| --- | --- | --- | --- |
| 00 | ARMED | gravity x, y, z in cm/s², temperature x 100 | |
| 01 | HEARTBEAT | force in cm/s², tilt x 10, temperature x 100, lux | |
| 02 | SHOCK | the same, force at its peak | ALERT |
| 03 | DROP | fall in ms, height in cm, impact in cm/s² | ALERT |
| 04 | TILT | as HEARTBEAT | ALERT |
| 05, 06 | TEMP HIGH, TEMP LOW | temperature x 100, limit x 100, hPa x 10 | ALERT |
| 07 | TEMP OK | the same | |
| 08 | LID LIGHT | lux, limit, force, allowed? | TAMPERED if not allowed |
| 09 | LID SWITCH | open?, allowed? | TAMPERED if open and not allowed |
| 0A | AUTH OPEN | 1 gesture, 2 token, 3 opening code; seconds | |
| 0B | POWER LOSS | reason of the restart | TAMPERED |
| 0C | HANDOVER | 8-byte hash of the person's name and ID | signature checked |
| 0D | DISARMED | was tampered?, had alerts? | |
| 0E | TIME SYNC | what the clock showed before (4 bytes) | ALERT if moved by more than a minute |
| 0F | LOCATION | latitude and longitude x 10⁷ | |
| 10 | WRONG CODE | wrong codes in a row, pause in minutes | ALERT |

### Detection

| Event | Rule (all limits are in `config.h`) |
| --- | --- |
| Knock | more than 3 g. The peak counts, at most one record in 2 s |
| Drop | less than 0.35 g for at least 60 ms, then the impact. Height h = ½ · g · t² |
| Tilt | more than 45° from the sealed position for 2 s, measured only while the box is nearly still |
| Temperature | outside 2 to 8 °C for 60 s. `BAND` changes the limits while the seal is off |
| Light | more than 5 lux, twice in a row, in a closed box |
| Lid switch | open for 50 ms |
| Sealing | starts only after the lid has been shut and the box dark for 3 s |

## 5. Cryptography

![Records and chain](../sealsense-record-flow.png)

| What | How | Standard |
| --- | --- | --- |
| Tag of a record | HMAC-SHA256(K, record) | FIPS 180-4, RFC 2104 |
| Check code on the screen | 6 digits of HMAC(K, "SSC1", seal, number, tag) | cut as in RFC 4226 |
| Bluetooth proof | HMAC(K, "SSB1", seal, number, tag, 16 random bytes) | |
| Tokens for opening and switching off | HMAC(K, "SSD1", seal, number, tag, letter) | |
| Hand-over | ECDSA P-256 over SHA-256("SSE1", seal, number, tag) | FIPS 186-5 |
| Person | first 8 bytes of SHA-256("SSP1", name and ID) | |
| Phone secret | first 20 bytes of HMAC(K, "SSO1", seal) | |
| Opening code | TOTP: 6 digits of HMAC-SHA-1(phone secret, time / 30 s) | RFC 6238 |
| Line from the courier's phone | AES-256-GCM, key from a 128-bit secret in the QR code, HKDF-SHA256 | |

**Two runs of SHA-256 per record.** The two key blocks of HMAC are worked out once at the start, and the key itself is wiped from memory. A 53-byte record and its padding fit into one block. So each tag costs two runs, and a test counts them.

**The labels** (SSC1, SSB1, …) make sure that an answer to one question can never be used as an answer to another.

**Why two keys.** HMAC is fast, but the control room knows the same key and could sign a false log. ECDSA costs more, so it is used at hand-overs only. There the control room has just the public half: enough to check, useless for signing.

**Keys from noise.** At its first start, before the radio is on, the chip reads 1,024 bytes from its hardware generator and tests them: the same value 5 times in a row, a value that comes up too often, and a bit that leans to one side. The first two follow the idea of the health tests in NIST SP 800-90B. Only then are 768 more bits mixed with SHA-256 into the signing key. If a test fails, the seal makes no key and stops. The tests find a generator that has failed. They can't prove that a good one is random.

**Opening codes.** The seal accepts the code of this half minute, the one before and the one after, each only once. It remembers the newest one, so turning the clock back does not bring an old code back. After 3 wrong codes it pauses for a minute, then two, then four and so on, and signs that. Thirty days of guessing give 120 tries, a chance of about 0.04 %.

**The clock.** While the seal is watching, nobody can move its clock by more than a minute an hour. If a time server on the network moves it, the seal signs what it showed before, and the control room reports it.

## 6. Interfaces

**USB, 115200 baud:** `STATUS`, `CODE`, `CHECK`, `LIVE 1`, `NET`, `BENCH`, `TIME`, `ARM`, `HANDOVER [hash]`, `LOC`, `DUMP [from]`, `ENROL`, `DISARM`, `AUTH`, `OTP`, `TRNG`, `PAGE`, `BAND`, `FACTORY`, `WIFI`, `MQTT`. The list at the top of `sealsense.ino` explains them.

**MQTT:** `sealsense/<seal>/rec` `{"rec":hex,"tag":hex}`, `/ckpt` `{"ctr":n,"sig":hex}`, `/live` (readings, not signed) and `/cmd`. The only command is `SYNC n`, "send again from record n". The network can neither change the seal nor read a key.

**Bluetooth Low Energy,** service `5ea15e00-0000-4c3e-9b6a-5ea15e5e0000`: status (read), challenge (write 16 bytes), answer (read, with a signal when it is ready) and command (write). A command is one letter and its data, and the answer starts with the same letter and 1 for yes or 0 for no. The table is above `SVC_UUID` in `sealsense.ino`.

## 7. The check

![Verdict](../sealsense-verifier-flow.png)

The website and the Python tools use the same rules, written twice. The worst finding decides. A log must start with a sealing record, and it must reach the highest number that the control room has already received.

| Trick | What happens |
| --- | --- |
| Change a value | the tag no longer fits |
| Delete, reorder or insert records | a hole in the numbers and in the links |
| Cut off the end | the control room already knows a higher number, or holds a later signature |
| Cut off the beginning | the log doesn't start with a sealing record |
| Use another seal's log | wrong number, wrong key |
| Build a new log with a guessed key | no tag fits |
| Build a new log with the real key (an insider) | the hand-over signatures don't fit |
| Open it in the dark | the lid switch |
| Pull the battery, open, put it back | a power-loss record and a gap in the heartbeats |
| Guess the opening code | a pause after 3 tries, and a signed record |
| Turn the clock | at most a minute an hour, and it is signed |
| Fake Wi-Fi and a fake broker | it learns the signed records, and can't change the seal |

## 8. Limits

* **One trick works.** Whoever opens the box in the dark, without a jolt, and holds the switch down the whole time is not noticed.
* The seal notices an opening. It doesn't prevent one.
* It can't tell whether the contents were already fake when the box was sealed.
* If the end of a log was cut off and nobody received it live, only a later hand-over signature shows it.
* The place comes from the phone. The seal signs what the phone says.
* Anyone in Bluetooth range can read the log, but not change it. Over Wi-Fi, the records go through the broker without encryption.
* The keys lie in the chip's normal flash memory. Someone with a laboratory can read them out. Flash encryption and secure boot would prevent that, but they burn fuses for good, so they are off on the prototype. A product would also use a secure key chip.
* The sensors are not calibrated.

## 9. What was tested, and how

| Test | Result |
| --- | --- |
| SHA-256, HMAC, SHA-1 and TOTP against the published examples (FIPS 180-4, RFC 4231, RFC 6238) | pass |
| C code, Python and JavaScript against each other: tags, codes, answers, tokens, secrets | agree |
| Detection with calculated movements, light and temperature | pass |
| The real firmware in Espressif's ESP32 emulator, esp32 core 3.3.13 and 4.0.0: 50 checks, from the first start to a power cut, with sensor values typed in | pass |
| `enrol.py` and `dump.py` against the emulated board | pass |
| The network code with the real PubSubClient library and a real MQTT broker, on a PC: order, lost connection, silent broker | pass |
| Website and Bluetooth tool with stand-ins for the board | pass |
| **On the real board** | **not yet** |
| Sensor limits, battery life, radio range, signing time | **not measured yet** |

Run them with `sh tests/run_tests.sh`. The emulator test and the network test need extra tools, which their files name.
