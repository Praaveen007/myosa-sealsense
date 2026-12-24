# Ready-made firmware 2.2.1

The website installs these files with one button (Build it, step 3). They were built from `firmware/sealsense` with the esp32 core 3.3.13, board "ESP32 Dev Module", partition scheme "Huge APP (3MB No OTA/1MB SPIFFS)", flash mode DIO, 40 MHz.

There is no key and no password in them. Every board makes its own keys at its first start.

To install them without the website:

```
pip install esptool
esptool --chip esp32 --port COM5 write_flash 0x1000 bootloader.bin 0x8000 partitions.bin 0xe000 boot_app0.bin 0x10000 sealsense.bin
```

Installing a new version this way keeps the keys and the log. Erasing the chip first deletes both.
