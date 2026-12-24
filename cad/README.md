# The box

It holds the seal's electronics in front and the evidence behind them. We drew it for our own boards (see the component list), so measure yours before you print.

| File | What it is |
|---|---|
| `print-order.pdf` | One page for the print lab: pieces, material, colour, settings |
| `stl/` | One file per part, already lying the right way up. Print `hinge_pin.stl` twice |
| `sealsense-box-plate-*.3mf` | The same parts laid out on a 220 x 220 mm bed, with their settings |
| `step/` | The parts for editing in Fusion, FreeCAD or SolidWorks |
| `sealsense-box.step.zip` | The whole box with all boards in place |
| `sealsense-labels.pdf` | Labels and the card for the lid. Print at 100 % |

## Measure first

- Screen module: 27 to 28 mm wide
- Breadboard: 165 x 55 mm (the 830-hole size)
- Battery: at most 50 x 34 x 10 mm
- Power switch: KCD11, the 10 x 15 mm rocker, for a hole of 13.6 x 9 mm
- ESP32 board: 38 pins, 25 to 28 mm wide

The other boards have about 1 mm to spare on each side.

## Settings

Body, lid and plug in a dark colour, because light plastic glows inside and the light sensor sees it. Layer 0.2 mm, no supports. Body and lid: 3 walls, 25 % infill. Everything else is solid. The bar is best in PETG, because the charger on it gets warm.

About 300 g of filament. PrusaSlicer estimates 25 hours at slow Ender-3 speeds.

## What was checked, and what wasn't

The shapes were checked by computer: closed solids, no parts through each other with the lid shut or open, no supports needed, and a stress test of the strap (estimated to hold 6 times the pull of a finger). Nobody has printed or built the box yet. Have someone who knows batteries and 3D prints look over the design and your build before you use it.

The steps for putting it together, with every wire, are on the website under Build it.
