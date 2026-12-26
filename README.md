# homekit-rf-ir-blaster

A native Apple HomeKit accessory firmware for the ESP32-S3 that transmits and learns sub-GHz RF and infrared. It pairs directly with the Apple Home app with no external bridge needed.

Control is over HomeKit only (encrypted and authenticated by HAP). Configuration is over a local, password-protected web UI served by the device.

## Features

- Dual-band sub-GHz RF (315 and 433 MHz) using two CC1101 radios, each permanently tuned to one band, so a learn listens on both at once and auto-detects the band.
- Infrared transmit with carrier detection on capture and matched-carrier playback.
- On-device learning for RF and IR, with rolling codes refused at learn time.
- Config-driven HomeKit accessories (Switch, Outlet, Light Bulb, Fan, Window Covering, Television), added and named from the web UI.
- Self-signed HTTPS config UI with login, CSRF protection, rate-limiting, and config export/import.
- OTA updates with a per-device password, image validation, and automatic rollback on an early-boot crash.
- Captive-portal onboarding for first-boot WiFi and HomeKit pairing; physical safe-mode and factory-reset recovery.

## Hardware

The reference build targets the Waveshare ESP32-S3-Zero (ESP32-S3FH4R2). A second target for a bare ESP32-S3-WROOM-1-N16R8 board is also included. The radio, infrared and LED pins, the crystal and the RF tuning are overridable with the build flags below, so a different pin map or crystal needs no source edits. The recovery button is fixed to GPIO0.

### Bill of materials (reference build)

- 1x ESP32-S3 board with native USB
- 2x CC1101 transceiver modules (one per band), each with a matching 315 MHz and 433 MHz quarter-wave antenna
- 1x carrier-preserving IR receiver (TSMP96000), which outputs the raw carrier so the firmware can measure each remote's carrier frequency
- 940 nm IR LEDs driven from the IR transmit line, optionally through a logic-level N-channel MOSFET per bank
- clean 5 V USB supply

The firmware drives a single IR transmit output; multiple banks wired to it fire together.

### Default pin map (Waveshare ESP32-S3-Zero)

| Function | GPIO |
|---|---|
| RF 315 SCK / MISO / MOSI / CS / GDO0 | 12 / 13 / 11 / 10 / 1 |
| RF 433 SCK / MISO / MOSI / CS / GDO0 | 4 / 5 / 6 / 7 / 8 |
| IR transmit | 9 |
| IR receive | 2 |
| WS2812 status LED | 21 (onboard) |
| Recovery button | 0 (onboard BOOT) |

The CC1101 modules are 3.3 V only, and each radio uses its own SPI bus. The status LED is optional (status only) and onboard on the reference board; omit it and you lose only the visual status.

### Retargeting with build flags

Override any default in `platformio.ini` under `build_flags`. Example:

```ini
build_flags =
  -D PIN_IR_TX=18
  -D PIN_STATUS_LED=48
  -D STATUS_LED_COLOR_ORDER=\"GRB\"
  -D CC1101_XTAL_MHZ=27.0
```

| Flag | Default | Meaning |
|---|---|---|
| `PIN_RF315_SCK` / `_MISO` / `_MOSI` / `_CS` / `_GDO0` | 12 / 13 / 11 / 10 / 1 | 315 MHz radio SPI + data pins |
| `PIN_RF433_SCK` / `_MISO` / `_MOSI` / `_CS` / `_GDO0` | 4 / 5 / 6 / 7 / 8 | 433 MHz radio SPI + data pins |
| `PIN_IR_TX` / `PIN_IR_RX` | 9 / 2 | IR transmit and receive pins |
| `PIN_STATUS_LED` | 21 | WS2812 status LED pin |
| `STATUS_LED_COLOR_ORDER` | `"RGB"` | WS2812 byte order (some boards are `"GRB"`) |
| `CC1101_XTAL_MHZ` | 26.0 | CC1101 crystal frequency |
| `RF315_FREQ_MHZ` / `RF433_FREQ_MHZ` | 315.0 / 433.92 | Per-band carrier frequency |
| `RF315_PA_POWER` / `RF433_PA_POWER` | 0xC2 / 0xC0 | Per-band PA table value (output power) |

The two radios are fixed at 315 and 433 MHz, which covers most consumer fixed-code OOK remotes. The frequency flags retune a slot; running an entirely different band end to end is not supported.

## Build and flash

Built with [PlatformIO](https://platformio.org/). Two device environments ship: `lolin_s3_mini` for the Waveshare Zero reference build, and `pcb` for the ESP32-S3-WROOM-1-N16R8 board.

- Build: `pio run -e lolin_s3_mini` (or `-e pcb`)
- Flash over USB, then monitor: `pio run -e lolin_s3_mini -t upload` then `pio device monitor -e lolin_s3_mini -b 115200`

On the `pcb` board always pass `-e pcb` to the monitor (`pio device monitor -e pcb -b 115200`): that environment keeps DTR and RTS off, which can otherwise reset the chip and turn the IR LEDs on.

To flash a board that already runs this firmware, first enter USB flash mode (hold BOOT while tapping RST), and tap RST again after the upload to start the app. On Windows, set `PYTHONIOENCODING=utf-8` first, or the upload can hang partway.

The first flash must go over USB and uses a custom partition table (no SPIFFS, dual OTA slots): `partitions.csv` for the 4 MB Zero, `partitions_16mb.csv` for the 16 MB board. The table cannot be changed over the air, so it has to be right before the first OTA. Web UI assets are bundled into the firmware at build time.

## First-time setup

On a board with no stored WiFi credentials, the device starts an open SoftAP (restarted every 10 minutes until setup is finished) and serves a captive-portal wizard:

1. Join the device's WiFi network; the wizard opens automatically.
2. Choose your home WiFi and enter its password; the device connects live to verify it.
3. Set the HomeKit pairing code (a random code is pre-filled; you can override it).
4. The done screen shows the pairing code, a pairing QR, a one-time web setup code, and the device's address on your network, then reboots onto your WiFi.

Then pair in the Apple Home app (scan the QR or enter the code), browse to the device over HTTPS, enter the web setup code, and set the web admin password. The admin password is never set over the open SoftAP, and it is sent over HTTPS unless HTTPS is off, as in safe mode.

## Usage

Open the device's address over HTTPS (the self-signed certificate gives a one-time browser warning) and log in. From the config UI you can:

- Add a device, choose its HomeKit type, and name it.
- Learn a code: arm a capture, press the original remote a few times, and bind it to a command. The band and IR carrier are detected automatically.
- Set per-command repeat behavior, toggle the status LED, and download or restore a backup. Restoring keeps the current HTTPS, port, proxy and domain settings.

## Over-the-air updates

OTA uses a per-device password (auto-generated on first boot, shown read-only and regenerable on the settings page). To push a build (`espota.py` ships with the Arduino framework package):

```sh
<python> <home>/.platformio/packages/framework-arduinoespressif32/tools/espota.py -i <device-ip> -p 3232 -a <password> -f .pio/build/<env>/firmware.bin
```

`<python>` is any Python 3; on Windows use PlatformIO's base Python, `<home>\.platformio\python3\python.exe`. There the device connects back to the host to pull the image, so allow that same `python.exe` (not the one in `penv`) through the firewall, and pass `-I <host-lan-ip>` if the host has virtual network adapters. Images are validated before install, and one that crashes early in boot reverts to the previous slot. Always USB-test a build before pushing it over the air.

## Recovery

Recovery is physical, since a bad network setting can lock out the web UI:

- Hold the onboard BOOT button while running, then release: 5 to 10 seconds enters safe mode, more than 10 seconds erases everything (factory reset). Nothing happens until you let go.
- Power-cycle three times to enter safe mode on a sealed unit with no button access. Leave it powered for about 5 seconds each time, and under 10.
- Hold BOOT while resetting to enter USB flash mode.

Safe mode boots the web UI on known-good network defaults while keeping your devices and codes. It uses plain HTTP, so open `http://<device-ip>/`. Factory reset wipes everything, including pairing and WiFi credentials, returning the next boot to onboarding.

## License

Released under the [MIT License](LICENSE).
