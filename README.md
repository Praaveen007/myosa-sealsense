# SealSense

An electronic seal for evidence and medicine boxes. It notices when the box is opened, dropped or warmed, and signs every event so that nobody can quietly change the log.

**Try it in the browser: [praaveen007.github.io/myosa-sealsense](https://praaveen007.github.io/myosa-sealsense/)**

[![Watch the film](sealsense-film.jpg)](https://praaveen007.github.io/myosa-sealsense/#start/film)

The film is 2 minutes long. It is a computer animation made from our 3D model. The real box is still being built.

Made for MYOSA 7.0 (IEEE Sensors Council, IEEE APSCON 2027) by team ByteForge: Praaveen Hari G S and Indra Priyadharshani M G, mentored by Dr. Harikumar Rajaguru, Bannari Amman Institute of Technology, Sathyamangalam.

## What to look at

| | |
| --- | --- |
| [Website](https://praaveen007.github.io/myosa-sealsense/) | Open the box, follow it on a map, attack it, look into the cryptography, turn the 3D model, install the firmware |
| [Film](https://praaveen007.github.io/myosa-sealsense/#start/film) | The problem, the parts, the cryptography and who can use it, in 2 minutes |
| [`myosa-sealsense.md`](myosa-sealsense.md) | The report for MYOSA |
| [`docs/wiring-guide.pdf`](docs/wiring-guide.pdf) | Every wire on the breadboard, step by step |
| [`docs/deployment-guide.md`](docs/deployment-guide.md) | From a bag of parts to a seal that is watching, test plan, demo |
| [`docs/box-guide.md`](docs/box-guide.md) | Putting the box together |
| [`docs/design.md`](docs/design.md) | Formats, cryptography, limits, what was tested |
| [`docs/parts.md`](docs/parts.md) | Parts |
| `firmware/` | ESP32 program, sensor test, ready-made files |
| `cad/` | Print files, labels, STEP files |
| [`hardware/carrier/`](hardware/carrier/) | A circuit board that replaces the breadboard later |
| `verifier/` | Python tools for a laptop without internet |
| `tests/` | `sh tests/run_tests.sh` |

## Status, 25 December 2026

The firmware compiles and passes 50 checks in Espressif's ESP32 emulator, with sensor values typed in. The box is drawn and ready to print. A circuit board for a later version is drawn too, but not built. The real seal has not been tested yet, so sensor limits, battery life and radio range are still unmeasured.

## The website on your own computer

```
python -m http.server 8000
```

Open `http://localhost:8000`. It needs no build step. After a change, run `python tools/make_offline.py`, which updates the copy for use without internet.

## Licence

MIT, see [LICENSE](LICENSE). Other people's work in this repository: [THIRD-PARTY.md](THIRD-PARTY.md).
