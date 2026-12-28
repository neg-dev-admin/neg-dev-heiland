import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const COMMON_BAUD_RATES = [
  62500, 57600, 115200, 230400, 38400, 19200, 9600, 4800, 2400, 1200,
] as const;

const STANDARD_STTY_BAUDS = new Set<number>([
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400,
]);

const TERMIOS2_SIZE = 44;
const TCGETS2 = 0x802c542a;
const TCSETS2 = 0x402c542b;
const C_CFLAG_OFFSET = 8;
const C_ISPEED_OFFSET = 36;
const C_OSPEED_OFFSET = 40;
const CBAUD = 0x0000100f;
const CIBAUD = 0x100f0000;
const BOTHER = 0x00001000;
const B57600 = 0x00001001;

let cachedIoctl: ((fd: number, request: number, argp: Buffer) => number) | null = null;

function getIoctl(): (fd: number, request: number, argp: Buffer) => number {
  if (cachedIoctl) {
    return cachedIoctl;
  }
  const koffi = require('koffi') as typeof import('koffi');
  const libc = koffi.load('libc.so.6');
  cachedIoctl = libc.func('int ioctl(int fd, ulong request, uint8_t *argp)');
  return cachedIoctl;
}

/**
 * Reset a port out of BOTHER custom-baud mode back to standard B57600 before stty runs,
 * since GNU coreutils stty fails with "unable to perform all requested operations" if BOTHER is active.
 */
export function resetToStandardBaud(device: string): void {
  const ioctl = getIoctl();
  const fd = fs.openSync(device, fs.constants.O_RDONLY | fs.constants.O_NOCTTY);
  try {
    const buf = Buffer.alloc(TERMIOS2_SIZE);
    if (ioctl(fd, TCGETS2, buf) !== 0) {
      throw new Error(`TCGETS2 ioctl failed on ${device}`);
    }

    const oldCflag = buf.readUInt32LE(C_CFLAG_OFFSET);
    if ((oldCflag & CBAUD) === BOTHER || (oldCflag & CIBAUD) !== 0) {
      const newCflag = ((oldCflag & ~(CBAUD | CIBAUD)) | B57600) >>> 0;
      buf.writeUInt32LE(newCflag, C_CFLAG_OFFSET);
      buf.writeUInt32LE(57600, C_ISPEED_OFFSET);
      buf.writeUInt32LE(57600, C_OSPEED_OFFSET);
      if (ioctl(fd, TCSETS2, buf) !== 0) {
        throw new Error(`TCSETS2 reset to B57600 failed on ${device}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Apply an arbitrary baud rate (e.g. 62500) on Linux via termios2 BOTHER ioctl.
 */
export function applyCustomBaud(device: string, baud: number): { ispeed: number; ospeed: number } {
  const ioctl = getIoctl();
  const fd = fs.openSync(device, fs.constants.O_RDONLY | fs.constants.O_NOCTTY);
  try {
    const buf = Buffer.alloc(TERMIOS2_SIZE);
    if (ioctl(fd, TCGETS2, buf) !== 0) {
      throw new Error(`TCGETS2 ioctl failed on ${device}`);
    }

    const oldCflag = buf.readUInt32LE(C_CFLAG_OFFSET);
    const newCflag = ((oldCflag & ~(CBAUD | CIBAUD)) | BOTHER) >>> 0;
    buf.writeUInt32LE(newCflag, C_CFLAG_OFFSET);
    buf.writeUInt32LE(baud >>> 0, C_ISPEED_OFFSET);
    buf.writeUInt32LE(baud >>> 0, C_OSPEED_OFFSET);

    if (ioctl(fd, TCSETS2, buf) !== 0) {
      throw new Error(`TCSETS2 ioctl failed on ${device} for baud ${baud}`);
    }

    const verifyBuf = Buffer.alloc(TERMIOS2_SIZE);
    if (ioctl(fd, TCGETS2, verifyBuf) !== 0) {
      throw new Error(`TCGETS2 readback ioctl failed on ${device}`);
    }

    return {
      ispeed: verifyBuf.readUInt32LE(C_ISPEED_OFFSET),
      ospeed: verifyBuf.readUInt32LE(C_OSPEED_OFFSET),
    };
  } finally {
    fs.closeSync(fd);
  }
}

export const COMMON_FRAMINGS = ['8N1', '8E1', '8O1', '8M1', '8S1', '7E1', '7O1', '8N2'] as const;

export type Framing = (typeof COMMON_FRAMINGS)[number];

export interface CapturedFrame {
  timestampIso: string;
  elapsedMs: number;
  label: string;
  device: string;
  baud: number;
  framing: Framing;
  bytes: Buffer;
  errorFlags: boolean[];
  errorCount: number;
}

export interface SerialTapOptions {
  device: string;
  label: string;
  baud: number;
  framing: Framing;
  gapMs?: number;
  startTimeMs?: number;
}

const FRAMING_FLAGS: Record<Framing, readonly string[]> = {
  '8N1': ['cs8', '-parenb', '-cstopb'],
  '8E1': ['cs8', 'parenb', '-parodd', '-cmspar', '-cstopb'],
  '8O1': ['cs8', 'parenb', 'parodd', '-cmspar', '-cstopb'],
  '8M1': ['cs8', 'parenb', 'cmspar', 'parodd', '-cstopb'],
  '8S1': ['cs8', 'parenb', 'cmspar', '-parodd', '-cstopb'],
  '7E1': ['cs7', 'parenb', '-parodd', '-cmspar', '-cstopb'],
  '7O1': ['cs7', 'parenb', 'parodd', '-cmspar', '-cstopb'],
  '8N2': ['cs8', '-parenb', 'cstopb'],
};

export function isValidFraming(value: string): value is Framing {
  return value in FRAMING_FLAGS;
}

export interface ConfiguredBaudInfo {
  requestedBaud: number;
  actualBaud: number;
}

/**
 * Configure a Linux tty device into raw non-blocking timed-read mode via stty,
 * enabling parmrk (after raw!) so framing/parity errors are marked with 0xFF 0x00 <byte>.
 */
export function configureSerialPort(
  device: string,
  baud: number,
  framing: Framing,
  detectErrors = true,
): ConfiguredBaudInfo {
  const framingFlags = FRAMING_FLAGS[framing];
  const hasParity = framing[1] !== 'N';
  const errorFlags = detectErrors
    ? ['-ignpar', 'parmrk', hasParity ? 'inpck' : '-inpck']
    : ['-ignpar', '-parmrk', '-inpck'];

  const sttyBaud = STANDARD_STTY_BAUDS.has(baud) ? String(baud) : '57600';

  resetToStandardBaud(device);

  execFileSync('stty', [
    '-F',
    device,
    sttyBaud,
    ...framingFlags,
    'raw',
    ...errorFlags,
    '-echo',
    '-echoe',
    '-echok',
    '-echoctl',
    '-echoke',
    '-ixon',
    '-ixoff',
    '-crtscts',
    'clocal',
    'cread',
    'min',
    '0',
    'time',
    '1',
  ]);

  if (!STANDARD_STTY_BAUDS.has(baud)) {
    const { ispeed, ospeed } = applyCustomBaud(device, baud);
    const inDrift = Math.abs(ispeed - baud) / baud;
    const outDrift = Math.abs(ospeed - baud) / baud;
    if (inDrift > 0.02 || outDrift > 0.02) {
      throw new Error(
        `Custom baud ${baud} outside ±2% tolerance on ${device} (got ispeed=${ispeed}, ospeed=${ospeed})`,
      );
    }
    return { requestedBaud: baud, actualBaud: ispeed };
  }

  return { requestedBaud: baud, actualBaud: baud };
}

type ParmrkState = 'idle' | 'saw_ff' | 'saw_ff_00';

/**
 * Passive serial port reader that groups burst bytes into frames using an inter-byte gap
 * and decodes Linux parmrk error markers (0xFF 0x00 <byte>).
 */
export class SerialTap {
  public readonly device: string;
  public readonly label: string;
  public baud: number;
  public actualBaud: number;
  public framing: Framing;
  private readonly gapMs: number;
  private readonly startTimeMs: number;

  private running = false;
  private fh: fs.promises.FileHandle | null = null;
  private loopPromise: Promise<void> | null = null;
  private onFrameCallback: ((frame: CapturedFrame) => void) | null = null;

  private parmrkState: ParmrkState = 'idle';
  private pendingBytes: number[] = [];
  private pendingErrors: boolean[] = [];
  private pendingTimestampIso = '';
  private pendingElapsedMs = 0;
  private gapTimer: NodeJS.Timeout | null = null;

  constructor(options: SerialTapOptions) {
    this.device = options.device;
    this.label = options.label;
    this.baud = options.baud;
    this.actualBaud = options.baud;
    this.framing = options.framing;
    this.gapMs = options.gapMs ?? 25;
    this.startTimeMs = options.startTimeMs ?? Date.now();
  }

  public async start(onFrame: (frame: CapturedFrame) => void): Promise<void> {
    if (this.running) {
      return;
    }
    if (!fs.existsSync(this.device)) {
      throw new Error(`Serial device ${this.device} not found.`);
    }

    const info = configureSerialPort(this.device, this.baud, this.framing);
    this.actualBaud = info.actualBaud;
    this.fh = await fs.promises.open(this.device, fs.constants.O_RDONLY | fs.constants.O_NOCTTY);
    this.onFrameCallback = onFrame;
    this.parmrkState = 'idle';
    this.running = true;
    this.loopPromise = this.readLoop();
  }

  public setBaud(newBaud: number): void {
    this.flushPending();
    this.parmrkState = 'idle';
    this.baud = newBaud;
    const info = configureSerialPort(this.device, newBaud, this.framing);
    this.actualBaud = info.actualBaud;
  }

  public setFraming(newFraming: Framing): void {
    this.flushPending();
    this.parmrkState = 'idle';
    this.framing = newFraming;
    const info = configureSerialPort(this.device, this.baud, newFraming);
    this.actualBaud = info.actualBaud;
  }

  private async readLoop(): Promise<void> {
    const buf = Buffer.allocUnsafe(512);
    while (this.running && this.fh) {
      try {
        const { bytesRead } = await this.fh.read(buf, 0, buf.length, null);
        if (bytesRead > 0) {
          this.decodeParmrkChunk(buf.subarray(0, bytesRead));
        } else {
          // 100ms stty timeout elapsed with no bytes; yield cleanly
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      } catch (err) {
        if (!this.running) {
          break;
        }
        throw err;
      }
    }
  }

  private decodeParmrkChunk(chunk: Buffer): void {
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (this.parmrkState === 'idle') {
        if (b === 0xff) {
          this.parmrkState = 'saw_ff';
        } else {
          this.enqueueDecodedByte(b, false);
        }
      } else if (this.parmrkState === 'saw_ff') {
        if (b === 0xff) {
          this.parmrkState = 'idle';
          this.enqueueDecodedByte(0xff, false);
        } else if (b === 0x00) {
          this.parmrkState = 'saw_ff_00';
        } else {
          this.parmrkState = 'idle';
          this.enqueueDecodedByte(0xff, false);
          this.enqueueDecodedByte(b, false);
        }
      } else {
        this.parmrkState = 'idle';
        this.enqueueDecodedByte(b, true);
      }
    }
  }

  private enqueueDecodedByte(byte: number, hasError: boolean): void {
    if (this.pendingBytes.length === 0) {
      const now = Date.now();
      this.pendingTimestampIso = new Date(now).toISOString();
      this.pendingElapsedMs = now - this.startTimeMs;
    }

    this.pendingBytes.push(byte);
    this.pendingErrors.push(hasError);

    if (this.pendingBytes.length >= 256) {
      this.flushPending();
      return;
    }

    if (this.gapTimer) {
      clearTimeout(this.gapTimer);
    }
    this.gapTimer = setTimeout(() => {
      this.gapTimer = null;
      this.flushPending();
    }, this.gapMs);
    this.gapTimer.unref();
  }

  private flushPending(): void {
    if (this.gapTimer) {
      clearTimeout(this.gapTimer);
      this.gapTimer = null;
    }
    if (this.pendingBytes.length === 0 || !this.onFrameCallback) {
      return;
    }
    const bytes = Buffer.from(this.pendingBytes);
    const errorFlags = this.pendingErrors;
    let errorCount = 0;
    for (const flag of errorFlags) {
      if (flag) errorCount += 1;
    }
    const frame: CapturedFrame = {
      timestampIso: this.pendingTimestampIso,
      elapsedMs: this.pendingElapsedMs,
      label: this.label,
      device: this.device,
      baud: this.baud,
      framing: this.framing,
      bytes,
      errorFlags,
      errorCount,
    };
    this.pendingBytes = [];
    this.pendingErrors = [];
    this.onFrameCallback(frame);
  }

  public async stop(): Promise<void> {
    this.running = false;
    this.flushPending();
    if (this.loopPromise) {
      try {
        await this.loopPromise;
      } catch {
        // Ignore read error during shutdown
      }
      this.loopPromise = null;
    }
    if (this.fh) {
      await this.fh.close().catch(() => {});
      this.fh = null;
    }
  }
}
