# Heiland Splitgrade COM 1 RS-232 Protocol Specification

> **Document status:** Reverse-engineered from live passive dual-tap captures on hardware  
> **Last updated:** 2026-12-20  
> **Interface:** Heiland Splitgrade Controller ↔ Heiland Splitgrade Comfort Module (`COM 1`, DB-9)  
> **Reference implementation:**
> - Protocol parser & state machine: [`src/protocol/heiland.ts`](../src/protocol/heiland.ts)
> - Serial port & custom baud setup: [`src/serial/port.ts`](../src/serial/port.ts)
> - Sniffer runner & JSONL logger: [`src/sniffer.ts`](../src/sniffer.ts)
> - Unit tests / wire vectors: [`src/protocol/heiland.test.ts`](../src/protocol/heiland.test.ts)

This document defines the inputs (Comfort → Controller) and outputs (Controller → Comfort) observed on the Heiland Splitgrade COM 1 RS-232 bus. It is intended both as a permanent hardware reference and as a self-contained spec for future engineers or coding agents building passive loggers, darkroom integrations (e.g., `neg.dev`), or Comfort module emulators.

---

## 1. Physical & Serial Link Layer

### 1.1 DB-9 `COM 1` Pinout & Idle Voltages

COM 1 carries true bipolar RS-232 signaling. Observed with a passive inline DB-9 pass-through (male ↔ female breakout):

| DB-9 Pin | Direction | Sniffer Label | Idle Voltage (vs. Pin 5) | Notes |
| --- | --- | --- | --- | --- |
| **Pin 2** | Comfort TX → Controller RX (`COMFORT --> CTRL`) | `COMF_TX` | **~ −6 V** | Drops to `0 V` when Comfort module is unplugged |
| **Pin 3** | Controller TX → Comfort RX (`COMFORT <-- CTRL`) | `CTRL_TX` | **~ −7 V** | Remains live when Comfort module is unplugged |
| **Pin 4** | Controller → Comfort DC Power (`DTR` pin) | `COMF_PWR` | DC supply rail | **Must pass straight through** (`WHITE` wire on StarTech `MXT1002MBK`) so an inline Comfort module powers up |
| **Pin 5** | Signal Ground (`GND`) | `GND` | `0 V` | Common reference for both taps |

> **Comfort module power note:** **Pin 4 must be passed straight through** (alongside Pins 2, 3, and 5) whenever a physical Comfort module is connected inline; without Pin 4, the Comfort module will not power up or send `S` (`0x53`) to enter Zone System mode. **Do not tap Pin 4 to power a Raspberry Pi** — the Splitgrade controller's internal rail is sized only for the low-power Comfort module, not a Pi's Wi-Fi current spikes.

The remaining DB-9 pins (`1`, `6`, `7`, `8`, `9`) were not required for Comfort module power or bidirectional communication.

### 1.2 Serial Parameters

| Parameter | Value |
| --- | --- |
| **Baud rate** | **`62500` bps** (non-standard custom rate) |
| **Framing** | **`8N1`** (8 data bits, no parity, 1 stop bit) |
| **Flow control** | None (no RTS/CTS, no XON/XOFF) |
| **Mode** | Raw binary/ASCII stream |
| **Packet framing** | **None** — no start/end delimiter, length prefix, or checksum |
| **Inter-frame gap** | `~25 ms` burst timeout groups bytes cleanly in passive capture |

### 1.3 Power-On & Handshake

**There is no handshake.** On power-up, the Splitgrade controller transmits unconditionally on Pin 3 (`CTRL_TX`):

1. Single unknown boot byte: `0xFC`
2. ~3 seconds later: blanking & clear (`T   G   B L FF`), then current Grade (`G 3.9`), then current Time (`T28.5`)

Implications:
- A **passive logger** works with or without a physical Comfort module attached.
- A **Comfort emulator** can inject single-byte commands onto Pin 2 (`COMF_TX`) without negotiating a session.

### 1.4 Linux Custom-Baud Notes (`62500` bps)

Standard POSIX/GNU `stty` only accepts standard baud rates (`57600`, `115200`, etc.). On Linux, `src/serial/port.ts` configures `62500` bps via `termios2` ioctls (`libc.so.6` via lazy `koffi` binding):

- Struct size: `TERMIOS2_SIZE = 44`
- `TCGETS2 = 0x802c542a`, `TCSETS2 = 0x402c542b`
- Offsets: `c_cflag = 8`, `c_ispeed = 36`, `c_ospeed = 40`
- Flags: `CBAUD = 0x100f`, `CIBAUD = 0x100f0000`, `BOTHER = 0x1000`, `B57600 = 0x1001`
- Set `c_cflag = (oldCflag & ~(CBAUD | CIBAUD)) | BOTHER`, set `c_ispeed = c_ospeed = 62500`, write via `TCSETS2`, and verify readback within `±2%`.
- **Gotcha (repeat runs):** GNU coreutils `stty` fails with `unable to perform all requested operations` if the tty is already in `BOTHER` mode from a previous process. Always reset `c_cflag` back to standard `B57600` (`57600`) via `TCSETS2` **before** invoking `stty`.

Tested USB-to-RS-232 adapters (dual tap):
- `COMF_TX` (Pin 2): FTDI FT232R (Adafruit 5994)
- `CTRL_TX` (Pin 3): Prolific PL2303

### 1.5 Out-of-Scope / Do-Not-Tap Ports

- **LED Control Box / Filter Module port (DA-15 / DB-15, 2-row 15-pin female):** Legacy Heiland motorized filter/head interface. Likely carries mixed power, PWM, or analog signals. **Do not connect an RS-232 adapter to this port.** All exposure, grade, time, burn-in, density, and Zone System data is available on `COM 1`.
- **Splitgrade USB port:** Internal FTDI VCP used officially for firmware and paper-profile updates via a proprietary protocol. Not used for real-time Comfort telemetry.

---

## 2. Inputs: Comfort Module → Controller (`Pin 2` / `COMF_TX`)

Every observed Comfort input is a **single ASCII byte** with no prefix, suffix, or checksum.

| Hex | ASCII | Physical Control | Action / Meaning |
| --- | --- | --- | --- |
| `0x47` | `G` | Grade knob CW | Increase contrast grade (`+`) |
| `0x67` | `g` | Grade knob CCW | Decrease contrast grade (`-`) |
| `0x46` | `F` | Grade knob short press | Toggle Focus / red-light preview mode |
| `0x66` | `f` | Grade knob long press | Enter Measure / probe mode |
| `0x54` | `T` | Time knob CW | Increase exposure time (`+`) |
| `0x74` | `t` | Time knob CCW | Decrease exposure time (`-`) |
| `0x53` | `S` | Time knob press | **Dual meaning:** Start / Pause / Resume exposure in Normal or Burn mode; toggle Zone System LED bar in Measure mode |
| `0x42` | `B` | Burn-in knob CW | Step Burn-in / Test Strip slot forward (`Normal → B0 → B1 → B2 → …`) |
| `0x62` | `b` | Burn-in knob CCW | Step Burn-in / Test Strip slot backward (`… → B2 → B1 → B0 → Normal`) |

Notes:
- **Context sensitivity of `S` (`0x53`):** Do **not** assume `S` starts an exposure solely from Pin 2. In Measure mode it activates the Zone System LED bar without starting the lamp or timer. Use the controller's `2C 6D` config opcode on Pin 3 (Section 3.7) to confirm an actual exposure start.
- **Burn-in knob press:** Pressing the Burn-in knob while a burn was selected or unselected produced no observed difference or separate command byte in the captures tested so far.

---

## 3. Outputs: Controller → Comfort Module (`Pin 3` / `CTRL_TX`)

Controller output is a concatenated stream of **variable-length tokens** with no delimiters or checksums. Multiple tokens are frequently batched into a single serial burst (e.g., `B1T3.95G 2.5`), and rapid updates can coalesce back-to-back (e.g., `T5.29T5.28` or `G0.01 G0.02 G0.03 `).

### 3.1 Token Summary

| Token Type | Lead Byte | Wire Format | Example (ASCII / Hex) |
| --- | --- | --- | --- |
| **Grade** | `0x47` (`G`) | `G` + up to 4 chars in `[0-9 .]` (blank = `G   `) | `G 4.1`, `G00.0`, `G   ` |
| **Probe Density Range** | `0x47` (`G`) | `G` + `/^\d\.\d{2}$/` (4 non-blank chars) + optional `0x20` | `G0.00 `, `G1.29 ` |
| **Time / Countdown** | `0x54` (`T`) | `T` + up to 4 chars in `[0-9 .]` (blank = `T   `) | `T26.2`, `T3.95`, `T0.00`, `T   ` |
| **Burn-In / Step Slot** | `0x42` (`B`) | `B` + 1 slot byte (`0`–`5` or `0x20` blank) | `B0`, `B1`, `B ` |
| **Display Blink Pulse** | `0x47` / `0x54` | Bare `G` or `T` with zero following `[0-9 .]` bytes | `T`, `GT`, `G` |
| **Zone System LED Bar** | `0x4C` (`L`) | `L` + greedy run of 1+ bytes `>= 0x80` | `4C 81 92 90`, `4C FF` |
| **Config / Mode Opcode** | `2C`/`2A`/`2B`/`1F`/`21` | 2-byte `(opcode, value)` pairs | `2C 6D 2A 6D 2B 74 1F C8 21 C8` |

### 3.2 Grade (`G` / `0x47`)

- Wire format: `0x47` followed by up to 4 bytes matching `0x20` (`' '`), `0x2E` (`'.'`), or `0x30`–`0x39` (`'0'`–`'9'`).
- Observed values: 1 decimal place, padded to 4 characters — e.g., `G 4.1`, `G 3.9`, `G 2.5`, `G00.0`.
- Blank display: `G   ` (`47 20 20 20`) — trimmed value is empty (`null`).
- **Disambiguation from Probe Density Range:** Grade uses **1** decimal place (`G 4.1`, `G00.0`), while Density Range uses **2** decimal places (`G0.00`, `G1.29`) with 4 non-blank characters matching `/^\d\.\d{2}$/`.

### 3.3 Probe Density Range (`G` / `0x47` + `X.XX` + optional `0x20`)

- Wire format: `0x47` + exactly 4 non-blank ASCII chars matching `/^\d\.\d{2}$/` + optional single trailing delimiter space (`0x20`).
- Meaning: Log density range $\Delta D$ (`0.301` $\Delta D$ per f-stop).
  - Formula: `stops = Number(value) / 0.301` (e.g., `ΔD 1.29` ≈ `4.3` stops).
- Observed scans: `G0.00 `, `G0.03 G0.03 `, `G0.04 G0.06 ... G0.30 `, `G0.01 G0.02 G0.03 G0.11 G0.44 G0.90 G1.29 `.
- **Important parser detail:** Consume the single trailing `0x20` immediately after a matched 4-character density token so no stray `RAW[20]` unknown byte is emitted.

### 3.4 Time & Exposure Countdown (`T` / `0x54`)

- Wire format: `0x54` followed by up to 4 bytes matching `[0-9 .]`.
- Observed values:
  - Above `10.0s`: 1 decimal place — e.g., `T28.5`, `T26.2`, `T10.0`.
  - Below `10.0s`: 2 decimal places — e.g., `T9.92`, `T3.95`, `T0.08`, `T0.00`.
  - Blank display: `T   ` (`54 20 20 20`) — trimmed value is empty (`null`).
- **Exposure countdown behavior:**
  - Streams at **`12.5 Hz` (`0.08s` nominal step)**.
  - Above `10.0s`, values are rounded to tenths (`T15.4`, `T15.3`, `T15.2`, `T15.1`, `T15.1`, `T15.0`, … — notice periodic repeated tenths because `0.08s` beats against `0.10s`).
  - Below `10.0s`, values step down in exact `0.08s` increments (`T9.92`, `T9.84`, `T9.76`, …, `T0.08`, `T0.00`).
  - **`T0.00` signals exposure completion.**
  - Rapid frames occasionally coalesce two ticks into one burst (e.g., `T5.29T5.28`); parsers must iterate through all `T` tokens in the buffer.

### 3.5 Burn-In / Test Strip Slot (`B` / `0x42`)

- Wire format: `0x42` followed by 1 ASCII byte:
  - `B0` (`42 30`): Base exposure layer (`slot = "0"`)
  - `B1`–`B5` (`42 31`–`42 35`): Burn-in / Test Strip step (`slot = "1".."5"`)
  - `B ` (`42 20`): Normal / no slot selected (`slot = null`)
- **Default Normal mode omits `B`:** Ordinary Grade/Time knob updates in Normal mode send only `G ...` / `T...`.
- Note on ordering: The controller uses both `B1T3.95G 2.5` (Comfort-triggered slot changes) and `T26.4G 3.9B1` (controller-side updates). Never rely on fixed token order inside a burst.

### 3.6 Display Blink Pulses (`G`, `T`, `GT`)

- Wire format: `0x47` (`G`) or `0x54` (`T`) with **zero** following `[0-9 .]` bytes.
- Observed as a short burst (`T`, `GT`, `GT`, `GT`, `G`) immediately before transmitting a newly selected Burn-in slot (`B1T3.95G 2.5`).
- Represents display blink animation; safe to ignore when tracking exposure state.

### 3.7 Zone System LED Bar (`L` / `0x4C` + bytes `>= 0x80`)

Wire format: `0x4C` followed by a greedy run of one or more bytes with bit 7 set (`0x80`–`0xFF`).

#### Clear-All Command
- `0xFF`: Turns **all** Zone System LEDs off (`clearAll = true`). Sent on boot, blanking, Focus/Measure transitions, exposure start, and exiting the Zone bar.

#### Individual LED Byte Bitfield (`0x80`–`0xFE`)

```text
  Bit:    7     6      5     4   3   2   1   0
        +---+-------+-----+---------------------+
        | 1 | BLINK | OFF |   LED INDEX (0–20)  |
        +---+-------+-----+---------------------+
Mask:   0x80  0x40   0x20         0x1F
```

| Bit(s) | Mask | Meaning |
| --- | --- | --- |
| Bit 7 | `0x80` | Always `1` (high-bit marker separating LED bytes from ASCII tokens) |
| Bit 6 | `0x40` | `1` = Blink / over-range indicator (rendered as `IX½*`), `0` = steady |
| Bit 5 | `0x20` | `1` = Turn LED **OFF**, `0` = Turn LED **ON** |
| Bits 4–0 | `0x1F` | 0-indexed half-zone LED index (**`0`–`19`** observed on hardware; bitfield supports up to **`20`** = Zone `X`) |

#### Zone Scale Mapping (`0 – X`, ½-stop resolution)

- **Even indices (`0, 2, 4, …, 18, 20`):** Whole zones **`0, I, II, III, IV, V, VI, VII, VIII, IX, X`**.
- **Odd indices (`1, 3, 5, …, 19`):** Half-zone ("in-between") steps **`0½, I½, II½, III½, IV½, V½, VI½, VII½, VIII½, IX½`** (for example, `index 11` = `V½`, halfway between Zone `V` and Zone `VI`).
- `0x80` = `index 0` (Zone `0`).

#### Observed LED Behavior
- Streams continuously at ~`12–15 Hz` while the Zone bar is active.
- Typical active frame lights **3 LEDs** (two steady anchors — shadow and highlight — plus one moving live probe cursor), e.g., `4C 87 92 8B` → ON `7 (III½), 18 (IX), 11 (V½)`.
- Highlight anchor typically sits at `index 18` (Zone `IX`).
- When the cursor moves, the controller sends an explicit OFF byte for the previous LED and the new ON set, e.g., `4C B0 81 92 8F` → OFF `16 (VIII)`, ON `1 (0½), 18 (IX), 15 (VII½)`.
- Over-range/limit transitions toggle bit 6 (`blink`) on `index 19` (`IX½`, representing `≥ Zone X`):
  - `0xB3` (`1011_0011`) = OFF `19 (IX½)` (steady)
  - `0xD3` (`1101_0011`) = ON `19 (IX½*)` (blink)
  - `0xF3` (`1111_0011`) = OFF `19 (IX½*)` (blink)
  - `0x93` (`1001_0011`) = ON `19 (IX½)` (steady)
- Multiple `L` tokens can appear back-to-back in a single frame, e.g., `4C 86 D3 93 4C FF` (ON `6 (III), 19 (IX½*), 19 (IX½)`, then `clearAll`).

### 3.8 2-Byte Config / State Opcodes (`0x2C`, `0x2A`, `0x2B`, `0x1F`, `0x21`)

Five control opcodes always appear as 2-byte `(opcode, value)` pairs:

| Sequence (Hex) | Context | Meaning |
| --- | --- | --- |
| `2C 45 2A 45 2B 45 1F C8 21 C8` | Sent after `F` (Focus) or `f` (Measure) | Focus / Measure / idle-lamp configuration |
| `2C 6D 2A 6D 2B 74 1F C8 21 C8` | Sent on Exposure Start (Comfort `S` or controller button) | **Authoritative Exposure Start marker** |

Always check for **`0x2C 0x6D`** before transitioning into `exposing` state. This reliably distinguishes Exposure Start from pressing `S` inside Measure mode (which opens the Zone System LED bar with no `2C 6D`).

### 3.9 Power-On / Boot Bytes

| Hex | Context | Status |
| --- | --- | --- |
| `FC` | First byte emitted on Pin 3 after controller power-on | Unknown single byte (likely UART line/init pulse or power-on status) |

Followed ~3 seconds later by `T   G   B L FF`, `G <grade>`, `T<time>`.

---

## 4. Protocol Flows & State Machine Rules

### 4.1 Grade / Time Adjustment (Normal Mode)

```text
Comfort (Pin 2)  : G
Controller (Pin 3): G 4.1
Controller (Pin 3): T26.2

Comfort (Pin 2)  : g
Controller (Pin 3): G 4.0
Controller (Pin 3): T25.6

Comfort (Pin 2)  : T
Controller (Pin 3): T30.8
```

Adjusting Grade also updates and echoes Time (preserving effective exposure or paper calibration). Adjusting Time echoes only Time.

### 4.2 Burn-In Slot Stepping & Return to Normal

```text
Comfort (Pin 2)  : B
Controller (Pin 3): T  ->  GT  ->  GT  ->  GT  ->  G  ->  B1T3.95G 2.5

Comfort (Pin 2)  : b
Controller (Pin 3): T  ->  GT  ->  GT  ->  GT  ->  G  ->  B0T28.5G 3.9

Comfort (Pin 2)  : b
Controller (Pin 3): T   G   B L FF  ->  G 3.9  ->  T28.5
```

### 4.3 Exposure Start, Countdown, Pause & Completion

Comfort-triggered exposure:
```text
Comfort (Pin 2)  : S
Controller (Pin 3): 2C 6D 2A 6D 2B 74 1F C8 21 C8  T   G   B L FF  G 3.9  T28.5
Controller (Pin 3): T28.4  ->  T28.3  ->  ...  ->  T0.08  ->  T0.00
```

Controller-triggered exposure (no `S` on Pin 2):
```text
Controller (Pin 3): T4.00G 3.9B2
Controller (Pin 3): 2C 6D 2A 6D 2B 74 1F C8 21 C8  T   G   B L FF  G 3.9
Controller (Pin 3): T3.92  ->  ...  ->  T0.00
```

Pause mid-exposure:
```text
Comfort (Pin 2)  : S
Controller (Pin 3): (countdown stops immediately at remaining time)
```

### 4.4 Focus, Measure, Zone Bar & Probe Density Scan

```text
Comfort (Pin 2)  : F
Controller (Pin 3): T   G   B L FF
Controller (Pin 3): 2C 45 2A 45 2B 45 1F C8 21 C8  T   G   B L FF

Comfort (Pin 2)  : f   (long press — Measure mode)
Controller (Pin 3): 2C 45 2A 45 2B 45 1F C8 21 C8  T   G   B L FF

Comfort (Pin 2)  : S   (in Measure mode — NO 2C 6D!)
Controller (Pin 3): 4C 81 92 90  (repeats ~12–15 Hz while steady)
Controller (Pin 3): 4C B0 81 92 8F  (cursor moves #16 -> #15)
Controller (Pin 3): 4C FF  (all LEDs off)

Controller (Pin 3): G0.01 G0.02 G0.03 G0.11 G0.44 G0.90 G1.29
```

### 4.5 Critical State-Tracking Invariants

Any parser or logger implementing this protocol should enforce the following invariants (verified in `HeilandDialogTracker`):

1. **Preserve `lastPlannedTime`:** Do **not** overwrite `lastPlannedTime` with countdown ticks or exposure-start frames (`isExposureFrame = hasExposureConfig(tokens) || mode === 'exposing'`). Only update it from non-null `time` tokens outside an exposure (or initialize it if still `null`).
2. **Preserve `lastSelectedSlot` across blanking:** `B ` (`slot = null`) is sent during Focus/Measure and Exposure Start blanking bursts. Only clear `lastSelectedSlot` / `burnSlot` when `!isExposureFrame && !isFocusMeasureFrame`.
3. **Gate `EXPOSURE START` on `2C 6D`:** Never enter `exposing` on `S` alone. Wait for `config` containing `{ code: 0x2c, value: 0x6d }`.
4. **Ignore pure blink pulses:** Frames containing only `{ type: 'blink' }` (`G`, `T`, `GT`) carry no state change.
5. **Deduplicate Zone LED frames:** Compare consecutive active `on` LED signatures (e.g., `#1,#18,#16`). Emit updates only on change; reset the cached signature whenever leaving `zone` mode (including on `4C FF`).
6. **Attach probe metadata to exposures:** Carry `densityRange` and `zoneLeds` from current tracker state onto every emitted `ExposureRecord` (`completed` or `paused`).
7. **Support controller-only exposures:** Never require a Comfort `S` byte to start or complete an exposure; both `trigger: 'comfort'` and `trigger: 'controller'` occur in normal darkroom use (especially Test Strip sequences).

---

## 5. Parser Algorithm & Integration Notes

### 5.1 Deterministic Tokenizer Priority

Scan index `i = 0` to `buf.length - 1`:

1. **`CONFIG_OPCODES` (`0x2C`, `0x2A`, `0x2B`, `0x1F`, `0x21`)** with `i + 1 < buf.length`:
   - Emit/merge `{ type: 'config', pairs: [{ code: buf[i], value: buf[i+1] }] }`; `i += 2`.
2. **`0x47` (`G`) or `0x54` (`T`)**:
   - Read up to 4 bytes matching `0x20`, `0x2E`, or `0x30..0x39` into `[i+1, end)`.
   - If `end === i + 1`: emit `{ type: 'blink', target: 'G' | 'T' }`.
   - Else let `consumed = end - (i + 1)` and `raw = ascii(buf[i+1..end]).trim()`.
   - If `buf[i] === 0x47 && consumed === 4 && raw.length === 4 && /^\d\.\d{2}$/.test(raw)`:
     - If `buf[end] === 0x20`, `end += 1` (consume single delimiter space).
     - Emit `{ type: 'density', value: raw }`.
   - Else emit `{ type: 'grade' | 'time', value: raw.length > 0 ? raw : null }`.
   - `i = end`.
3. **`0x42` (`B`)** with `i + 1 < buf.length`:
   - Emit `{ type: 'burn', slot: buf[i+1] === 0x20 ? null : char(buf[i+1]) }`; `i += 2`.
4. **`0x4C` (`L`)** with `i + 1 < buf.length && buf[i+1] >= 0x80`:
   - Greedily consume consecutive bytes `>= 0x80`.
   - For each byte `b`: if `b === 0xFF`, set `clearAll = true`; else decode `index = b & 0x1F`, `blink = (b & 0x40) !== 0`, push to `off` if `(b & 0x20) !== 0` else `on`.
   - Emit `{ type: 'led', clearAll, on, off, rawBytes }`.
5. **Fallback:** Push `buf[i]` to a coalesced `{ type: 'unknown', bytes }` token; `i += 1`.

### 5.2 Structured Logging Schema (JSONL)

The reference sniffer emits newline-delimited JSON with `type` values:
- `meta`: Session startup (`baud`, `framing`, `gapMs`, `rawMode`, resolved port devices & actual readback bauds)
- `frame`: Every raw captured burst (`label`, `direction`, `hex`, `ascii`, `errorCount`, `errorIndices`, `parsed`)
- `dialog`: Paired Comfort command ↔ Controller response (or standalone controller update / exposure event)
- `zone`: Deduplicated Zone LED bar state changes (`elapsedMs`, `leds: Array<{ index, blink }>`)
- `exposure`: Finalized exposure record for downstream logging (e.g., `neg.dev`):

```json
{
  "type": "exposure",
  "timestampIso": "2026-12-20T14:00:00.000Z",
  "status": "completed",
  "grade": "3.9",
  "plannedTimeSec": 4,
  "remainingTimeSec": 0,
  "actualElapsedSec": 4,
  "burnSlot": "2",
  "densityRange": "1.29",
  "zoneLeds": [],
  "startedAtMs": 266650,
  "endedAtMs": 270718,
  "trigger": "controller"
}
```

### 5.3 Deployment & Emulation Notes

- **Production logger hardware:** A **Raspberry Pi Zero 2 W** running Raspberry Pi OS Lite matches the Adafruit 2.13" e-Ink Bonnet footprint and handles `62500` bps easily. Keep the Pi 5 as a dev bench.
- **Emulating a Comfort module:** Transmit the single-byte ASCII commands from Section 2 onto `Pin 2` (`COMF_TX`) at `62500 8N1` using a proper RS-232 transceiver (not 3.3 V TTL). No startup handshake is required.
- **Safety / isolation:** Pass `Pin 3` and `Pin 5` passively to the logger RX; only drive `Pin 2` if actively replacing/emulating the Comfort module (do not fight an attached physical Comfort TX driver).

---

## 6. Verified Wire Test Vectors

All vectors below are taken directly from captured hardware traffic and verified in [`src/protocol/heiland.test.ts`](../src/protocol/heiland.test.ts):

| Hex / Payload (`CTRL_TX`, Pin 3) | Expected Parsed Tokens |
| --- | --- |
| `47 20 34 2E 31` (`G 4.1`) | `[{ type: 'grade', value: '4.1' }]` |
| `54 32 36 2E 32` (`T26.2`) | `[{ type: 'time', value: '26.2' }]` |
| `54 20 20 20 47 20 20 20 42 20 4C FF` | `time(null)`, `grade(null)`, `burn(null)`, `led(clearAll: true)` |
| `42 31 54 33 2E 39 35 47 20 32 2E 35` (`B1T3.95G 2.5`) | `burn('1')`, `time('3.95')`, `grade('2.5')` |
| `42 32 54 31 38 2E 32 47 30 30 2E 30` (`B2T18.2G00.0`) | `burn('2')`, `time('18.2')`, `grade('00.0')` |
| `47 54` (`GT`) | `blink('G')`, `blink('T')` |
| `54 35 2E 32 39 54 35 2E 32 38` (`T5.29T5.28`) | `time('5.29')`, `time('5.28')` |
| `2C 45 2A 45 2B 45 1F C8 21 C8 54 20 20 20 47 20 20 20 42 20 4C FF` | `config(5 pairs, Focus/Measure)`, `time(null)`, `grade(null)`, `burn(null)`, `led(clearAll: true)` |
| `2C 6D 2A 6D 2B 74 1F C8 21 C8 54 20 20 20 47 20 20 20 42 20 4C FF 47 20 33 2E 39 54 32 38 2E 35` | `config(5 pairs, Exposure Start)`, blank + `led(clearAll)`, `grade('3.9')`, `time('28.5')` |
| `4C 81 92 90` | `led(on: [#1, #18, #16], off: [])` |
| `4C B0 81 92 8F` | `led(on: [#1, #18, #15], off: [#16])` |
| `4C B3 81 92 D3` | `led(on: [#1, #18, #19*], off: [#19])` |
| `4C F3 81 92 93` | `led(on: [#1, #18, #19], off: [#19*])` |
| `4C 86 D3 93 4C FF` | `led(on: [#6, #19*, #19], off: [])`, `led(clearAll: true)` |
| `G0.01 G0.02 G0.03 G0.11 G0.44 G0.90 G1.29 ` | 7× `density` (`0.01`, `0.02`, `0.03`, `0.11`, `0.44`, `0.90`, `1.29`), 0 unknown bytes |

---

## 7. Known Unknowns & Unverified Edge Cases

The following items have not yet been fully mapped or tested on hardware:

1. **Boot byte `0xFC`:** Appears once at power-on before `T   G   B L FF`; exact meaning unconfirmed.
2. **Individual config register meanings:** `2C 45 2A 45 2B 45 1F C8 21 C8` (Focus/Measure) and `2C 6D 2A 6D 2B 74 1F C8 21 C8` (Exposure Start) are confirmed as mode signatures, but the exact meaning of each opcode (`0x2C`, `0x2A`, `0x2B`, `0x1F`, `0x21`) and whether their values vary with paper grade, LED brightness, or calibration is unverified (possibly RGB/channel levels or timers).
3. **Physical Zone bar LED mapping:** Indices `#1`–`#19` decode cleanly, and `#19*` exhibits blink/over-range behavior, but the exact 1:1 mapping from index number to physical faceplate markings (e.g., Zone 0–X / half-stop steps) has not been visually correlated.
4. **Probe density mode with attached probe:** Density scan tests were recorded while switching into probe/zone mode; verify behavior across full multi-point negative scans (shadow + highlight + contrast computation) and edge values (`G0.00`, `G3.00+`).
5. **Display edge cases:** Exposure times `>= 100s` (5+ characters), Grade `00` / `5+` / color / B&W paper profile menus, error messages, and firmware menus have not been captured.
6. **Burn-in knob push & other Comfort modes:** Pressing the Burn-in knob produced no distinct observed packet; re-test during active burn editing (e.g., adding/deleting burns, entering menu items).
7. **Electrical tolerances for permanent tap:** Active Comfort TX emulation requires verifying RS-232 line driver/receiver levels and safe isolation (no bus contention on Pin 2).
