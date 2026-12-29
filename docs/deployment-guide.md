# From a bag of parts to a seal that is watching

Every step ends with a check. Go on only when it passes. Most steps can also be done on the website, under [Build it](https://praaveen007.github.io/myosa-sealsense/#build), in Chrome or Edge on a computer.

## 1. Wire it on the table

You need the [parts](parts.md) without the battery and the box. The USB cable gives the power.

**The [wiring guide](wiring-guide.pdf) shows every step on the breadboard, hole by hole.** The same pictures are on the website, under Build it.

![Circuit](../sealsense-circuit.png)

| Board | to 3V3 | to GND | SDA to | SCL to | Signal |
| --- | --- | --- | --- | --- | --- |
| MPU6050 | VCC and AD0 | GND | GPIO 21 | GPIO 22 | |
| BMP180 | VIN | GND | GPIO 21 | GPIO 22 | |
| APDS9960 | VCC | GND | GPIO 21 | GPIO 22 | |
| Screen with 7 pins | VCC | GND | | | D0 to GPIO 19, D1 to 18, RES to 17, DC to 16, CS to 4 |
| or screen with 4 pins | VCC | GND | GPIO 21 | GPIO 22 | |
| Lid switch | | COM | | | NO to GPIO 33 |
| Buzzer | VCC | GND | | | I/O to GPIO 25 |
| LED | | short leg | | | long leg through 220 Ω to GPIO 2 |

Give the sensor boards 3.3 V, never 5 V.

The screen with 7 pins speaks SPI, not I²C. Since version 2.3.0 the seal uses it by itself when no screen with 4 pins answers. It can't answer, so the check can't confirm it: look whether it shows text.

**Check:** nothing gets warm after a minute on the USB cable.

## 2. Put the program on the chip

**With the website (easiest):** open Build it, press "Install SealSense" and choose the port called CP2102 or CH340. Answer "Erase device" with yes the first time. For an update, answer no: erasing deletes the keys and the log.

**With the Arduino IDE 2:**

1. *File, Preferences, Additional boards manager URLs:* `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. *Boards Manager:* install **esp32 by Espressif Systems**, version 3.3.x or 4.0.x.
3. Copy the folders AccelAndGyro, BarometricPressure, LightProximityAndGesture and OLED from the [MYOSA Arduino libraries](https://github.com/myosa-sensors/arduino-libraries) into `Documents/Arduino/libraries`.
4. *Library Manager:* install **PubSubClient** by Nick O'Leary.
5. *Tools:* board **ESP32 Dev Module**, partition scheme **Huge APP (3MB No OTA/1MB SPIFFS)**.
6. Open `firmware/sealsense/sealsense.ino` and upload it. You don't have to change `config.h`.

If "Failed to connect" appears, hold the BOOT button on the board while the upload starts.

**Check:** the Serial Monitor (115200 baud) shows `SealSense 2.3.0 starts`, then `first boot: generating keys`, `random numbers tested`, and `ready, device` with the number of your seal.

## 3. Check every sensor

Type `CHECK` in the Serial Monitor, or use step 4 on the website.

**Check:** `"oled":1,"imu":1,"bmp":1,"apds":1`. A screen with 7 pins gives `"oled":2`. Type `LIVE 1` and watch the values: `lux` falls when you cover the light sensor, `lid` changes when you press the switch, `g` jumps when you knock. `LIVE 0` stops it.

If a board is missing, upload `firmware/sensor_test/sensor_test.ino`. It scans the wires and says PASS or FAIL for each part.

## 4. Clock and temperature limits

The website and `enrol.py` set the clock by themselves. By hand: `TIME 1798090000`, with the seconds from [unixtimestamp.com](https://www.unixtimestamp.com).

For a demo in a warm room, type `BAND 15 40`, or the seal reports the room as too warm for vaccines. `BAND 2 8` brings the medicine limits back. The limits stay in the seal, and nobody can change them while it is watching.

## 5. Enrol the seal, once

On the website: step 5, then "Save the key file". With Python:

```
cd verifier
pip install -r requirements.txt
python enrol.py --port COM5 --phone
```

**Check:** `enrolled seal`, and a file `devices.json`. Whoever has this file can forge records of this seal. It must not go into the repository or a chat; `.gitignore` keeps it out.

The seal gives its signing key away only once. If the file is lost, type `FACTORY` while the seal is not watching. That makes new keys and deletes the log.

## 6. The opening code on your phone

Scan the QR code from step 5 with Google Authenticator. Then hold the BOOT button for a second, twice, until the screen says "Opening code".

**Check:** the phone and the screen show the same 6 digits at the same moment. If they don't, set the clock again.

The phone and the seal never talk to each other. Both know the same secret and both know the time, so it also works without internet. After a power cut the seal has lost the time: a laptop, a phone or Wi-Fi sets it again, or a DS3231 module keeps it.

## 7. Wi-Fi, if you like

Step 6 on the website, or in the Serial Monitor: `WIFI <name><TAB><password>`, then `NET`. Only 2.4 GHz networks work, and a phone hotspot is fine. The password is kept in the board, never in the code.

**Check:** `NET` shows `"wifi":1` and `"mqtt":1`. On the website, Track, Wi-Fi shows the readings every 3 seconds.

## 8. Seal it

Press BOOT for a moment, close the lid (or cover the light sensor and hold the switch down), and wait 3 seconds.

**Check:** one beep, the screen says **INTACT**, and record 0 is there.

> **While the seal is watching, don't plug in the USB cable.** Opening the port can restart the board, and the seal signs that as a power loss. Use Bluetooth or Wi-Fi.

To switch it off, press "Switch the seal off" on the website under Track (with the cable or Bluetooth, in the browser that has the key), or type the line `DISARM <token>` from the dashboard. A token works only once.

The website keeps the result of the trip after that, so a tampered trip still says TAMPERED. Seal it again, and the new trip gets its own verdict. The earlier trips stay in the log and are named below it.

## 9. Put it into the box

Follow [box-guide.md](box-guide.md). Test everything on the table once more before you close the sensor bar.

## 10. Test plan

Write down what you measured, with a photo or a short clip. These results go into the report.

| No. | Do this | Expected | Measured |
| --- | --- | --- | --- |
| T1 | Seal it | INTACT, record 0 | |
| T2 | Wait 11 minutes | 2 heartbeats, 5 minutes apart | |
| T3 | Knock on the box | SHOCK, state ALERT | |
| T4 | Drop it 20 cm onto a cushion, 10 times | DROP with a height near 20 cm, how many out of 10? | |
| T5 | Lay it on its side for 5 s | TILT | |
| T6 | Open the lid in a lit room, 10 times | LID SWITCH and LID LIGHT, 3 beeps, TAMPERED | |
| T7 | Open the lid in a dark room | LID SWITCH | |
| T8 | Switch the battery off for a minute | POWER LOSS, TAMPERED | |
| T9 | Hold BOOT for 2 s, or sign with a name on the phone | HANDOVER, signature valid | |
| T10 | Type the code from the phone, then open | AUTH OPEN, the opening counts as allowed | |
| T11 | Type a wrong code 3 times | WRONG CODE, then a pause of a minute | |
| T12 | Compare the 6 digits on the screen with the website | the same | |
| T13 | Switch the hotspot off for 10 minutes, then on | the missing records arrive | |
| T14 | Save the log, change one digit, load it under Track, Log file | LOG FORGED, with the number of the record | |
| T15 | Switch it off with an old token, then with a new one | refused, then accepted | |
| T16 | Put it into a fridge for 15 minutes, limits 2 to 8 °C | the temperature falls into the band | |

Too many or too few alarms? Change `SHOCK_G`, `LIGHT_LUX`, `TILT_LIMIT_DEG` and the others in `config.h`, and upload again.

## 11. Numbers for the report

| Number | How |
| --- | --- |
| Time to sign a record and a hand-over | `BENCH`: our own HMAC, the library's HMAC, ECDSA |
| Longest pause between two looks at the sensors | `CHECK`, value `pause_ms`, after an hour of watching with Wi-Fi on |
| Delay from the opening to TAMPERED on the screen | film both in slow motion and count the pictures |
| Battery life | full battery, limits 15 to 40 °C, note when it switches off, with and without Wi-Fi |
| Bluetooth range | walk away with the phone until the connection breaks |
| Drop height | T4: average and spread of the 10 heights |

## 12. Demo in three minutes

1. **The problem (20 s).** Five days without an explanation, and two convictions were set aside.
2. **Seal it (20 s).** INTACT on the screen. The website shows the same 6 digits.
3. **Rough hands (30 s).** Knock and drop. ALERT, with the height of the fall.
4. **Hand it over (20 s).** A judge types a name on the phone. The website shows the signature.
5. **Open it the right way (30 s).** The code from Google Authenticator, then the lid. No alarm.
6. **Open it the wrong way (20 s).** Three beeps, TAMPERED.
7. **Try to hide it (30 s).** Change a record on the website. LOG FORGED, and it names the record.
8. **Limits (10 s).** Say the one trick that works, before a judge finds it.

If the box fails on the day, the website does steps 2 to 7 without it. The phone page turns any phone into the seal.

## 13. Until the deadline

The blog has to be online by **10 January 2027, 23:59 AoE**. We aim for 7 January.

| Days | Work |
| --- | --- |
| 24 to 26 December | Send the box to the print lab, buy the missing small parts, steps 1 to 3 |
| 27 and 28 December | Steps 4 to 8, tests T1 to T15 on the table |
| 29 to 31 December | Box and battery, together with the lab |
| 1 to 3 January | All tests again in the box, the numbers of section 11 |
| 4 and 5 January | Photos and the video |
| 6 January | Put the numbers, photos and the video into `myosa-sealsense.md` |
| 7 January | Submit the form |

Pictures still to come, all in the main folder: `sealsense-hardware.jpg` (the open box from above), `sealsense-oled-tampered.jpg` (the screen after an opening) and `sealsense-demo.mp4` (1 to 3 minutes, at most 1080p, H.264).

## 14. When something doesn't work

| What you see | What to do |
| --- | --- |
| A board is missing in `CHECK` | Check VCC, GND, SDA and SCL. AD0 of the MPU6050 must go to 3.3 V |
| `"bmp":0`, but the wires are right | It may be a BMP280. Look at the print on the board |
| The website can't open the port | Close the Serial Monitor and other tabs. Install the CP210x or CH340 driver |
| `STOPPED` on the screen | The random numbers failed their test. Switch it off and on. If it stays, the chip is faulty |
| It never starts watching | The lid switch is not pressed, or more than 5 lux get in |
| "Light in the box" with the lid shut | A gap lets light in. Close it with black tape |
| Opening code always wrong | The clock is off. Set it, then compare on the screen |
| `"wifi":1` but `"mqtt":0` | The network blocks port 1883, as many colleges do. Use a phone hotspot |
| Bluetooth doesn't find the seal | Use Chrome, on Android with the location switched on. The seal takes one connection at a time |
| It restarts when Wi-Fi starts | Weak power: use a better cable, or charge the battery |
