export interface ComfortCommand {
  byte: number;
  ascii: string;
  name: string;
  known: boolean;
}

export interface ZoneLedEntry {
  index: number;
  blink: boolean;
}

export type ControllerToken =
  | { type: 'grade'; value: string | null }
  | { type: 'time'; value: string | null }
  | { type: 'burn'; slot: string | null }
  | { type: 'blink'; target: 'G' | 'T' }
  | { type: 'led'; clearAll: boolean; on: ZoneLedEntry[]; off: ZoneLedEntry[]; rawBytes: number[] }
  | { type: 'density'; value: string }
  | { type: 'config'; pairs: Array<{ code: number; value: number }> }
  | { type: 'unknown'; bytes: number[] };

export type HeilandMode = 'normal' | 'focus' | 'measure' | 'zone' | 'exposing' | 'paused';

export interface HeilandState {
  grade: string | null;
  time: string | null;
  burnSlot: string | null;
  densityRange: string | null;
  zoneLeds: ZoneLedEntry[];
  mode: HeilandMode;
  lastCommand: string | null;
  lastEvent: string | null;
}

export interface ExposureRecord {
  status: 'completed' | 'paused';
  grade: string | null;
  plannedTimeSec: number | null;
  remainingTimeSec: number;
  actualElapsedSec: number | null;
  burnSlot: string | null;
  densityRange: string | null;
  zoneLeds: ZoneLedEntry[];
  startedAtMs: number;
  endedAtMs: number;
  trigger: 'comfort' | 'controller';
}

export interface DialogEvent {
  elapsedMs: number;
  command: ComfortCommand | null;
  tokens: ControllerToken[];
  summary: string;
  state: HeilandState;
}

export interface DialogCallbacks {
  onDialog: (event: DialogEvent) => void;
  onCountdownTick?: (time: string, elapsedMs: number, state: HeilandState) => void;
  onZoneTick?: (leds: ZoneLedEntry[], elapsedMs: number, state: HeilandState) => void;
  onExposure?: (record: ExposureRecord) => void;
  /** When > 0, automatically marks an active exposure as paused if countdown ticks stop (Pin-3-only mode). */
  pauseTimeoutMs?: number;
}

const COMFORT_COMMANDS: Record<number, { ascii: string; name: string }> = {
  0x47: { ascii: 'G', name: 'Grade knob CW (+)' },
  0x67: { ascii: 'g', name: 'Grade knob CCW (-)' },
  0x46: { ascii: 'F', name: 'Grade button press (Focus)' },
  0x66: { ascii: 'f', name: 'Grade button long-press (Measure)' },
  0x54: { ascii: 'T', name: 'Time knob CW (+)' },
  0x74: { ascii: 't', name: 'Time knob CCW (-)' },
  0x53: { ascii: 'S', name: 'Time button press (Start/Pause)' },
  0x42: { ascii: 'B', name: 'Burn-in knob CW (+)' },
  0x62: { ascii: 'b', name: 'Burn-in knob CCW (-)' },
};

const CONFIG_OPCODES = new Set<number>([0x2c, 0x2a, 0x2b, 0x1f, 0x21]);

function isNumericDisplayChar(byte: number): boolean {
  return byte === 0x20 || byte === 0x2e || (byte >= 0x30 && byte <= 0x39);
}

function formatHexByte(byte: number): string {
  return byte.toString(16).toUpperCase().padStart(2, '0');
}

export function formatZoneLed(entry: ZoneLedEntry): string {
  return `#${entry.index}${entry.blink ? '*' : ''}`;
}

function formatZoneLedSignature(leds: ZoneLedEntry[]): string {
  return leds.map(formatZoneLed).join(',');
}

function formatLedTokenSummary(
  tok: Extract<ControllerToken, { type: 'led' }>,
): string {
  const parts: string[] = [];
  if (tok.off.length > 0) {
    parts.push(`LED_OFF[${tok.off.map(formatZoneLed).join(',')}]`);
  }
  if (tok.on.length > 0) {
    parts.push(`LED_ON[${tok.on.map(formatZoneLed).join(',')}]`);
  }
  if (tok.clearAll) {
    parts.push('LED=CLEAR');
  }
  if (parts.length === 0) {
    return `LED[${tok.rawBytes.map(formatHexByte).join(' ')}]`;
  }
  return parts.join(' ');
}

const DENSITY_RE = /^\d\.\d{2}$/;

export function formatSlotLabel(slot: string | null): string {
  if (slot === null) return 'Normal';
  if (slot === '0') return 'Base (B0)';
  return `Burn #${slot}`;
}

export function parseComfortBytes(buf: Buffer): ComfortCommand[] {
  const cmds: ComfortCommand[] = [];
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i];
    const known = COMFORT_COMMANDS[byte];
    if (known) {
      cmds.push({ byte, ascii: known.ascii, name: known.name, known: true });
    } else {
      const printable = byte >= 0x20 && byte <= 0x7e ? ` '${String.fromCharCode(byte)}'` : '';
      cmds.push({
        byte,
        ascii: byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.',
        name: `Unknown Comfort cmd 0x${formatHexByte(byte)}${printable}`,
        known: false,
      });
    }
  }
  return cmds;
}

export function parseControllerTokens(buf: Buffer): ControllerToken[] {
  const tokens: ControllerToken[] = [];
  let i = 0;

  const pushConfigPair = (code: number, value: number): void => {
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'config') {
      prev.pairs.push({ code, value });
    } else {
      tokens.push({ type: 'config', pairs: [{ code, value }] });
    }
  };

  const pushUnknownByte = (byte: number): void => {
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'unknown') {
      prev.bytes.push(byte);
    } else {
      tokens.push({ type: 'unknown', bytes: [byte] });
    }
  };

  while (i < buf.length) {
    const byte = buf[i];

    if (CONFIG_OPCODES.has(byte) && i + 1 < buf.length) {
      pushConfigPair(byte, buf[i + 1]);
      i += 2;
      continue;
    }

    if (byte === 0x47 || byte === 0x54) {
      // 'G' or 'T'
      let end = i + 1;
      const limit = Math.min(buf.length, i + 5);
      while (end < limit && isNumericDisplayChar(buf[end])) {
        end += 1;
      }
      if (end === i + 1) {
        tokens.push({ type: 'blink', target: byte === 0x47 ? 'G' : 'T' });
      } else {
        const consumed = end - (i + 1);
        const raw = buf.subarray(i + 1, end).toString('ascii').trim();
        if (byte === 0x47 && consumed === 4 && raw.length === 4 && DENSITY_RE.test(raw)) {
          if (end < buf.length && buf[end] === 0x20) {
            end += 1;
          }
          tokens.push({ type: 'density', value: raw });
        } else {
          tokens.push({
            type: byte === 0x47 ? 'grade' : 'time',
            value: raw.length > 0 ? raw : null,
          });
        }
      }
      i = end;
      continue;
    }

    if (byte === 0x42 && i + 1 < buf.length) {
      // 'B' + slot char ('0', '1', '2', or ' ')
      const slotByte = buf[i + 1];
      if (slotByte === 0x20) {
        tokens.push({ type: 'burn', slot: null });
      } else {
        tokens.push({ type: 'burn', slot: String.fromCharCode(slotByte) });
      }
      i += 2;
      continue;
    }

    if (byte === 0x4c && i + 1 < buf.length && buf[i + 1] >= 0x80) {
      // 'L' + consecutive high-bit Zone LED bytes (0x80..0xFF)
      const rawBytes: number[] = [];
      let clearAll = false;
      const on: ZoneLedEntry[] = [];
      const off: ZoneLedEntry[] = [];
      let end = i + 1;
      while (end < buf.length && buf[end] >= 0x80) {
        const b = buf[end];
        rawBytes.push(b);
        if (b === 0xff) {
          clearAll = true;
        } else {
          const entry: ZoneLedEntry = {
            index: b & 0x1f,
            blink: (b & 0x40) !== 0,
          };
          if ((b & 0x20) !== 0) {
            off.push(entry);
          } else {
            on.push(entry);
          }
        }
        end += 1;
      }
      tokens.push({ type: 'led', clearAll, on, off, rawBytes });
      i = end;
      continue;
    }

    pushUnknownByte(byte);
    i += 1;
  }

  return tokens;
}

export function formatTokensSummary(tokens: ControllerToken[], stateAfter?: HeilandState): string {
  const parts: string[] = [];
  let sawBlank = false;
  let sawBurn: string | null | undefined;
  let sawGrade: string | null | undefined;
  let sawDensity: string | undefined;
  let sawTime: string | null | undefined;
  const ledSummaries: string[] = [];
  const cfgPairs: string[] = [];
  const unknownBytes: number[] = [];

  for (const tok of tokens) {
    switch (tok.type) {
      case 'burn':
        sawBurn = tok.slot;
        break;
      case 'grade':
        sawGrade = tok.value;
        if (tok.value === null) sawBlank = true;
        break;
      case 'density':
        sawDensity = tok.value;
        break;
      case 'time':
        sawTime = tok.value;
        if (tok.value === null) sawBlank = true;
        break;
      case 'led':
        ledSummaries.push(formatLedTokenSummary(tok));
        break;
      case 'config':
        for (const p of tok.pairs) {
          cfgPairs.push(`${formatHexByte(p.code)}=${formatHexByte(p.value)}`);
        }
        break;
      case 'unknown':
        unknownBytes.push(...tok.bytes);
        break;
      case 'blink':
        break;
    }
  }

  if (sawBurn !== undefined) {
    if (sawBurn === null) {
      if (stateAfter?.mode === 'focus') {
        parts.push('Focus/Blank');
      } else if (stateAfter?.mode === 'measure') {
        parts.push('Measure mode');
      } else if (stateAfter?.mode === 'zone') {
        parts.push('Zone bar');
      } else if (stateAfter?.mode === 'exposing') {
        parts.push('Exposing');
      } else {
        parts.push('Normal mode');
      }
    } else if (sawBurn === '0') {
      parts.push('Base (B0)');
    } else {
      parts.push(`Burn #${sawBurn}`);
    }
  } else if (sawBlank) {
    parts.push('Blank display');
  }

  if (sawGrade !== undefined && sawGrade !== null) {
    parts.push(`Grade: ${sawGrade}`);
  }
  if (sawDensity !== undefined) {
    parts.push(`ΔD ${sawDensity}`);
  }
  if (sawTime !== undefined && sawTime !== null) {
    parts.push(`Time: ${sawTime}s`);
  }
  if (ledSummaries.length > 0) {
    parts.push(ledSummaries.join(' '));
  }
  if (cfgPairs.length > 0) {
    parts.push(`cfg(${cfgPairs.join(',')})`);
  }
  if (unknownBytes.length > 0) {
    parts.push(`RAW[${unknownBytes.map(formatHexByte).join(' ')}]`);
  }

  if (parts.length === 0) {
    const blinks = tokens.filter((t) => t.type === 'blink').map((t) => t.target);
    if (blinks.length > 0) {
      return `Blink(${blinks.join('')})`;
    }
    return 'Ack';
  }

  return parts.join(' | ');
}

interface PendingInteraction {
  command: ComfortCommand;
  elapsedMs: number;
  tokens: ControllerToken[];
  timer: NodeJS.Timeout;
  wasExposingOnStart: boolean;
}

interface ActiveExposure {
  grade: string | null;
  plannedTimeSec: number | null;
  burnSlot: string | null;
  startedAtMs: number;
  trigger: 'comfort' | 'controller';
}

function hasExposureConfig(tokens: ControllerToken[]): boolean {
  return tokens.some(
    (t) => t.type === 'config' && t.pairs.some((p) => p.code === 0x2c && p.value === 0x6d),
  );
}

function hasFocusOrMeasureConfig(tokens: ControllerToken[]): boolean {
  return tokens.some(
    (t) => t.type === 'config' && t.pairs.some((p) => p.code === 0x2c && p.value === 0x45),
  );
}

/**
 * Stateful parser pairing Comfort commands (Pin 2) with Splitgrade Controller responses (Pin 3),
 * collapsing blink pulses, deduplicating 12.5 Hz countdown ticks, and emitting ExposureRecord events.
 */
export class HeilandDialogTracker {
  private readonly callbacks: DialogCallbacks;
  private state: HeilandState = {
    grade: null,
    time: null,
    burnSlot: null,
    densityRange: null,
    zoneLeds: [],
    mode: 'normal',
    lastCommand: null,
    lastEvent: null,
  };
  private pending: PendingInteraction | null = null;
  private lastNumericTime: number | null = null;
  private lastSelectedSlot: string | null = null;
  private lastPlannedTime: string | null = null;
  private lastZoneSignature: string | null = null;
  private activeExposure: ActiveExposure | null = null;
  private pauseTimer: NodeJS.Timeout | null = null;
  private lastTickElapsedMs = 0;

  constructor(callbacks: DialogCallbacks) {
    this.callbacks = callbacks;
  }

  public getState(): HeilandState {
    return { ...this.state, zoneLeds: this.state.zoneLeds.map((l) => ({ ...l })) };
  }

  public onComfortFrame(buf: Buffer, elapsedMs: number): void {
    const cmds = parseComfortBytes(buf);
    for (const cmd of cmds) {
      if (this.pending) {
        this.finalizePending();
      }

      this.state.lastCommand = cmd.name;
      const wasExposing = this.state.mode === 'exposing';

      if (cmd.byte === 0x53 && wasExposing) {
        // 'S' pauses active exposure; controller stops ticking right away
        this.clearPauseTimer();
        this.state.mode = 'paused';
        const timer = setTimeout(() => this.finalizePending(), 120);
        timer.unref();
        this.pending = {
          command: cmd,
          elapsedMs,
          tokens: [],
          timer,
          wasExposingOnStart: true,
        };
        continue;
      }

      if (cmd.byte === 0x46) {
        this.state.mode = this.state.mode === 'focus' ? 'normal' : 'focus';
      } else if (cmd.byte === 0x66) {
        this.state.mode = 'measure';
      }

      const windowMs =
        cmd.byte === 0x53
          ? 650
          : cmd.byte === 0x42 || cmd.byte === 0x62 || cmd.byte === 0x46 || cmd.byte === 0x66
            ? 600
            : 180;

      const timer = setTimeout(() => this.finalizePending(), windowMs);
      timer.unref();
      this.pending = {
        command: cmd,
        elapsedMs,
        tokens: [],
        timer,
        wasExposingOnStart: false,
      };
    }
  }

  public onControllerFrame(buf: Buffer, elapsedMs: number): void {
    const tokens = parseControllerTokens(buf);
    const isExposureStartFrame = hasExposureConfig(tokens);
    const isExposureFrame = isExposureStartFrame || this.state.mode === 'exposing';

    this.applyTokensToState(tokens, isExposureFrame, hasFocusOrMeasureConfig(tokens));

    if (this.pending) {
      this.pending.tokens.push(...tokens);
      if (this.shouldFlushPendingEarly(this.pending)) {
        this.finalizePending();
      }
      return;
    }

    const nonBlink = tokens.filter((t) => t.type !== 'blink');
    if (nonBlink.length === 0) {
      // Pure display blink pulse outside an interaction; ignore in parsed dialog
      return;
    }

    // Zone System LED bar frames (deduplicated)
    const allLedTokens = nonBlink.length >= 1 && nonBlink.every((t) => t.type === 'led');
    if (allLedTokens) {
      const ledTokens = nonBlink as Array<Extract<ControllerToken, { type: 'led' }>>;
      const hasClearOnly = ledTokens.every((t) => t.clearAll && t.on.length === 0);
      if (!hasClearOnly) {
        const lastOnToken = [...ledTokens].reverse().find((t) => !t.clearAll && t.on.length > 0);
        if (lastOnToken) {
          const sig = formatZoneLedSignature(lastOnToken.on);
          if (sig !== this.lastZoneSignature) {
            this.lastZoneSignature = sig;
            const leds = lastOnToken.on.map((l) => ({ ...l }));
            this.state.lastEvent = `Zone bar: ${leds.map(formatZoneLed).join(', ')}`;
            this.callbacks.onZoneTick?.(leds, elapsedMs, this.getState());
          }
          const endsWithClear = ledTokens[ledTokens.length - 1].clearAll;
          if (!endsWithClear) {
            return;
          }
          this.lastZoneSignature = null;
        }
      } else {
        this.lastZoneSignature = null;
      }
    }

    // Probe density scan frames (summarize coalesced ΔD readings)
    const allDensityTokens = nonBlink.length >= 1 && nonBlink.every((t) => t.type === 'density');
    if (allDensityTokens) {
      const lastDensity = nonBlink[nonBlink.length - 1] as { type: 'density'; value: string };
      const stops = (Number(lastDensity.value) / 0.301).toFixed(1);
      const summary = `ΔD ${lastDensity.value} (~${stops} stops)`;
      this.state.lastEvent = summary;
      this.callbacks.onDialog({
        elapsedMs,
        command: null,
        tokens: nonBlink,
        summary: `Probe Density -> ${summary}`,
        state: this.getState(),
      });
      return;
    }

    // Controller-triggered Exposure Start (no preceding Comfort 'S')
    if (isExposureStartFrame) {
      const plannedStr = this.lastPlannedTime ?? this.state.time;
      const parsedPlanned = plannedStr !== null ? Number(plannedStr) : NaN;
      const plannedTimeSec = Number.isFinite(parsedPlanned) ? parsedPlanned : null;
      const slot = this.lastSelectedSlot;
      this.state.mode = 'exposing';
      this.state.burnSlot = slot;
      this.activeExposure = {
        grade: this.state.grade,
        plannedTimeSec,
        burnSlot: slot,
        startedAtMs: elapsedMs,
        trigger: 'controller',
      };
      this.lastTickElapsedMs = elapsedMs;
      this.armPauseTimer(true);
      const timeLabel = plannedTimeSec !== null ? `${plannedTimeSec.toFixed(2)}s` : '?';
      const detail = `${formatSlotLabel(slot)} | Grade: ${this.state.grade ?? '?'} | ${timeLabel}`;
      this.state.lastEvent = `EXP START: ${detail}`;
      this.callbacks.onDialog({
        elapsedMs,
        command: null,
        tokens: nonBlink,
        summary: `CTRL Exposure Start -> ${detail}`,
        state: this.getState(),
      });
      return;
    }

    // Countdown tick(s): one or more non-null Time tokens (handles coalesced ticks like T5.29T5.28)
    const allTimeTicks =
      nonBlink.length >= 1 && nonBlink.every((t) => t.type === 'time' && t.value !== null);
    if (allTimeTicks) {
      const lastTick = nonBlink[nonBlink.length - 1] as { type: 'time'; value: string };
      const lastTimeStr = lastTick.value;
      const numVal = Number(lastTimeStr);

      if (this.state.mode === 'exposing' && numVal === 0) {
        this.completeActiveExposure(lastTimeStr, elapsedMs, nonBlink);
        return;
      }

      const isTick =
        this.state.mode === 'exposing' ||
        (this.lastNumericTime !== null && Number.isFinite(numVal) && numVal < this.lastNumericTime);
      if (Number.isFinite(numVal)) {
        this.lastNumericTime = numVal;
      }
      if (isTick) {
        if (this.state.mode !== 'exposing') {
          this.state.mode = 'exposing';
        }
        this.lastTickElapsedMs = elapsedMs;
        this.armPauseTimer(false);
        this.state.lastEvent = `Exposing: ${lastTimeStr}s`;
        this.callbacks.onCountdownTick?.(lastTimeStr, elapsedMs, this.getState());
        return;
      }
    }

    const summary = formatTokensSummary(nonBlink, this.state);
    this.state.lastEvent = summary;
    this.callbacks.onDialog({
      elapsedMs,
      command: null,
      tokens: nonBlink,
      summary: `CTRL update -> ${summary}`,
      state: this.getState(),
    });
  }

  private completeActiveExposure(
    finalTimeStr: string,
    elapsedMs: number,
    tokens: ControllerToken[],
  ): void {
    this.clearPauseTimer();
    this.state.mode = 'normal';
    this.state.time = finalTimeStr;
    this.lastNumericTime = 0;

    const active = this.activeExposure;
    this.activeExposure = null;

    const grade = active?.grade ?? this.state.grade;
    const burnSlot = active?.burnSlot ?? this.lastSelectedSlot;
    const plannedTimeSec =
      active?.plannedTimeSec ??
      (this.lastPlannedTime !== null && Number.isFinite(Number(this.lastPlannedTime))
        ? Number(this.lastPlannedTime)
        : null);
    const actualElapsedSec =
      plannedTimeSec ??
      (active ? Number(((elapsedMs - active.startedAtMs) / 1000).toFixed(2)) : null);

    const record: ExposureRecord = {
      status: 'completed',
      grade,
      plannedTimeSec,
      remainingTimeSec: 0,
      actualElapsedSec,
      burnSlot,
      densityRange: this.state.densityRange,
      zoneLeds: this.state.zoneLeds.map((l) => ({ ...l })),
      startedAtMs: active?.startedAtMs ?? elapsedMs,
      endedAtMs: elapsedMs,
      trigger: active?.trigger ?? 'controller',
    };

    const durationLabel =
      plannedTimeSec !== null
        ? `${plannedTimeSec.toFixed(2)}s`
        : actualElapsedSec !== null
          ? `${actualElapsedSec}s`
          : 'done';
    const detail = `${formatSlotLabel(burnSlot)} | Grade: ${grade ?? '?'} | ${durationLabel}`;
    this.state.lastEvent = `DONE: ${detail}`;

    this.callbacks.onExposure?.(record);
    this.callbacks.onDialog({
      elapsedMs,
      command: null,
      tokens,
      summary: `EXPOSURE COMPLETE -> ${detail}`,
      state: this.getState(),
    });
  }

  private applyTokensToState(
    tokens: ControllerToken[],
    isExposureFrame: boolean,
    isFocusMeasureFrame: boolean,
  ): void {
    for (const tok of tokens) {
      if (tok.type === 'grade') {
        if (tok.value !== null) {
          this.state.grade = tok.value;
        }
      } else if (tok.type === 'density') {
        this.state.densityRange = tok.value;
      } else if (tok.type === 'time') {
        if (tok.value !== null) {
          this.state.time = tok.value;
          const num = Number(tok.value);
          if (!isExposureFrame && Number.isFinite(num)) {
            this.lastPlannedTime = tok.value;
            this.lastNumericTime = num;
          } else if (isExposureFrame && this.lastPlannedTime === null && Number.isFinite(num)) {
            this.lastPlannedTime = tok.value;
          }
        }
      } else if (tok.type === 'burn') {
        if (tok.slot !== null) {
          this.state.burnSlot = tok.slot;
          this.lastSelectedSlot = tok.slot;
          if (!isExposureFrame) {
            this.state.mode = 'normal';
          }
        } else if (!isExposureFrame && !isFocusMeasureFrame) {
          // Returning to Normal mode (B ) outside exposure start & focus/measure blanking
          this.state.burnSlot = null;
          this.lastSelectedSlot = null;
        }
      } else if (tok.type === 'led') {
        if (!tok.clearAll && tok.on.length > 0) {
          this.state.mode = 'zone';
          this.state.zoneLeds = tok.on.map((l) => ({ ...l }));
        }
        if (tok.clearAll) {
          this.state.zoneLeds = [];
          if (this.state.mode === 'zone') {
            this.state.mode = 'normal';
          }
        }
      } else if (tok.type === 'config') {
        if (tok.pairs.some((p) => p.code === 0x2c && p.value === 0x6d)) {
          this.state.mode = 'exposing';
        }
      }
    }
    if (this.state.mode !== 'zone') {
      this.lastZoneSignature = null;
    }
    if (this.state.mode !== 'exposing') {
      this.clearPauseTimer();
    }
  }

  private shouldFlushPendingEarly(pending: PendingInteraction): boolean {
    const cmdByte = pending.command.byte;
    const hasBurn = pending.tokens.some((t) => t.type === 'burn');
    const hasGradeValue = pending.tokens.some((t) => t.type === 'grade' && t.value !== null);
    const hasTimeValue = pending.tokens.some((t) => t.type === 'time' && t.value !== null);
    const hasConfig = pending.tokens.some((t) => t.type === 'config');

    if (cmdByte === 0x47 || cmdByte === 0x67) {
      return hasGradeValue && hasTimeValue;
    }
    if (cmdByte === 0x54 || cmdByte === 0x74) {
      return hasTimeValue;
    }
    if (cmdByte === 0x42 || cmdByte === 0x62) {
      const hasSlot = pending.tokens.some((t) => t.type === 'burn' && t.slot !== null);
      return hasSlot || (hasBurn && hasGradeValue && hasTimeValue);
    }
    if (cmdByte === 0x46 || cmdByte === 0x66) {
      return hasConfig && hasBurn;
    }
    if (cmdByte === 0x53 && !pending.wasExposingOnStart) {
      return hasConfig && (hasTimeValue || hasGradeValue);
    }
    return false;
  }

  private finalizePending(): void {
    if (!this.pending) {
      return;
    }
    const { command, elapsedMs, tokens, timer, wasExposingOnStart } = this.pending;
    clearTimeout(timer);
    this.pending = null;

    if (command.byte === 0x53 && wasExposingOnStart) {
      const remainingNum = this.state.time !== null ? Number(this.state.time) : 0;
      const remainingTimeSec = Number.isFinite(remainingNum) ? remainingNum : 0;
      const active = this.activeExposure;
      const plannedTimeSec = active?.plannedTimeSec ?? null;
      const actualElapsedSec =
        plannedTimeSec !== null
          ? Number(Math.max(0, plannedTimeSec - remainingTimeSec).toFixed(2))
          : active
            ? Number(((elapsedMs - active.startedAtMs) / 1000).toFixed(2))
            : null;

      this.callbacks.onExposure?.({
        status: 'paused',
        grade: active?.grade ?? this.state.grade,
        plannedTimeSec,
        remainingTimeSec,
        actualElapsedSec,
        burnSlot: active?.burnSlot ?? this.lastSelectedSlot,
        densityRange: this.state.densityRange,
        zoneLeds: this.state.zoneLeds.map((l) => ({ ...l })),
        startedAtMs: active?.startedAtMs ?? elapsedMs,
        endedAtMs: elapsedMs,
        trigger: active?.trigger ?? 'comfort',
      });

      const pausedAt = this.state.time ? `${this.state.time}s` : 'stopped';
      const summary = `${command.name} -> EXPOSURE PAUSED at ${pausedAt}`;
      this.state.lastEvent = `Paused at ${pausedAt}`;
      this.callbacks.onDialog({
        elapsedMs,
        command,
        tokens,
        summary,
        state: this.getState(),
      });
      return;
    }

    if (command.byte === 0x53 && !wasExposingOnStart) {
      if (hasExposureConfig(tokens)) {
        this.state.mode = 'exposing';
        const slot = this.lastSelectedSlot;
        this.state.burnSlot = slot;
        const plannedStr = this.lastPlannedTime ?? this.state.time;
        const parsedPlanned = plannedStr !== null ? Number(plannedStr) : NaN;
        const plannedTimeSec = Number.isFinite(parsedPlanned) ? parsedPlanned : null;

        this.activeExposure = {
          grade: this.state.grade,
          plannedTimeSec,
          burnSlot: slot,
          startedAtMs: elapsedMs,
          trigger: 'comfort',
        };
        this.lastTickElapsedMs = elapsedMs;
        this.armPauseTimer(true);
        const timeLabel = plannedTimeSec !== null ? `${plannedTimeSec.toFixed(2)}s` : '?';
        const detail = `${formatSlotLabel(slot)} | Grade: ${this.state.grade ?? '?'} | ${timeLabel}`;
        this.state.lastEvent = `EXP START: ${detail}`;
        this.callbacks.onDialog({
          elapsedMs,
          command,
          tokens: tokens.filter((t) => t.type !== 'blink'),
          summary: `${command.name} -> EXPOSURE START: ${detail}`,
          state: this.getState(),
        });
        return;
      }
    }

    const nonBlink = tokens.filter((t) => t.type !== 'blink');
    if (
      command.byte === 0x46 &&
      nonBlink.some((t) => t.type === 'grade' && t.value !== null) &&
      !nonBlink.some((t) => t.type === 'config')
    ) {
      this.state.mode = 'normal';
    }

    const respSummary =
      nonBlink.length > 0
        ? formatTokensSummary(nonBlink, this.state)
        : tokens.length > 0
          ? formatTokensSummary(tokens, this.state)
          : '(no response)';

    this.state.lastEvent = respSummary;
    this.callbacks.onDialog({
      elapsedMs,
      command,
      tokens: nonBlink.length > 0 ? nonBlink : tokens,
      summary: `${command.name} -> ${respSummary}`,
      state: this.getState(),
    });
  }

  private armPauseTimer(isInitialStart: boolean): void {
    const baseMs = this.callbacks.pauseTimeoutMs ?? 0;
    if (baseMs <= 0) {
      return;
    }
    this.clearPauseTimer();
    const waitMs = isInitialStart ? Math.max(1200, baseMs) : baseMs;
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null;
      if (this.state.mode !== 'exposing') {
        return;
      }
      this.state.mode = 'paused';
      const remainingNum = this.state.time !== null ? Number(this.state.time) : 0;
      const remainingTimeSec = Number.isFinite(remainingNum) ? remainingNum : 0;
      const active = this.activeExposure;
      const plannedTimeSec = active?.plannedTimeSec ?? null;
      const endedAtMs = this.lastTickElapsedMs || active?.startedAtMs || 0;
      const actualElapsedSec =
        plannedTimeSec !== null
          ? Number(Math.max(0, plannedTimeSec - remainingTimeSec).toFixed(2))
          : active
            ? Number(((endedAtMs - active.startedAtMs) / 1000).toFixed(2))
            : null;

      this.callbacks.onExposure?.({
        status: 'paused',
        grade: active?.grade ?? this.state.grade,
        plannedTimeSec,
        remainingTimeSec,
        actualElapsedSec,
        burnSlot: active?.burnSlot ?? this.lastSelectedSlot,
        densityRange: this.state.densityRange,
        zoneLeds: this.state.zoneLeds.map((l) => ({ ...l })),
        startedAtMs: active?.startedAtMs ?? endedAtMs,
        endedAtMs,
        trigger: active?.trigger ?? 'controller',
      });

      const pausedAt = this.state.time ? `${this.state.time}s` : 'stopped';
      this.state.lastEvent = `Paused at ${pausedAt}`;
      this.callbacks.onDialog({
        elapsedMs: endedAtMs,
        command: null,
        tokens: [],
        summary: `CTRL Exposure Paused -> Paused at ${pausedAt}`,
        state: this.getState(),
      });
    }, waitMs);
    this.pauseTimer.unref();
  }

  private clearPauseTimer(): void {
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  public flush(): void {
    this.finalizePending();
    this.clearPauseTimer();
  }

  public dispose(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
    this.clearPauseTimer();
  }
}
