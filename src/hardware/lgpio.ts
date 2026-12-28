import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const LG_SET_PULL_UP = 32;
export const LG_SET_PULL_DOWN = 64;

export interface LgpioBindings {
  lgGpiochipOpen: (gpioDev: number) => number;
  lgGpiochipClose: (handle: number) => number;
  lgGpioClaimOutput: (handle: number, lFlags: number, gpio: number, level: number) => number;
  lgGpioClaimInput: (handle: number, lFlags: number, gpio: number) => number;
  lgGpioFree: (handle: number, gpio: number) => number;
  lgGpioWrite: (handle: number, gpio: number, level: number) => number;
  lgGpioRead: (handle: number, gpio: number) => number;
  lgSpiOpen: (spiDev: number, spiChan: number, spiBaud: number, spiFlags: number) => number;
  lgSpiClose: (handle: number) => number;
  lgSpiWrite: (handle: number, txBuf: Uint8Array, count: number) => number;
}

let cachedBindings: LgpioBindings | null = null;

/**
 * Detect the primary GPIO chip index (Raspberry Pi 5 uses gpiochip4 -> gpiochip0).
 */
export function detectGpioChip(): number {
  return fs.existsSync('/dev/gpiochip4') ? 4 : 0;
}

/**
 * Verify that the kernel spidev device exists before opening SPI.
 */
export function checkSpiDevice(bus: number, channel: number): void {
  const devPath = `/dev/spidev${bus}.${channel}`;
  if (!fs.existsSync(devPath)) {
    throw new Error(
      `SPI device ${devPath} not found. Enable SPI on the Pi with: sudo raspi-config nonint do_spi 0 && sudo reboot`,
    );
  }
}

/**
 * Lazily load liblgpio.so.1 via koffi so non-hardware commands (e.g. --preview)
 * run cleanly on macOS without loading Linux shared libraries.
 */
export function openLgpio(): LgpioBindings {
  if (cachedBindings) {
    return cachedBindings;
  }

  const koffi = require('koffi') as typeof import('koffi');
  const candidates = ['/usr/lib/aarch64-linux-gnu/liblgpio.so.1', 'liblgpio.so.1'];

  let lib: ReturnType<typeof koffi.load> | null = null;
  let lastErr: unknown;
  for (const candidate of candidates) {
    try {
      lib = koffi.load(candidate);
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!lib) {
    throw new Error(
      `Failed to load liblgpio.so.1 (${lastErr instanceof Error ? lastErr.message : String(lastErr)})`,
    );
  }

  cachedBindings = {
    lgGpiochipOpen: lib.func('int lgGpiochipOpen(int gpioDev)'),
    lgGpiochipClose: lib.func('int lgGpiochipClose(int handle)'),
    lgGpioClaimOutput: lib.func('int lgGpioClaimOutput(int handle, int lFlags, int gpio, int level)'),
    lgGpioClaimInput: lib.func('int lgGpioClaimInput(int handle, int lFlags, int gpio)'),
    lgGpioFree: lib.func('int lgGpioFree(int handle, int gpio)'),
    lgGpioWrite: lib.func('int lgGpioWrite(int handle, int gpio, int level)'),
    lgGpioRead: lib.func('int lgGpioRead(int handle, int gpio)'),
    lgSpiOpen: lib.func('int lgSpiOpen(int spiDev, int spiChan, int spiBaud, int spiFlags)'),
    lgSpiClose: lib.func('int lgSpiClose(int handle)'),
    lgSpiWrite: lib.func('int lgSpiWrite(int handle, const uint8_t *txBuf, int count)'),
  };

  return cachedBindings;
}
