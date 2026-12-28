# Building the box

The steps for the printed box, in order. The [3D model](https://praaveen007.github.io/myosa-sealsense/#model) shows every part and every wire, and `cad/` holds the print files. Get everything working on the table first: see [deployment-guide.md](deployment-guide.md).

**Do the battery steps with a lab assistant or teacher who knows Li-Po batteries, and let them look over the design first.** The box has only been checked by computer. You can also leave the battery out and run the box from a USB cable, through the slot in its side.

## Before you start

* **Measure your boards first.** Sellers' boards differ. Check these with a ruler before you print: screen 27 to 28 mm wide, breadboard 165 x 55 mm, battery up to 50 x 34 x 10 mm. The other boards have about 1 mm to spare on each side.
* **Test everything on the table.** Wire the electronics on the breadboard and run them from the USB cable. Leave the battery out until every sensor works.
* **Plan the battery part with the lab.** Do the steps with the battery together with a lab assistant or a teacher. You can also leave the battery out and run the box from a USB cable through the slot in its side.

## What you need

| Item | Notes |
| --- | --- |
| Printed parts | Files in `cad/stl/`, about 300 g of filament. Body, lid and plug in black, because light plastic lets room light through. The bar in PETG if you can, because the charger on it gets warm. |
| Four M3 x 8 mm screws | Three hold the bar, one in the lid presses the switch |
| Jumper wires | 22 male to female, 4 male to male |
| Rocker switch KCD11, 10 x 15 mm | Battery on and off |
| Resettable fuse (PTC), 1.1 A | Goes into the battery's red lead. 1.5 A works too |
| Resistor, 2.4 kΩ (SMD) | Replaces R3 on the charger |
| Battery socket with leads, 2 pins | The kind that fits your battery's plug, often JST-PH |
| Kapton tape and heat-shrink tube | For every bare joint and pad of the battery supply |
| Cable tie, 2.5 mm wide | Holds the charger on the bar |
| Foam tape, hot glue, super glue | Tape for the boards and the battery, super glue for the strap |
| Labels | Print `cad/sealsense-labels.pdf` at 100 % |

Tools: multimeter, soldering iron, cross-head screwdriver, craft knife, ruler.

## Steps

1. **Slide the screen into its rails.** The glass faces the window and the pins are at the top. Push it down to the stop. The rails were drawn for a screen with 4 pins, so try one with 7 pins before you glue anything. Check that the picture is centred, then add a drop of hot glue.
2. **Push the LED in from inside.** The collar stops at the wall.
3. **Turn the breadboard in, back edge first.** Plug the ESP32 in first, with its USB socket to the left. Tilt the board and put its back edge in under the brackets. Lower the front, then push it forward under the slope. Peel off the paper before you press it down. Tape the buzzer on top.
4. **Put the boards on the sensor bar.** Each black bed has the name of its board. The pins go down through the slots. Pull a cable tie through the two small slots and over the charger's USB socket. A little hot glue at two corners holds each of the others. Press the motion sensor down flat, because it has to move with the box.
5. **Snap the power switch into the bar.** Push it in from the top until its clips click. If the hole is tight, trim it with a craft knife. Leave it switched off.
6. **Fix the lid switch to its plate.** Push two short pieces of filament through the holes and melt the ends flat. The upper holes fit the small KW10, the lower ones a 20 mm switch.
7. **Solder the lid switch.** COM goes to GND, NO goes to GPIO 33. The third pin stays free.
8. **Slow the charger down.** Swap the charger's resistor R3 (marked 122) for 2.4 kΩ. It then charges with 0.5 A, not 1 A. That is gentler on a 1000 mAh battery, and the charger stays cooler. The resistor is tiny, so let the lab do this if you haven't soldered such parts before.
9. **Solder the battery supply.** Never solder on the battery itself. Its socket gets the wires. Red: socket, fuse, then B+. Black: B-. OUT+ goes to the power switch, and from there to the booster's VIN+. OUT- goes straight to VIN-. Put heat-shrink tube over every joint.
10. **Tape over the bare pads.** Cover the solder pads of the charger and the booster with Kapton tape. A key, a screw or a loose wire must not be able to touch two of them.
11. **Stand the battery in its pocket.** Tape its flat side to the wall and lead the wires out through the gap. Keep screws, pins and wire ends away from it. Leave it unplugged for now.
12. **Stick the booster beside it.** The small screw faces up, so that you can still reach it.
13. **Wire the ESP32 to the rails.** Red is 3.3 V, black is GND, blue is SDA (GPIO 21), yellow is SCL (GPIO 22). Use the two rails at the back. The front ones are hard to reach under the slope.
14. **Wire the screen and the sensors.** The three sensors share the same four lines, and so does a screen with 4 pins. A screen with 7 pins has its own five signal wires, see the [wiring guide](wiring-guide.pdf). Give all of them 3.3 V, never 5 V. The motion sensor's AD0 pin also goes to 3.3 V.
15. **Wire the buzzer and the LED.** Buzzer signal to GPIO 25. LED long leg through the 220 ohm resistor to GPIO 2, short leg to GND.
16. **Check the supply, then plug in the battery.** Do this with the lab, and with the power switch off. Measure the battery's plug: plus has to meet the wire that goes to B+. Some shops wire it the other way round. Plug it in, pull the red wire off the ESP32's 5V and switch on. Turn the booster's screw until it gives 5.0 V. Switch off, then put the red wire back.
17. **Lay the bar in, back edge first.** The back edge goes under the three hooks. Then lower the front.
18. **Screw the bar down.** Three M3 x 8 mm screws. Stop as soon as they are snug.
19. **Glue the strap to the lid.** The two pegs keep it straight. Press it down for a minute.
20. **Glue the card inside the lid.** It carries the QR code to the website and the rules for the person who opens the box.
21. **Turn the switch screw in.** Leave its head about 1.5 mm below the boss. You set it exactly in a later step.
22. **Hang the lid.** Push both pins in from the outside until their tips snap out.
23. **Stick the evidence label on.** It goes on the front, to the left of the strap.
24. **Close the cable slot.** The black plug slides into the slot from above and keeps the light out. The closed lid holds it in. For a demo on a USB cable, lay the cable in the slot and push the yellow plug in over it. Keep the other plug in the box.
25. **Set the switch, then load the box.** Close the lid slowly and listen for the click. Turn the screw until it clicks about 3 mm before the lid is shut. The sensor test must then say that the lid is closed. Use empty plastic tubes for the demo, not glass.
26. **Charge it switched off, with the lid open.** Switched on, the box draws power and the charger may never finish. Stay nearby, on a surface that can't burn, and unplug it when the light turns blue. Let the box dry first if it comes from a fridge. Never charge a battery that is swollen, bent or damaged.
27. **Carry it as a student project.** Switch it off, and stick on a label with your college, your name and your phone number. Don't leave it alone in a bus or a train: a box like this can scare people. Don't leave it in a parked car: heat bends the plastic and harms the battery.

## Then test it

Type `CHECK` in the Serial Monitor, or use step 4 under [Build it](https://praaveen007.github.io/myosa-sealsense/#build). With the lid shut it must report the lid as closed and the light as 0 to 2 lux. If the light is higher, look for a gap and close it with black tape.
