# Carrier board

A circuit board that replaces the breadboard. The ESP32 plugs into two sockets, and every sensor gets its own plug. There are two plugs for the screen: J10 for a screen with 7 pins, J1 for one with 4 pins. Use only one of them.

**Nobody has built this board yet.** It has been drawn and checked by computer only: KiCad's rule check finds no errors, the board matches the circuit diagram pin by pin, and the finished copper file has no shorts and no breaks. Get the seal working on the breadboard first.

![The carrier board with its parts](../../site/img/carrier.webp)

| File | What it is |
| --- | --- |
| `sealsense-carrier-gerbers.zip` | Gerber and NC drill files. Send this to the board maker |
| `sealsense-carrier-schematic.pdf` | Circuit diagram |
| `parts.csv` | What to buy, and where each part goes |
| `sealsense-carrier.kicad_pro` | The project, for KiCad 7 or newer |

## Order it

**One copper layer, on the bottom.** 99 x 54 mm, 1.6 mm thick, copper 35 µm. The parts sit on the top, and no wire bridges are needed. The thinnest track is 0.8 mm, the smallest gap 0.4 mm and the smallest hole 0.8 mm, so a college lab can make it too. The holes are not plated.

## Build it

1. **Measure your ESP32 board.** Take the distance from the middle of one pin to the middle of the pin opposite. It must be 22.86 mm. Boards with 25.4 mm do not fit.
2. **Parts go on the printed side, solder goes on the copper side.** Start with the flat ones: resistors, then the diode with its stripe at K, then the two small capacitors.
3. **Pin headers and white sockets next.** Plug the ESP32 into its two sockets while you solder them, so that they stand straight. Then pull it out again.
4. **Round capacitors last.** The long leg goes to +.

## Before you switch it on

1. Leave the ESP32 out. Set a multimeter to beep and touch GND and 3V3, then GND and 5V. Neither may keep beeping.
2. Set the booster to 5.0 V, check + and - on its cable, and plug it in. Between 5V and GND there must be 4.6 to 4.9 V, because the diode takes a little.
3. Unplug the booster. Put the ESP32 in with its USB socket to the left and connect the USB cable.
4. Connect the sensors one at a time. **Go by the names, not by the order of the pins:** sensor boards don't agree on the order. Type `CHECK` after each one. On the 7-pin plug the names from left to right are CS, DC, RES, D1, D0, 3V3, GND. Your screen may have them the other way round, so follow each wire from name to name.

The battery with its fuse, charger, power switch and booster is not on this board.

## In the printed box

The board takes less floor than the breadboard, and the ESP32 stands about 6 mm higher. Put it on four 5 mm spacers and tape those to the floor. The USB socket points to the left. The box was drawn for the breadboard, so try the fit before you glue anything, above all the space between the CLOCK plug and the back of the screen.
