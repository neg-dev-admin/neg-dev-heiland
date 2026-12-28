# neg-dev-heiland

Heiland Splitgrade COM 1 RS-232 sniffer and [`neg.dev`](https://neg.dev) darkroom bridge for Raspberry Pi.

Passively intercepts the `62500 8N1` RS-232 dialog between a Heiland Splitgrade controller and its Comfort module, decodes exposure settings (grade, time, countdown, burn-in / test-strip slots, probe density range $\Delta D$, and Zone System LED bar state), and logs structured JSONL events.

See [`docs/heiland-com1-protocol.md`](docs/heiland-com1-protocol.md) for the full reverse-engineered wire protocol specification.

## Supported Hardware Setups

1. **Headless Pi Zero 2 W (production logger)**
   - Raspberry Pi Zero 2 W running Raspberry Pi OS Lite (64-bit)
   - 3.3 V MAX3232 / MAX3232E RS-232 level shifter wired to the PL011 hardware UART (`/dev/ttyAMA0`, `GPIO 15` RXD) — `0.00%` baud error at `62500` bps
   - Passive tap on `COM 1` Pin 3 (`CTRL_TX`, Controller → Comfort) and Pin 5 (`GND`), with Pin 2 passed straight through
2. **Pi 5 Development Bench (dual tap + e-Ink display)**
   - Dual USB-to-RS-232 adapters (e.g., FTDI FT232R on Pin 2 `COMF_TX`, Prolific PL2303 on Pin 3 `CTRL_TX`)
   - Optional Adafruit 2.13" Monochrome e-Ink Bonnet (`SSD1680B`) with hardware buttons `#5` (cycle baud) and `#6` (insert mark)

> **Safety note:** Only tap the DB-9 **`COM 1`** port (`Pin 2`, `Pin 3`, `Pin 5`). Do **not** attach RS-232 hardware to the legacy DA-15 motorized filter / LED module port.

## Passive Tap Wiring (`COM 1`, DB-9)

| DB-9 Pin | Direction | Sniffer Label | Idle Voltage (vs. Pin 5) |
| :-: | --- | --- | --- |
| **Pin 2** | Comfort TX → Controller RX | `COMF_TX` | `~ -6 V` (pass-through on single-tap builds) |
| **Pin 3** | Controller TX → Comfort RX | `CTRL_TX` | `~ -7 V` (primary logger tap) |
| **Pin 5** | Signal Ground | `GND` | `0 V` |

## Custom `62500 8N1` Baud Rate

Heiland `COM 1` runs at a non-standard `62500` bps (`8N1`, no flow control). On Linux, `src/serial/port.ts` configures this via `termios2` (`TCGETS2` / `TCSETS2` with `BOTHER`) and resets back to standard `B57600` before invoking GNU `stty` so repeated runs succeed cleanly.

## Clean Installation (Raspberry Pi OS Lite 64-bit)

Flash **Raspberry Pi OS Lite (64-bit)** using Raspberry Pi Imager (enable SSH + 2.4 GHz Wi-Fi), boot the Pi, SSH in, and run the idempotent installer:

```bash
# Quick one-liner
sudo -v && curl -fsSL https://raw.githubusercontent.com/neg-dev-admin/neg-dev-heiland/main/scripts/install.sh | sudo bash

# Or clone and run
git clone https://github.com/neg-dev-admin/neg-dev-heiland.git
cd neg-dev-heiland
sudo ./scripts/install.sh
```

What `scripts/install.sh` configures:
- Installs minimal system packages with `--no-install-recommends` (`git`, `curl`, `ca-certificates`, `avahi-daemon`, `xz-utils`).
- Installs Node.js 22 LTS from official `nodejs.org` binaries (with SHA-256 verification) if `node >= 20` / `npm` is not already present — avoiding Debian's 500+ package `npm` dependency tree.
- Clones/updates the repo in `/opt/neg-dev-heiland`, runs `npm ci`, builds, runs unit tests, and prunes dev dependencies.
- Enables the PL011 hardware UART (`/dev/ttyAMA0`, `0.00%` error at `62500` bps), disables Bluetooth UART contention, turns off the green ACT LED for darkroom safety, and enables the hardware watchdog in `/boot/firmware/config.txt`.
- Disables the Linux serial login console on UART and configures volatile RAM `journald` logs + disables swap.
- Installs and enables `neg-dev-heiland.service` under `systemd` (`sudo journalctl -u neg-dev-heiland -f`).

Optional overrides: set `KEEP_LED=1`, `KEEP_BT=1`, `INSTALL_DIR=...`, `SERVICE_USER=...`, or `BRANCH=...` before running `install.sh`.

### Read-Only Appliance Mode (Power-Cut Protection)

Once setup and testing are complete, lock the SD card against unclean darkroom power cuts with OverlayFS:

```bash
sudo /opt/neg-dev-heiland/scripts/readonly.sh status
sudo /opt/neg-dev-heiland/scripts/readonly.sh enable && sudo reboot
```

To make future software updates:

```bash
sudo /opt/neg-dev-heiland/scripts/readonly.sh disable && sudo reboot
```

### Manual / Development Run

```bash
git clone https://github.com/neg-dev-admin/neg-dev-heiland.git
cd neg-dev-heiland
npm install
npm run build
npm test
npm run sniff
```

On macOS or headless machines, you can preview the e-Ink layout without hardware:

```bash
npm run preview:sniff
```

## CLI Options

All options are passed after `--` when using `npm run sniff`:

| Flag | Description | Default |
| --- | --- | --- |
| `--port <device[:label]>` | Serial device path (repeatable, e.g. `--port /dev/ttyAMA0:CTRL_TX`) | Auto-detect (`by-id` FTDI/Prolific, `/dev/ttyUSB0`/`1`, `/dev/ttyAMA0`) |
| `--baud <rate>` | Baud rate (supports custom rates via `termios2` `BOTHER`) | `62500` |
| `--framing <mode>` | Serial framing (`8N1`, `8E1`, `8O1`, `8M1`, `8S1`, `7E1`, `7O1`, `8N2`) | `8N1` |
| `--raw` | Print raw hex frames alongside parsed summaries | Off (parsed dialog view) |
| `--no-display` | Disable the Adafruit 2.13" e-Ink display | Display enabled |
| `--no-buttons` | Disable GPIO Bonnet buttons `#5` / `#6` | Buttons enabled |
| `--duration <seconds>` | Stop automatically after the specified duration | Run until quit |
| `--preview` | Print an ASCII preview of the e-Ink screen and exit | Off |

### Interactive Controls

- `[v]` — Toggle parsed dialog / raw hex output
- `[b]` or Button `#5` — Cycle baud rate
- `[f]` — Cycle serial framing
- `[m]` or Button `#6` — Insert a marker in the JSONL capture log
- `[q]` or `Ctrl+C` — Clean shutdown

## Development & Tests

```bash
npm run typecheck
npm test
```

For remote dev deploys from a workstation, `PI_HOST` and `PI_DIR` default to `pi` and `~/neg-dev-heiland`:

```bash
PI_HOST=heiland npm run deploy
```
