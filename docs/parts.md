# Parts

Everything is a common module that shops in India sell. Buy the exact type where the last column asks for it.

| Part | What it does in the seal | Watch out for |
| --- | --- | --- |
| ESP32 board, 38 pins, ESP-WROOM-32 (NodeMCU-32S) | Runs the program, makes and keeps the keys, Wi-Fi and Bluetooth | An ESP32-S3, C3 or ESP8266 will not run this firmware |
| MPU6050 (GY-521) | Motion: knocks, falls, tilt | |
| BMP180 (GY-68) | Temperature, air pressure | A BMP280 is not the same and will not answer |
| APDS9960 | Light inside the box | The 3.3 V version |
| OLED 0.96 inch, SSD1306, with 7 pins (SPI) or 4 pins (I²C) | State and 6-digit check code | 27 to 28 mm wide, or it will not fit the box. The program finds out by itself which one is connected |
| Micro switch with lever, KW10 or KW12 | Second, independent sensor for the lid | Pins COM, NO, NC |
| Active buzzer module, 3 pins | Sound at an event | "Active", not "passive" |
| Red LED 5 mm and a 220 Ω resistor | Blinks at an alert | |
| Breadboard with 830 holes | Holds and connects everything | 165 x 55 mm |
| Jumper wires | 25 male to female, 6 male to male | |
| USB cable for data | Program, enrolment, power on the table | Some cables only charge |
| 3.7 V Li-Po battery, 1000 mAh, with protection board | Power on the road | At most 50 x 34 x 10 mm. Shops don't agree on the polarity of the plug: measure it |
| TP4056 charger with protection, USB-C | Charges the battery | Six solder pads: B+, B−, OUT+, OUT− and the input. Swap R3 for 2.4 kΩ |
| MT3608 booster | Makes 5 V from the battery | Set it to 5.0 V before you connect the ESP32 |
| Rocker switch KCD11, 10 x 15 mm | Battery on and off | |
| Resettable fuse (PTC), 1.1 A | Limits the current if something shorts | 1.5 A works too |
| 2.4 kΩ resistor (SMD), battery socket with leads, Kapton tape, heat-shrink tube | A safer battery supply | |
| Four M3 x 8 mm screws, cable tie 2.5 mm, foam tape, hot glue, super glue | The box | |
| About 300 g of PLA or PETG | The box, see `cad/print-order.pdf` | Black for the body and the lid |
| DS3231 clock module (not needed) | Keeps the time through a power cut | Goes on the same four wires. AD0 of the MPU6050 must then be at 3.3 V |

These are the same sensors as in the MYOSA Mini IoT kit, so the firmware also runs with the kit's boards. There, the buzzer is on GPIO 12: change `PIN_BUZZER` in `config.h`.

The breadboard can later be replaced by our own circuit board. Its parts are in [`hardware/carrier/parts.csv`](../hardware/carrier/parts.csv).
