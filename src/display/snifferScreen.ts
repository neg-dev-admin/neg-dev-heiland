import path from 'node:path';
import type { HeilandState } from '../protocol/heiland.js';
import type { Framing } from '../serial/port.js';
import { MonoCanvas, type Rotation } from './canvas.js';
import { Adafruit213Epd, type EpdDriverVariant } from './ssd1680.js';

export interface SnifferPortSummary {
  device: string;
  label: string;
  bytes: number;
  frames: number;
}

export interface LastFrameSummary {
  label: string;
  elapsedMs: number;
  hexBytes: string[];
  ascii: string;
  length: number;
}

export interface SnifferScreenState {
  baud: number;
  framing: Framing;
  ports: SnifferPortSummary[];
  frameCount: number;
  totalBytes: number;
  markCount: number;
  recording: boolean;
  lastFrame: LastFrameSummary | null;
  heiland?: HeilandState;
}

function fitText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return text.slice(0, Math.max(0, maxChars - 2)) + '..';
}

export function formatAscii(bytes: Buffer, maxChars = 32): string {
  let out = '';
  const limit = Math.min(bytes.length, maxChars);
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }
  if (bytes.length > maxChars) {
    return out.slice(0, maxChars - 2) + '..';
  }
  return out;
}

export function formatElapsedShort(elapsedMs: number): string {
  const secs = (elapsedMs / 1000).toFixed(2);
  return `+${secs}s`;
}

function formatCompactPortLabel(label: string): string {
  if (label === 'COMF_TX') return 'TX';
  if (label === 'CTRL_TX') return 'RX';
  return label;
}

function formatDirectionHeader(label: string): string {
  if (label === 'COMF_TX') return 'COMF->CTRL';
  if (label === 'CTRL_TX') return 'CTRL->COMF';
  return label;
}

function formatModeLine(heiland: HeilandState): string {
  const dd = heiland.densityRange ? `  dD:${heiland.densityRange}` : '';
  if (heiland.mode === 'exposing') return 'MODE: EXPOSING';
  if (heiland.mode === 'paused') return 'MODE: PAUSED';
  if (heiland.mode === 'focus') return 'MODE: FOCUS';
  if (heiland.mode === 'measure') return `MODE: MEASURE${dd}`;
  if (heiland.mode === 'zone') return `MODE: ZONE BAR${dd}`;
  if (heiland.burnSlot === '0') return `MODE: BASE (B0)${dd}`;
  if (heiland.burnSlot !== null) return `MODE: BURN #${heiland.burnSlot}${dd}`;
  return `MODE: NORMAL${dd}`;
}

export function renderSnifferScreen(canvas: MonoCanvas, state: SnifferScreenState): void {
  const { width, height } = canvas;
  const maxChars = Math.floor((width - 14) / 6);
  canvas.clear('white');

  // Outer border + top inverted status bar
  canvas.drawRect(2, 2, width - 4, height - 4, 'black');
  canvas.fillRect(2, 2, width - 4, 18, 'black');

  const recFlag = state.recording ? ' *REC' : '';
  const hasHeilandState =
    state.heiland &&
    (state.heiland.grade !== null ||
      state.heiland.time !== null ||
      state.heiland.densityRange !== null ||
      state.heiland.zoneLeds.length > 0 ||
      state.heiland.lastEvent !== null);

  if (hasHeilandState && state.heiland) {
    const h = state.heiland;
    const headerText = fitText(`HEILAND  ${state.baud} ${state.framing}${recFlag}`, maxChars);
    canvas.drawText(headerText, 7, 8, { scale: 1, color: 'white' });

    const gText = h.mode === 'focus' || h.mode === 'measure' ? '---' : (h.grade ?? '--.-');
    const tText = h.mode === 'focus' || h.mode === 'measure' ? '---' : h.time ? `${h.time}s` : '--.-s';
    const bigLine = `G ${gText}  T ${tText}`;
    const bigScale = canvas.measureText(bigLine, 2).width <= width - 14 ? 2 : 1;
    canvas.drawText(bigLine, 7, bigScale === 2 ? 24 : 27, { scale: bigScale, color: 'black' });

    canvas.drawHLine(4, 43, width - 8, 'black');
    canvas.drawText(fitText(formatModeLine(h), maxChars), 7, 48, { scale: 1, color: 'black' });

    const eventText = h.lastEvent ?? 'Listening...';
    if (eventText.length <= maxChars) {
      canvas.drawText(eventText, 7, 62, { scale: 1, color: 'black' });
    } else {
      canvas.drawText(eventText.slice(0, maxChars), 7, 60, { scale: 1, color: 'black' });
      canvas.drawText(fitText(eventText.slice(maxChars), maxChars), 7, 71, {
        scale: 1,
        color: 'black',
      });
    }

    const footerLineY = height - 21;
    canvas.drawHLine(4, footerLineY, width - 8, 'black');
    const counters =
      state.ports.length === 2
        ? `${formatCompactPortLabel(state.ports[0].label)}:${state.ports[0].frames}F ${formatCompactPortLabel(state.ports[1].label)}:${state.ports[1].frames}F`
        : `${state.frameCount}F/${state.totalBytes}B`;
    const footer = fitText(`${counters}  #6:MARK(${state.markCount})`, maxChars);
    canvas.drawText(footer, 7, footerLineY + 6, { scale: 1, color: 'black' });
    return;
  }

  const headerText = fitText(`RS-232  ${state.baud} ${state.framing}${recFlag}`, maxChars);
  canvas.drawText(headerText, 7, 8, { scale: 1, color: 'white' });

  // Port & traffic counter row
  let portRow: string;
  if (state.ports.length === 2) {
    const [p0, p1] = state.ports;
    portRow = fitText(
      `${formatCompactPortLabel(p0.label)}:${p0.bytes}B/${p0.frames}F  ${formatCompactPortLabel(p1.label)}:${p1.bytes}B/${p1.frames}F`,
      maxChars,
    );
  } else {
    const portNames = state.ports
      .map((p) => `${p.label}(${path.basename(p.device).replace('tty', '')})`)
      .join('+');
    const counters = `${state.totalBytes}B/${state.frameCount}F`;
    portRow = fitText(`${portNames}  ${counters}`, maxChars);
  }
  canvas.drawText(portRow, 7, 24, { scale: 1, color: 'black' });

  canvas.drawHLine(4, 34, width - 8, 'black');

  // Middle payload or listening state
  if (!state.lastFrame) {
    const listening = 'LISTENING...';
    const lm = canvas.measureText(listening, 2);
    const lx = Math.max(6, Math.floor((width - lm.width) / 2));
    canvas.drawText(listening, lx, 49, { scale: 2, color: 'black' });

    const hint = 'Turn knob or press key';
    const hm = canvas.measureText(hint, 1);
    const hx = Math.max(6, Math.floor((width - hm.width) / 2));
    canvas.drawText(hint, hx, 72, { scale: 1, color: 'black' });
  } else {
    const last = state.lastFrame;
    const dirLabel = formatDirectionHeader(last.label);
    const meta = fitText(
      `[${dirLabel}] ${formatElapsedShort(last.elapsedMs)} (${last.length}B)`,
      maxChars,
    );
    canvas.drawText(meta, 7, 39, { scale: 1, color: 'black' });

    const hexLine1 = last.hexBytes.slice(0, 11).join(' ');
    const hexRest = last.hexBytes.slice(11, 22).join(' ');
    const hexLine2 = last.hexBytes.length > 22 ? `${hexRest}..` : hexRest;

    canvas.drawText(`HEX: ${hexLine1}`, 7, 51, { scale: 1, color: 'black' });
    if (hexLine2.length > 0) {
      canvas.drawText(`     ${hexLine2}`, 7, 62, { scale: 1, color: 'black' });
    }

    canvas.drawText(fitText(`ASC: ${last.ascii}`, maxChars), 7, 76, { scale: 1, color: 'black' });
  }

  // Bottom footer bar
  const footerLineY = height - 21;
  canvas.drawHLine(4, footerLineY, width - 8, 'black');
  const footer = fitText(`#5:BAUD  #6:MARK(${state.markCount})`, maxChars);
  canvas.drawText(footer, 7, footerLineY + 6, { scale: 1, color: 'black' });
}

export interface DisplayUpdaterOptions {
  driver: EpdDriverVariant;
  rotate: Rotation;
  minIntervalMs?: number;
}

/**
 * Coalesces and throttles e-Ink refreshes so bursts of RS-232 traffic
 * never queue overlapping SPI updates.
 */
export class DisplayUpdater {
  private readonly epd: Adafruit213Epd;
  private readonly canvas: MonoCanvas;
  private readonly minIntervalMs: number;

  private opened = false;
  private closed = false;
  private isRendering = false;
  private lastRenderEndMs = 0;
  private throttleTimer: NodeJS.Timeout | null = null;
  private pendingState: SnifferScreenState | null = null;
  private pendingForce = false;
  private activeRenderPromise: Promise<void> | null = null;

  constructor(options: DisplayUpdaterOptions) {
    this.epd = new Adafruit213Epd({ driver: options.driver });
    this.canvas = new MonoCanvas(options.rotate);
    this.minIntervalMs = options.minIntervalMs ?? 4000;
  }

  public init(): void {
    if (this.opened || this.closed) {
      return;
    }
    this.epd.open();
    this.opened = true;
  }

  public requestUpdate(state: SnifferScreenState, force = false): void {
    if (this.closed) {
      return;
    }
    this.pendingState = state;
    this.pendingForce = this.pendingForce || force;
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.closed || this.isRendering || !this.pendingState) {
      return;
    }

    const now = Date.now();
    const elapsed = now - this.lastRenderEndMs;
    if (this.pendingForce || this.lastRenderEndMs === 0 || elapsed >= this.minIntervalMs) {
      if (this.throttleTimer) {
        clearTimeout(this.throttleTimer);
        this.throttleTimer = null;
      }
      const nextState = this.pendingState;
      this.pendingState = null;
      this.pendingForce = false;
      this.activeRenderPromise = this.performRender(nextState);
      return;
    }

    if (!this.throttleTimer) {
      const waitMs = Math.max(50, this.minIntervalMs - elapsed);
      this.throttleTimer = setTimeout(() => {
        this.throttleTimer = null;
        this.scheduleNext();
      }, waitMs);
      this.throttleTimer.unref();
    }
  }

  private async performRender(state: SnifferScreenState): Promise<void> {
    this.isRendering = true;
    try {
      if (!this.opened) {
        this.init();
      }
      renderSnifferScreen(this.canvas, state);
      await this.epd.display(this.canvas.toNativeBuffer());
    } catch (err) {
      console.error('e-Ink update error:', err instanceof Error ? err.message : err);
    } finally {
      this.lastRenderEndMs = Date.now();
      this.isRendering = false;
      this.activeRenderPromise = null;
      if (!this.closed && this.pendingState) {
        this.scheduleNext();
      }
    }
  }

  public async flushAndClose(finalState?: SnifferScreenState): Promise<void> {
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
    }
    if (finalState && !this.closed) {
      this.pendingState = finalState;
      this.pendingForce = true;
      if (!this.isRendering) {
        this.scheduleNext();
      }
    }
    this.closed = true;
    if (this.activeRenderPromise) {
      await this.activeRenderPromise;
    }
    this.epd.close();
  }
}
