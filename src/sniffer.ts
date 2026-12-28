import fs from 'node:fs';
import path from 'node:path';
import {
  buildLiveState,
  NegDevCloudClient,
} from './bridge/cloudClient.js';
import {
  DEFAULT_WEB_PORT,
  detectHardwareSerial,
  loadBridgeConfig,
} from './bridge/config.js';
import { runSimulationScenario, type SimulationScenario } from './bridge/simulator.js';
import { MonoCanvas, type Rotation } from './display/canvas.js';
import {
  DisplayUpdater,
  formatAscii,
  renderSnifferScreen,
  type LastFrameSummary,
  type SnifferScreenState,
} from './display/snifferScreen.js';
import type { EpdDriverVariant } from './display/ssd1680.js';
import { BonnetButtons } from './hardware/buttons.js';
import {
  formatTokensSummary,
  formatZoneLed,
  HeilandDialogTracker,
  parseComfortBytes,
  parseControllerTokens,
} from './protocol/heiland.js';
import {
  COMMON_BAUD_RATES,
  COMMON_FRAMINGS,
  isValidFraming,
  SerialTap,
  type CapturedFrame,
  type Framing,
} from './serial/port.js';
import { LocalAdminServer } from './web/server.js';

export interface PortSpec {
  device: string;
  label: string;
}

export interface SniffOptions {
  ports: PortSpec[];
  baud: number;
  framing: Framing;
  gapMs: number;
  rotate: Rotation;
  driver: EpdDriverVariant;
  durationSec: number | null;
  useDisplay: boolean;
  useButtons: boolean;
  useWeb: boolean;
  webPort: number;
  simulateOnly: boolean;
  rawMode: boolean;
  preview: boolean;
  logDir: string;
}

function detectDefaultPorts(): PortSpec[] {
  const byIdDir = '/dev/serial/by-id';
  if (fs.existsSync(byIdDir)) {
    const entries = fs.readdirSync(byIdDir).sort();
    const ftdiEntry = entries.find((name) => /ftdi/i.test(name));
    const prolificEntry = entries.find((name) => /prolific/i.test(name));
    const byIdMatches: PortSpec[] = [];
    if (ftdiEntry) {
      byIdMatches.push({ device: path.join(byIdDir, ftdiEntry), label: 'COMF_TX' });
    }
    if (prolificEntry) {
      byIdMatches.push({ device: path.join(byIdDir, prolificEntry), label: 'CTRL_TX' });
    }
    if (byIdMatches.length > 0) {
      return byIdMatches;
    }
  }

  const fallback: PortSpec[] = [];
  if (fs.existsSync('/dev/ttyUSB0')) {
    fallback.push({ device: '/dev/ttyUSB0', label: 'COMF_TX' });
  }
  if (fs.existsSync('/dev/ttyUSB1')) {
    fallback.push({ device: '/dev/ttyUSB1', label: 'CTRL_TX' });
  }
  if (fallback.length > 0) {
    return fallback;
  }

  if (fs.existsSync('/dev/ttyAMA0')) {
    return [{ device: '/dev/ttyAMA0', label: 'CTRL_TX' }];
  }

  return [{ device: '/dev/ttyUSB0', label: 'COMF_TX' }];
}

function parsePortSpec(raw: string, index: number): PortSpec {
  const colonIdx = raw.indexOf(':');
  if (colonIdx > 0) {
    return {
      device: raw.slice(0, colonIdx),
      label: raw.slice(colonIdx + 1) || `CH${index + 1}`,
    };
  }
  return {
    device: raw,
    label: index === 0 ? 'COMF_TX' : index === 1 ? 'CTRL_TX' : `CH${index + 1}`,
  };
}

export function parseSniffArgs(argv: string[]): SniffOptions {
  const ports: PortSpec[] = [];
  let baud = 62500;
  let framing: Framing = '8N1';
  let gapMs = 25;
  let rotate: Rotation = 90;
  let driver: EpdDriverVariant = 'ssd1680b';
  let durationSec: number | null = null;
  let useDisplay = true;
  let useButtons = true;
  let useWeb = true;
  let webPort = DEFAULT_WEB_PORT;
  let simulateOnly = false;
  let rawMode = false;
  let preview = false;
  let logDir = path.resolve(process.cwd(), 'captures');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      ports.push(parsePortSpec(argv[++i], ports.length));
    } else if (arg === '--baud' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(`Invalid --baud "${val}".`);
      }
      baud = val;
    } else if (arg === '--framing' && argv[i + 1]) {
      const val = argv[++i].toUpperCase();
      if (!isValidFraming(val)) {
        throw new Error(
          `Invalid --framing "${val}". Expected ${COMMON_FRAMINGS.join(', ')}.`,
        );
      }
      framing = val;
    } else if (arg === '--gap' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 1) {
        throw new Error(`Invalid --gap "${val}".`);
      }
      gapMs = val;
    } else if (arg === '--rotate' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (val !== 0 && val !== 90 && val !== 180 && val !== 270) {
        throw new Error(`Invalid --rotate "${val}". Expected 0, 90, 180, or 270.`);
      }
      rotate = val;
    } else if (arg === '--driver' && argv[i + 1]) {
      const val = argv[++i];
      if (val !== 'ssd1680b' && val !== 'ssd1680') {
        throw new Error(`Invalid --driver "${val}". Expected ssd1680b or ssd1680.`);
      }
      driver = val;
    } else if (arg === '--duration' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(`Invalid --duration "${val}".`);
      }
      durationSec = val;
    } else if (arg === '--log-dir' && argv[i + 1]) {
      logDir = path.resolve(argv[++i]);
    } else if (arg === '--no-display') {
      useDisplay = false;
    } else if (arg === '--no-buttons') {
      useButtons = false;
    } else if (arg === '--no-web') {
      useWeb = false;
    } else if (arg === '--web-port' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid --web-port "${val}". Expected 1-65535.`);
      }
      webPort = val;
    } else if (arg === '--simulate-only') {
      simulateOnly = true;
    } else if (arg === '--raw') {
      rawMode = true;
    } else if (arg === '--preview') {
      preview = true;
    }
  }

  return {
    ports: ports.length > 0 ? ports : detectDefaultPorts(),
    baud,
    framing,
    gapMs,
    rotate,
    driver,
    durationSec,
    useDisplay,
    useButtons,
    useWeb,
    webPort,
    simulateOnly,
    rawMode,
    preview,
    logDir,
  };
}

function formatClockOffset(elapsedMs: number): string {
  const totalMs = Math.max(0, Math.trunc(elapsedMs));
  const mins = Math.floor(totalMs / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function formatStampForFilename(date: Date): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${y}${mo}${d}-${h}${mi}${s}`;
}

function formatDirectionTag(label: string, colorize: boolean): string {
  if (label === 'COMF_TX') {
    const tag = 'COMFORT --> CTRL';
    return colorize ? `\x1b[36m${tag}\x1b[0m` : tag;
  }
  if (label === 'CTRL_TX') {
    const tag = 'COMFORT <-- CTRL';
    return colorize ? `\x1b[33m${tag}\x1b[0m` : tag;
  }
  return label.padEnd(16);
}

function resolveDeviceBasename(device: string): string {
  try {
    return path.basename(fs.realpathSync(device));
  } catch {
    return path.basename(device);
  }
}

export async function runSniffer(options: SniffOptions): Promise<void> {
  if (options.preview) {
    const canvas = new MonoCanvas(options.rotate);
    renderSnifferScreen(canvas, {
      baud: options.baud,
      framing: options.framing,
      ports: [
        { device: '/dev/ttyUSB0', label: 'COMF_TX', bytes: 12, frames: 12 },
        { device: '/dev/ttyUSB1', label: 'CTRL_TX', bytes: 144, frames: 24 },
      ],
      frameCount: 36,
      totalBytes: 156,
      markCount: 1,
      recording: true,
      lastFrame: null,
      heiland: {
        grade: '3.9',
        time: '28.5',
        burnSlot: '0',
        densityRange: '1.29',
        zoneLeds: [],
        mode: 'normal',
        lastCommand: 'Burn-in knob CCW (-)',
        lastEvent: 'Base (B0) | Grade: 3.9 | Time: 28.5s',
      },
    });
    console.log(canvas.toAsciiPreview());
    return;
  }

  fs.mkdirSync(options.logDir, { recursive: true });
  const startTimeMs = Date.now();
  const logFile = path.join(options.logDir, `capture-${formatStampForFilename(new Date(startTimeMs))}.jsonl`);
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });

  const writeLog = (record: Record<string, unknown>): void => {
    logStream.write(`${JSON.stringify(record)}\n`);
  };

  let currentBaud = options.baud;
  let currentFraming: Framing = options.framing;
  let rawMode = options.rawMode;
  let frameCount = 0;
  let totalBytes = 0;
  let markCount = 0;
  let lastFrame: LastFrameSummary | null = null;
  let shuttingDown = false;
  let countdownLineActive = false;
  let lastNonTtyTickMs = 0;
  const colorizeStdout = Boolean(process.stdout.isTTY);

  const clearProgressLine = (): void => {
    if (countdownLineActive) {
      process.stdout.write('\n');
      countdownLineActive = false;
    }
  };

  const printLine = (line: string): void => {
    clearProgressLine();
    console.log(line);
  };

  const portStats = new Map<string, { bytes: number; frames: number; errorCount: number }>();
  for (const spec of options.ports) {
    portStats.set(`${spec.device}|${spec.label}`, { bytes: 0, frames: 0, errorCount: 0 });
  }
  let totalErrors = 0;
  let exposureStartedAtIso: string | null = null;
  let activePlannedTimeSec: number | null = null;
  let cancelSimulation: (() => void) | null = null;
  const stopSimulation = (): void => {
    if (cancelSimulation) {
      const cancel = cancelSimulation;
      cancelSimulation = null;
      cancel();
    }
  };

  const { path: configPath, config: loadedConfig } = loadBridgeConfig();
  const serialNumber = detectHardwareSerial();
  const effectiveWebPort = options.webPort || loadedConfig.webPort || DEFAULT_WEB_PORT;
  const effectiveConfig = { ...loadedConfig, webPort: effectiveWebPort };

  let buttons: BonnetButtons | null = null;
  const display = options.useDisplay
    ? new DisplayUpdater({ driver: options.driver, rotate: options.rotate })
    : null;
  let webServer: LocalAdminServer | null = null;
  let trackerRef: HeilandDialogTracker | null = null;

  const cloudClient = new NegDevCloudClient({
    configPath,
    config: effectiveConfig,
    serialNumber,
    getLiveState: () => {
      const st = trackerRef?.getState() ?? {
        grade: null,
        time: null,
        burnSlot: null,
        densityRange: null,
        zoneLeds: [],
        mode: 'normal' as const,
        lastCommand: null,
        lastEvent: null,
      };
      return buildLiveState(st, exposureStartedAtIso, activePlannedTimeSec);
    },
    onStatusChange: (status) => {
      webServer?.publishCloudStatus(status);
    },
  });

  const hasComfortPort = options.ports.some((p) => p.label === 'COMF_TX');

  const tracker = new HeilandDialogTracker({
    pauseTimeoutMs: hasComfortPort && !options.simulateOnly ? undefined : 450,
    onDialog: (event) => {
      writeLog({
        type: 'dialog',
        timestampIso: new Date().toISOString(),
        elapsedMs: event.elapsedMs,
        command: event.command?.name ?? null,
        summary: event.summary,
        state: event.state,
      });
      if (!rawMode) {
        if (colorizeStdout) {
          if (event.summary.startsWith('EXPOSURE COMPLETE')) {
            printLine(`${formatClockOffset(event.elapsedMs)}  \x1b[1;32m${event.summary}\x1b[0m`);
          } else {
            const arrowIdx = event.summary.indexOf(' -> ');
            if (arrowIdx >= 0) {
              const left = event.summary.slice(0, arrowIdx);
              const right = event.summary.slice(arrowIdx + 4);
              printLine(
                `${formatClockOffset(event.elapsedMs)}  \x1b[36m${left}\x1b[0m -> \x1b[33m${right}\x1b[0m`,
              );
            } else {
              printLine(`${formatClockOffset(event.elapsedMs)}  ${event.summary}`);
            }
          }
        } else {
          printLine(`${formatClockOffset(event.elapsedMs)}  ${event.summary}`);
        }
      }

      if (event.summary.includes('EXPOSURE START') || event.summary.startsWith('CTRL Exposure Start')) {
        exposureStartedAtIso = new Date().toISOString();
        const plannedNum = event.state.time !== null ? Number(event.state.time) : NaN;
        activePlannedTimeSec = Number.isFinite(plannedNum) ? plannedNum : null;
        cloudClient.sendExposureStart(
          {
            grade: event.state.grade,
            plannedTimeSec: activePlannedTimeSec,
            burnSlot: event.state.burnSlot,
            trigger: event.command ? 'comfort' : 'controller',
            startedAtIso: exposureStartedAtIso,
          },
          buildLiveState(event.state, exposureStartedAtIso, activePlannedTimeSec),
        );
      } else if (event.summary.startsWith('Probe Density ->') && event.state.densityRange) {
        cloudClient.sendDensityScan(
          event.state.densityRange,
          buildLiveState(event.state, exposureStartedAtIso, activePlannedTimeSec),
        );
      } else if (
        !event.summary.startsWith('EXPOSURE COMPLETE') &&
        !event.summary.includes('EXPOSURE PAUSED') &&
        !event.summary.startsWith('CTRL Exposure Paused')
      ) {
        cloudClient.queueStateUpdate(
          buildLiveState(event.state, exposureStartedAtIso, activePlannedTimeSec),
        );
      }

      webServer?.publishDialog(event.elapsedMs, event.summary, event.state);
      display?.requestUpdate(snapshotState(true), false);
    },
    onExposure: (record) => {
      exposureStartedAtIso = null;
      activePlannedTimeSec = null;
      writeLog({
        type: 'exposure',
        timestampIso: new Date().toISOString(),
        ...record,
      });
      cloudClient.sendExposureRecord(record, buildLiveState(tracker.getState(), null, null));
      webServer?.publishExposure(record);
      display?.requestUpdate(snapshotState(true), true);
    },
    onCountdownTick: (time, elapsedMs, state) => {
      if (!rawMode) {
        if (colorizeStdout) {
          process.stdout.write(
            `\r${formatClockOffset(elapsedMs)}  \x1b[32mExposing: ${time}s\x1b[0m   `,
          );
          countdownLineActive = true;
        } else if (elapsedMs - lastNonTtyTickMs >= 1000) {
          lastNonTtyTickMs = elapsedMs;
          printLine(`${formatClockOffset(elapsedMs)}  Exposing: ${time}s`);
        }
      }
      webServer?.publishState(state);
      display?.requestUpdate(snapshotState(true), false);
    },
    onZoneTick: (leds, elapsedMs, state) => {
      const ledStr = leds.map(formatZoneLed).join(', ');
      writeLog({
        type: 'zone',
        timestampIso: new Date().toISOString(),
        elapsedMs,
        leds,
      });
      if (!rawMode) {
        if (colorizeStdout) {
          process.stdout.write(
            `\r${formatClockOffset(elapsedMs)}  \x1b[35mZone bar: ${ledStr}\x1b[0m      `,
          );
          countdownLineActive = true;
        } else {
          printLine(`${formatClockOffset(elapsedMs)}  Zone bar: ${ledStr}`);
        }
      }
      cloudClient.queueZoneUpdate(
        leds,
        buildLiveState(state, exposureStartedAtIso, activePlannedTimeSec),
      );
      webServer?.publishState(state);
      display?.requestUpdate(snapshotState(true), false);
    },
  });
  trackerRef = tracker;

  const snapshotState = (recording: boolean): SnifferScreenState => ({
    baud: currentBaud,
    framing: currentFraming,
    ports: options.ports.map((spec) => {
      const stats = portStats.get(`${spec.device}|${spec.label}`) ?? { bytes: 0, frames: 0 };
      return {
        device: spec.device,
        label: spec.label,
        bytes: stats.bytes,
        frames: stats.frames,
      };
    }),
    frameCount,
    totalBytes,
    markCount,
    recording,
    lastFrame,
    heiland: tracker.getState(),
  });

  const taps = options.ports.map(
    (spec) =>
      new SerialTap({
        device: spec.device,
        label: spec.label,
        baud: options.baud,
        framing: options.framing,
        gapMs: options.gapMs,
        startTimeMs,
      }),
  );

  const cycleBaud = (): void => {
    const idx = COMMON_BAUD_RATES.indexOf(currentBaud as (typeof COMMON_BAUD_RATES)[number]);
    const nextBaud = COMMON_BAUD_RATES[(idx + 1) % COMMON_BAUD_RATES.length];
    currentBaud = nextBaud;
    for (const tap of taps) {
      tap.setBaud(nextBaud);
    }
    const actualSummary = taps.map((t) => `${t.label}=${t.actualBaud}`).join(', ');
    const elapsedMs = Date.now() - startTimeMs;
    printLine(
      `${formatClockOffset(elapsedMs)} [BAUD] Switched to ${nextBaud} ${currentFraming} (${actualSummary})`,
    );
    writeLog({
      type: 'baud_change',
      timestampIso: new Date().toISOString(),
      elapsedMs,
      baud: nextBaud,
      framing: currentFraming,
      actualBauds: Object.fromEntries(taps.map((t) => [t.label, t.actualBaud])),
    });
    display?.requestUpdate(snapshotState(true), true);
  };

  const cycleFraming = (): void => {
    const idx = COMMON_FRAMINGS.indexOf(currentFraming);
    const nextFraming = COMMON_FRAMINGS[(idx + 1) % COMMON_FRAMINGS.length];
    currentFraming = nextFraming;
    for (const tap of taps) {
      tap.setFraming(nextFraming);
    }
    const elapsedMs = Date.now() - startTimeMs;
    printLine(`${formatClockOffset(elapsedMs)} [FRAMING] Switched to ${currentBaud} ${nextFraming}`);
    writeLog({
      type: 'framing_change',
      timestampIso: new Date().toISOString(),
      elapsedMs,
      baud: currentBaud,
      framing: nextFraming,
    });
    display?.requestUpdate(snapshotState(true), true);
  };

  const toggleViewMode = (): void => {
    rawMode = !rawMode;
    const elapsedMs = Date.now() - startTimeMs;
    printLine(
      `${formatClockOffset(elapsedMs)} [VIEW] Switched to ${rawMode ? 'RAW + PARSED' : 'PARSED DIALOG'}`,
    );
  };

  const addMark = (): void => {
    markCount += 1;
    const elapsedMs = Date.now() - startTimeMs;
    printLine(`${formatClockOffset(elapsedMs)} --- MARK #${markCount} ---`);
    writeLog({
      type: 'mark',
      timestampIso: new Date().toISOString(),
      elapsedMs,
      markNumber: markCount,
    });
    display?.requestUpdate(snapshotState(true), true);
  };

  if (options.useButtons) {
    buttons = new BonnetButtons({
      onPress: (btn) => {
        if (btn === 'button5') {
          cycleBaud();
        } else {
          addMark();
        }
      },
    });
  }

  const handleFrame = (frame: CapturedFrame): void => {
    frameCount += 1;
    totalBytes += frame.bytes.length;
    totalErrors += frame.errorCount;
    const stats = portStats.get(`${frame.device}|${frame.label}`);
    if (stats) {
      stats.frames += 1;
      stats.bytes += frame.bytes.length;
      stats.errorCount += frame.errorCount;
    }

    const hexBytes: string[] = [];
    const hexMarked: string[] = [];
    const errorIndices: number[] = [];
    for (let i = 0; i < frame.bytes.length; i++) {
      const hex = frame.bytes[i].toString(16).toUpperCase().padStart(2, '0');
      hexBytes.push(hex);
      if (frame.errorFlags[i]) {
        hexMarked.push(`${hex}!`);
        errorIndices.push(i);
      } else {
        hexMarked.push(hex);
      }
    }
    const ascii = formatAscii(frame.bytes, 40);
    lastFrame = {
      label: frame.label,
      elapsedMs: frame.elapsedMs,
      hexBytes: hexMarked,
      ascii: formatAscii(frame.bytes, 32),
      length: frame.bytes.length,
    };

    const parsedSummary =
      frame.label === 'COMF_TX'
        ? parseComfortBytes(frame.bytes)
            .map((c) => c.name)
            .join(', ')
        : formatTokensSummary(parseControllerTokens(frame.bytes));

    writeLog({
      type: 'frame',
      timestampIso: frame.timestampIso,
      elapsedMs: frame.elapsedMs,
      label: frame.label,
      direction: formatDirectionTag(frame.label, false).trim(),
      device: frame.device,
      baud: frame.baud,
      framing: frame.framing,
      length: frame.bytes.length,
      hex: hexBytes.join(' '),
      errorCount: frame.errorCount,
      errorIndices,
      ascii: formatAscii(frame.bytes, frame.bytes.length),
      parsed: parsedSummary,
    });

    webServer?.publishFrame({
      elapsedMs: frame.elapsedMs,
      label: frame.label,
      hex: hexMarked.join(' '),
      ascii: formatAscii(frame.bytes, 48),
      errorCount: frame.errorCount,
    });

    if (rawMode) {
      const dirTag = formatDirectionTag(frame.label, colorizeStdout);
      const lenStr = String(frame.bytes.length).padStart(2, ' ');
      const errTag = frame.errorCount > 0 ? ` [ERR:${frame.errorCount}]` : '';
      printLine(
        `${formatClockOffset(frame.elapsedMs)}  ${dirTag}  (${lenStr}B) ${hexMarked.join(' ')}  |${ascii}|${errTag}  (${parsedSummary})`,
      );
    }

    if (frame.label === 'COMF_TX') {
      tracker.onComfortFrame(frame.bytes, frame.elapsedMs);
    } else {
      tracker.onControllerFrame(frame.bytes, frame.elapsedMs);
    }
  };

  const triggerSimulation = (scenario: SimulationScenario): void => {
    stopSimulation();
    cancelSimulation = runSimulationScenario(
      scenario,
      (bytes) => {
        const now = Date.now();
        handleFrame({
          timestampIso: new Date(now).toISOString(),
          elapsedMs: now - startTimeMs,
          label: 'SIM_CTRL',
          device: 'simulator',
          baud: currentBaud,
          framing: currentFraming,
          bytes,
          errorFlags: Array.from({ length: bytes.length }, () => false),
          errorCount: 0,
        });
      },
      () => {
        cancelSimulation = null;
      },
    );
  };

  if (options.useWeb) {
    webServer = new LocalAdminServer({
      port: effectiveWebPort,
      configPath,
      logFile,
      cloudClient,
      getHeilandState: () => tracker.getState(),
      getDiagnostics: () => ({
        baud: currentBaud,
        framing: currentFraming,
        simulateOnly: options.simulateOnly,
        frameCount,
        errorCount: totalErrors,
        ports: options.simulateOnly
          ? []
          : taps.map((t) => {
              const st = portStats.get(`${t.device}|${t.label}`) ?? {
                bytes: 0,
                frames: 0,
                errorCount: 0,
              };
              return {
                label: t.label,
                device: resolveDeviceBasename(t.device),
                actualBaud: t.actualBaud,
                frames: st.frames,
                bytes: st.bytes,
                errorCount: st.errorCount,
              };
            }),
      }),
      onSimulate: triggerSimulation,
    });
  }

  try {
    if (display) {
      display.init();
    }
    if (buttons) {
      buttons.open();
    }
    if (!options.simulateOnly) {
      for (const tap of taps) {
        await tap.start(handleFrame);
      }
    }
    if (webServer) {
      const boundPort = await webServer.start();
      console.log(`Local admin UI listening on http://0.0.0.0:${boundPort} (serial: ${serialNumber})`);
    }
    cloudClient.start();
  } catch (err) {
    stopSimulation();
    cloudClient.stop();
    await webServer?.close();
    tracker.dispose();
    buttons?.close();
    for (const tap of taps) {
      await tap.stop();
    }
    await display?.flushAndClose();
    await new Promise<void>((resolve) => {
      logStream.end(() => resolve());
    });
    throw err;
  }

  writeLog({
    type: 'meta',
    timestampIso: new Date(startTimeMs).toISOString(),
    baud: options.baud,
    framing: options.framing,
    gapMs: options.gapMs,
    rawMode,
    ports: taps.map((t) => ({
      label: t.label,
      device: t.device,
      resolvedDevice: resolveDeviceBasename(t.device),
      actualBaud: t.actualBaud,
    })),
  });

  const portBanner = taps
    .map((t) => `${t.label}=${resolveDeviceBasename(t.device)}@${t.actualBaud}`)
    .join(' | ');
  console.log(
    `RS-232 sniffer started (${options.framing}, ${rawMode ? 'RAW' : 'PARSED'}): ${portBanner}`,
  );
  console.log(`Logging JSONL to: ${logFile}`);
  console.log(
    'Controls: [v] = parsed/raw | Button #5 or [b] = baud | [f] = framing | Button #6 or [m] = mark | [q] = quit',
  );

  display?.requestUpdate(snapshotState(true), true);

  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    clearProgressLine();
    console.log(`\nStopping sniffer (${reason})...`);

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }

    stopSimulation();
    cloudClient.stop();
    await webServer?.close();
    buttons?.close();
    for (const tap of taps) {
      await tap.stop();
    }
    tracker.flush();
    tracker.dispose();
    await display?.flushAndClose(snapshotState(false));

    await new Promise<void>((resolve) => {
      logStream.end(() => resolve());
    });

    const perPortSummary = options.ports
      .map((spec) => {
        const stats = portStats.get(`${spec.device}|${spec.label}`) ?? { bytes: 0, frames: 0 };
        return `${spec.label}: ${stats.frames}F/${stats.bytes}B`;
      })
      .join(', ');
    console.log(
      `Captured ${frameCount} frame(s), ${totalBytes} byte(s), ${markCount} mark(s) [${perPortSummary}]. Log saved: ${logFile}`,
    );
    resolveDone();
  };

  const onSigint = () => void shutdown('SIGINT');
  const onSigterm = () => void shutdown('SIGTERM');
  const onSighup = () => void shutdown('SIGHUP');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  process.once('SIGHUP', onSighup);

  let durationTimer: NodeJS.Timeout | null = null;
  if (options.durationSec !== null) {
    durationTimer = setTimeout(() => {
      void shutdown(`${options.durationSec}s duration elapsed`);
    }, options.durationSec * 1000);
    durationTimer.unref();
  }

  let onStdinData: ((chunk: Buffer) => void) | null = null;
  if (process.stdin.isTTY && options.durationSec === null) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    onStdinData = (chunk: Buffer) => {
      const key = chunk.toString('utf8');
      if (key === '\u0003' || key.toLowerCase() === 'q') {
        void shutdown('keyboard quit');
      } else if (key.toLowerCase() === 'v') {
        toggleViewMode();
      } else if (key.toLowerCase() === 'b') {
        cycleBaud();
      } else if (key.toLowerCase() === 'f') {
        cycleFraming();
      } else if (key.toLowerCase() === 'm') {
        addMark();
      }
    };
    process.stdin.on('data', onStdinData);
  }

  await donePromise;

  if (durationTimer) {
    clearTimeout(durationTimer);
  }
  if (onStdinData) {
    process.stdin.off('data', onStdinData);
  }
  process.off('SIGINT', onSigint);
  process.off('SIGTERM', onSigterm);
  process.off('SIGHUP', onSighup);
}
