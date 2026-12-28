import { checkSpiDevice, detectGpioChip, openLgpio, type LgpioBindings } from '../hardware/lgpio.js';
import { BUFFER_SIZE, NATIVE_HEIGHT, NATIVE_WIDTH } from './canvas.js';

export type EpdDriverVariant = 'ssd1680b' | 'ssd1680';

export interface EpdOptions {
  driver?: EpdDriverVariant;
  spiBus?: number;
  spiChannel?: number;
  spiBaud?: number;
  dcPin?: number;
  rstPin?: number;
  busyPin?: number;
  gpioChip?: number;
}

const CMD_DRIVER_CONTROL = 0x01;
const CMD_GATE_VOLTAGE = 0x03;
const CMD_SOURCE_VOLTAGE = 0x04;
const CMD_DEEP_SLEEP = 0x10;
const CMD_DATA_MODE = 0x11;
const CMD_SW_RESET = 0x12;
const CMD_MASTER_ACTIVATE = 0x20;
const CMD_DISP_CTRL2 = 0x22;
const CMD_WRITE_BWRAM = 0x24;
const CMD_WRITE_REDRAM = 0x26;
const CMD_WRITE_VCOM_REG = 0x2c;
const CMD_WRITE_BORDER = 0x3c;
const CMD_SET_RAMXPOS = 0x44;
const CMD_SET_RAMYPOS = 0x45;
const CMD_SET_RAMXCOUNT = 0x4e;
const CMD_SET_RAMYCOUNT = 0x4f;

const SPI_CHUNK_SIZE = 2048;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Driver for the Adafruit 2.13" Monochrome e-Ink Bonnet (250x122, PID 4687)
 * using Raspberry Pi 5 liblgpio + kernel spidev0.0.
 */
export class Adafruit213Epd {
  private readonly driver: EpdDriverVariant;
  private readonly spiBus: number;
  private readonly spiChannel: number;
  private readonly spiBaud: number;
  private readonly dcPin: number;
  private readonly rstPin: number;
  private readonly busyPin: number;
  private readonly gpioChip: number;

  private lg: LgpioBindings | null = null;
  private gpioHandle = -1;
  private spiHandle = -1;
  private claimedPins: number[] = [];

  constructor(options: EpdOptions = {}) {
    this.driver = options.driver ?? 'ssd1680b';
    this.spiBus = options.spiBus ?? 0;
    this.spiChannel = options.spiChannel ?? 0;
    this.spiBaud = options.spiBaud ?? 1_000_000;
    this.dcPin = options.dcPin ?? 22;
    this.rstPin = options.rstPin ?? 27;
    this.busyPin = options.busyPin ?? 17;
    this.gpioChip = options.gpioChip ?? detectGpioChip();
  }

  public open(): void {
    if (this.gpioHandle >= 0 || this.spiHandle >= 0) {
      return;
    }

    checkSpiDevice(this.spiBus, this.spiChannel);
    const lg = openLgpio();
    this.lg = lg;

    const gpioHandle = lg.lgGpiochipOpen(this.gpioChip);
    if (gpioHandle < 0) {
      throw new Error(`lgGpiochipOpen(${this.gpioChip}) failed with code ${gpioHandle}`);
    }
    this.gpioHandle = gpioHandle;

    try {
      this.claimOutput(this.dcPin, 0, 'DC');
      this.claimOutput(this.rstPin, 1, 'RST');
      this.claimInput(this.busyPin, 'BUSY');

      const spiHandle = lg.lgSpiOpen(this.spiBus, this.spiChannel, this.spiBaud, 0);
      if (spiHandle < 0) {
        throw new Error(
          `lgSpiOpen(${this.spiBus}, ${this.spiChannel}, ${this.spiBaud}) failed with code ${spiHandle}`,
        );
      }
      this.spiHandle = spiHandle;
    } catch (err) {
      this.close();
      throw err;
    }
  }

  public close(): void {
    if (!this.lg) {
      return;
    }
    if (this.spiHandle >= 0) {
      this.lg.lgSpiClose(this.spiHandle);
      this.spiHandle = -1;
    }
    if (this.gpioHandle >= 0) {
      for (const pin of this.claimedPins) {
        this.lg.lgGpioFree(this.gpioHandle, pin);
      }
      this.claimedPins = [];
      this.lg.lgGpiochipClose(this.gpioHandle);
      this.gpioHandle = -1;
    }
  }

  private claimOutput(pin: number, initialLevel: 0 | 1, label: string): void {
    if (!this.lg) throw new Error('lgpio not initialized');
    const rc = this.lg.lgGpioClaimOutput(this.gpioHandle, 0, pin, initialLevel);
    if (rc < 0) {
      throw new Error(`Failed to claim ${label} output GPIO ${pin} (code ${rc})`);
    }
    this.claimedPins.push(pin);
  }

  private claimInput(pin: number, label: string): void {
    if (!this.lg) throw new Error('lgpio not initialized');
    const rc = this.lg.lgGpioClaimInput(this.gpioHandle, 0, pin);
    if (rc < 0) {
      throw new Error(`Failed to claim ${label} input GPIO ${pin} (code ${rc})`);
    }
    this.claimedPins.push(pin);
  }

  private writePin(pin: number, level: 0 | 1): void {
    if (!this.lg || this.gpioHandle < 0) throw new Error('GPIO handle not open');
    const rc = this.lg.lgGpioWrite(this.gpioHandle, pin, level);
    if (rc < 0) {
      throw new Error(`lgGpioWrite(${pin}, ${level}) failed with code ${rc}`);
    }
  }

  private readPin(pin: number): number {
    if (!this.lg || this.gpioHandle < 0) throw new Error('GPIO handle not open');
    const val = this.lg.lgGpioRead(this.gpioHandle, pin);
    if (val < 0) {
      throw new Error(`lgGpioRead(${pin}) failed with code ${val}`);
    }
    return val;
  }

  private spiWrite(bytes: Uint8Array): void {
    if (!this.lg || this.spiHandle < 0) throw new Error('SPI handle not open');
    for (let offset = 0; offset < bytes.length; offset += SPI_CHUNK_SIZE) {
      const chunk = bytes.subarray(offset, Math.min(offset + SPI_CHUNK_SIZE, bytes.length));
      const rc = this.lg.lgSpiWrite(this.spiHandle, chunk, chunk.length);
      if (rc < 0) {
        throw new Error(`lgSpiWrite(${chunk.length}) failed with code ${rc}`);
      }
    }
  }

  private command(cmd: number, data?: Uint8Array | readonly number[]): void {
    this.writePin(this.dcPin, 0);
    this.spiWrite(Uint8Array.of(cmd));
    if (data && data.length > 0) {
      this.writePin(this.dcPin, 1);
      const payload = data instanceof Uint8Array ? data : Uint8Array.from(data);
      this.spiWrite(payload);
    }
  }

  public async hardwareReset(): Promise<void> {
    this.writePin(this.rstPin, 0);
    await sleep(100);
    this.writePin(this.rstPin, 1);
    await sleep(100);
  }

  public async busyWait(timeoutMs = 5_000): Promise<void> {
    const start = Date.now();
    while (this.readPin(this.busyPin) === 1) {
      if (Date.now() - start > timeoutMs) {
        console.warn(`Warning: EPD BUSY pin stayed high for >${timeoutMs}ms`);
        return;
      }
      await sleep(10);
    }
  }

  public async powerUp(): Promise<void> {
    await this.hardwareReset();
    await this.busyWait();

    this.command(CMD_SW_RESET);
    await this.busyWait();

    const maxXByte = Math.floor(NATIVE_WIDTH / 8); // 15 for 122px (16 bytes: 0..15)

    if (this.driver === 'ssd1680b') {
      // Matches Adafruit_CircuitPython_EPD ssd1680b.py (GDEY0213B74)
      this.command(CMD_DRIVER_CONTROL, [NATIVE_HEIGHT & 0xff, (NATIVE_HEIGHT >> 8) & 0xff, 0x00]);
      this.command(CMD_DATA_MODE, [0x03]);
      this.command(CMD_WRITE_VCOM_REG, [0x36]);
      this.command(CMD_GATE_VOLTAGE, [0x17]);
      this.command(CMD_SOURCE_VOLTAGE, [0x41, 0x00, 0x32]);
      this.command(CMD_SET_RAMXPOS, [0x00, maxXByte]);
      this.command(CMD_SET_RAMYPOS, [0x00, 0x00, NATIVE_HEIGHT & 0xff, (NATIVE_HEIGHT >> 8) & 0xff]);
      this.command(CMD_WRITE_BORDER, [0x05]);
      this.command(CMD_SET_RAMXCOUNT, [0x01]);
      this.command(CMD_SET_RAMYCOUNT, [NATIVE_HEIGHT & 0xff, 0x00]);
      await this.busyWait();
      return;
    }

    // Standard Adafruit_SSD1680
    const yEnd = NATIVE_HEIGHT - 1;
    this.command(CMD_DRIVER_CONTROL, [yEnd & 0xff, (yEnd >> 8) & 0xff, 0x00]);
    this.command(CMD_DATA_MODE, [0x03]);
    this.command(CMD_WRITE_VCOM_REG, [0x36]);
    this.command(CMD_GATE_VOLTAGE, [0x17]);
    this.command(CMD_SOURCE_VOLTAGE, [0x41, 0x00, 0x32]);
    this.command(CMD_SET_RAMXPOS, [0x00, maxXByte]);
    this.command(CMD_SET_RAMYPOS, [0x00, 0x00, yEnd & 0xff, (yEnd >> 8) & 0xff]);
    this.command(CMD_WRITE_BORDER, [0x05]);
    this.command(CMD_SET_RAMXCOUNT, [0x00]);
    this.command(CMD_SET_RAMYCOUNT, [0x00, 0x00]);
    await this.busyWait();
  }

  public setRamAddress(x = 0, y = 0): void {
    this.command(CMD_SET_RAMXCOUNT, [x & 0xff]);
    this.command(CMD_SET_RAMYCOUNT, [y & 0xff, (y >> 8) & 0xff]);
  }

  public async powerDown(): Promise<void> {
    this.command(CMD_DEEP_SLEEP, [0x01]);
    await sleep(100);
  }

  public async display(bwBuffer: Uint8Array): Promise<void> {
    if (bwBuffer.length !== BUFFER_SIZE) {
      throw new Error(`Expected ${BUFFER_SIZE}-byte framebuffer, got ${bwBuffer.length}`);
    }

    await this.powerUp();
    this.setRamAddress(0, 0);
    this.command(CMD_WRITE_BWRAM, bwBuffer);
    await sleep(2);

    this.setRamAddress(0, 0);
    this.command(CMD_WRITE_REDRAM, new Uint8Array(BUFFER_SIZE));

    this.command(CMD_DISP_CTRL2, [this.driver === 'ssd1680b' ? 0xf7 : 0xf4]);
    this.command(CMD_MASTER_ACTIVATE);
    await this.busyWait();
    await this.powerDown();
  }
}
