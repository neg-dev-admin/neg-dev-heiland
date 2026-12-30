import type { ExposureRecord, HeilandState, ZoneLedEntry } from '../protocol/heiland.js';
import {
  FIRMWARE_VERSION,
  getLocalNetworkInfo,
  maskToken,
  saveBridgeConfig,
  type BridgeConfig,
} from './config.js';

export type BridgeEventType =
  | 'state_update'
  | 'exposure_start'
  | 'exposure_complete'
  | 'exposure_paused'
  | 'density_scan'
  | 'zone_update';

export interface BridgeLiveState {
  mode: HeilandState['mode'];
  grade: string | null;
  time: string | null;
  burnSlot: string | null;
  densityRange: string | null;
  zoneLeds: ZoneLedEntry[];
  exposureStartedAtIso: string | null;
  plannedTimeSec: number | null;
  updatedAtIso: string;
}

export interface PairingState {
  active: boolean;
  claimCode: string | null;
  expiresAtIso: string | null;
  error: string | null;
}

export interface CloudClientStatus {
  serverUrl: string;
  serialNumber: string;
  enableCloudSync: boolean;
  configured: boolean;
  maskedToken: string | null;
  deviceId: string | null;
  darkroomToolId: number | null;
  toolLabel: string | null;
  connected: boolean;
  lastHeartbeatAtIso: string | null;
  lastHeartbeatRttMs: number | null;
  lastError: string | null;
  queuedEventCount: number;
  pairing: PairingState;
}

interface QueuedDurableEvent {
  eventType: BridgeEventType;
  payload: Record<string, unknown>;
  liveState: BridgeLiveState;
  deviceTimestampMs: number;
}

const HEARTBEAT_INTERVAL_MS = 20_000;
const STATE_DEBOUNCE_MS = 150;
const ZONE_THROTTLE_MS = 250;
const PAIR_POLL_INTERVAL_MS = 3_000;
const MAX_QUEUE_SIZE = 50;

export function buildLiveState(
  heiland: HeilandState,
  exposureStartedAtIso: string | null,
  plannedTimeSec: number | null,
): BridgeLiveState {
  return {
    mode: heiland.mode,
    grade: heiland.grade,
    time: heiland.time,
    burnSlot: heiland.burnSlot,
    densityRange: heiland.densityRange,
    zoneLeds: heiland.zoneLeds.map((l) => ({ index: l.index, blink: l.blink })),
    exposureStartedAtIso: heiland.mode === 'exposing' ? exposureStartedAtIso : null,
    plannedTimeSec: heiland.mode === 'exposing' ? plannedTimeSec : null,
    updatedAtIso: new Date().toISOString(),
  };
}

export interface CloudClientOptions {
  configPath: string;
  config: BridgeConfig;
  serialNumber: string;
  getLiveState: () => BridgeLiveState;
  onStatusChange?: (status: CloudClientStatus) => void;
  fetchImpl?: typeof fetch;
}

export class NegDevCloudClient {
  private readonly configPath: string;
  private config: BridgeConfig;
  private readonly serialNumber: string;
  private readonly getLiveState: () => BridgeLiveState;
  private readonly onStatusChange?: (status: CloudClientStatus) => void;
  private readonly fetchFn: typeof fetch;

  private heartbeatTimer: NodeJS.Timeout | null = null;
  private stateDebounceTimer: NodeJS.Timeout | null = null;
  private pendingStateSnapshot: BridgeLiveState | null = null;
  private lastZoneSentMs = 0;
  private pendingZoneLeds: ZoneLedEntry[] | null = null;
  private zoneThrottleTimer: NodeJS.Timeout | null = null;
  private pairPollTimer: NodeJS.Timeout | null = null;
  private pairPollSecret: string | null = null;

  private connected = false;
  private lastHeartbeatAtIso: string | null = null;
  private lastHeartbeatRttMs: number | null = null;
  private lastError: string | null = null;
  private queue: QueuedDurableEvent[] = [];
  private flushingQueue = false;
  private stopped = false;

  private pairing: PairingState = {
    active: false,
    claimCode: null,
    expiresAtIso: null,
    error: null,
  };

  constructor(options: CloudClientOptions) {
    this.configPath = options.configPath;
    this.config = { ...options.config };
    this.serialNumber = options.serialNumber;
    this.getLiveState = options.getLiveState;
    this.onStatusChange = options.onStatusChange;
    this.fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public start(): void {
    this.stopped = false;
    this.restartHeartbeatLoop();
    if (this.canSync()) {
      void this.sendHeartbeatNow();
    }
  }

  public stop(): void {
    this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.stateDebounceTimer) {
      clearTimeout(this.stateDebounceTimer);
      this.stateDebounceTimer = null;
    }
    if (this.zoneThrottleTimer) {
      clearTimeout(this.zoneThrottleTimer);
      this.zoneThrottleTimer = null;
    }
    this.cancelPairing();
  }

  public getConfig(): BridgeConfig {
    return { ...this.config };
  }

  public getStatus(): CloudClientStatus {
    return {
      serverUrl: this.config.serverUrl,
      serialNumber: this.serialNumber,
      enableCloudSync: this.config.enableCloudSync,
      configured: Boolean(this.config.deviceToken),
      maskedToken: maskToken(this.config.deviceToken),
      deviceId: this.config.deviceId,
      darkroomToolId: this.config.darkroomToolId,
      toolLabel: this.config.toolLabel,
      connected: this.connected,
      lastHeartbeatAtIso: this.lastHeartbeatAtIso,
      lastHeartbeatRttMs: this.lastHeartbeatRttMs,
      lastError: this.lastError,
      queuedEventCount: this.queue.length,
      pairing: { ...this.pairing },
    };
  }

  public updateConfig(patch: Partial<BridgeConfig>): BridgeConfig {
    const prevToken = this.config.deviceToken;
    const prevServer = this.config.serverUrl;
    this.config = {
      ...this.config,
      ...patch,
      serverUrl: (patch.serverUrl ?? this.config.serverUrl).replace(/\/+$/, ''),
    };
    saveBridgeConfig(this.configPath, this.config);

    if (prevToken !== this.config.deviceToken || prevServer !== this.config.serverUrl) {
      this.connected = false;
      this.lastError = null;
    }
    this.restartHeartbeatLoop();
    this.emitStatus();
    if (this.canSync()) {
      void this.sendHeartbeatNow();
    }
    return this.getConfig();
  }

  public async unlinkDevice(): Promise<void> {
    this.cancelPairing();
    this.config = {
      ...this.config,
      deviceToken: null,
      deviceId: null,
      darkroomToolId: null,
      toolLabel: null,
    };
    this.connected = false;
    this.lastError = null;
    this.queue = [];
    saveBridgeConfig(this.configPath, this.config);
    this.emitStatus();
  }

  public async startPairing(): Promise<PairingState> {
    this.cancelPairing();
    const net = getLocalNetworkInfo(this.config.webPort);
    const url = `${this.config.serverUrl}/api/bridge/v1/pair/start`;

    try {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serialNumber: this.serialNumber,
          deviceType: 'heiland_splitgrade_com1',
          hostname: net.hostname,
          firmwareVersion: FIRMWARE_VERSION,
          localUrl: net.localUrl,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
        this.pairing = { active: false, claimCode: null, expiresAtIso: null, error: msg };
        this.emitStatus();
        throw new Error(msg);
      }

      const claimCode = typeof data.claimCode === 'string' ? data.claimCode : null;
      const expiresAtIso = typeof data.expiresAtIso === 'string' ? data.expiresAtIso : null;
      const pollSecret = typeof data.pollSecret === 'string' ? data.pollSecret : null;
      if (!claimCode || !expiresAtIso || !pollSecret) {
        throw new Error('Server returned incomplete pairing response');
      }

      this.pairPollSecret = pollSecret;
      this.pairing = { active: true, claimCode, expiresAtIso, error: null };
      this.emitStatus();

      this.pairPollTimer = setInterval(() => {
        void this.pollPairingOnce();
      }, PAIR_POLL_INTERVAL_MS);
      this.pairPollTimer.unref();

      return { ...this.pairing };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pairing = { active: false, claimCode: null, expiresAtIso: null, error: msg };
      this.emitStatus();
      throw err;
    }
  }

  public cancelPairing(): void {
    if (this.pairPollTimer) {
      clearInterval(this.pairPollTimer);
      this.pairPollTimer = null;
    }
    this.pairPollSecret = null;
    if (this.pairing.active) {
      this.pairing = { active: false, claimCode: null, expiresAtIso: null, error: null };
      this.emitStatus();
    }
  }

  private async pollPairingOnce(): Promise<void> {
    if (!this.pairing.active || !this.pairPollSecret || this.stopped) {
      return;
    }
    if (this.pairing.expiresAtIso && Date.parse(this.pairing.expiresAtIso) <= Date.now()) {
      this.cancelPairing();
      this.pairing = {
        active: false,
        claimCode: null,
        expiresAtIso: null,
        error: 'Pairing code expired. Generate a new pairing code to pair.',
      };
      this.emitStatus();
      return;
    }

    try {
      const res = await this.fetchFn(`${this.config.serverUrl}/api/bridge/v1/pair/poll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serialNumber: this.serialNumber,
          pollSecret: this.pairPollSecret,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status === 410 || res.status === 404 || res.status === 401) {
        this.cancelPairing();
        this.pairing = {
          active: false,
          claimCode: null,
          expiresAtIso: null,
          error: typeof data.error === 'string' ? data.error : `Pairing ended (HTTP ${res.status})`,
        };
        this.emitStatus();
        return;
      }
      if (!res.ok) {
        return;
      }
      if (data.status === 'claimed' && typeof data.deviceToken === 'string') {
        this.cancelPairing();
        this.config = {
          ...this.config,
          deviceToken: data.deviceToken,
          deviceId: typeof data.deviceId === 'string' ? data.deviceId : null,
          darkroomToolId: typeof data.darkroomToolId === 'number' ? data.darkroomToolId : null,
          toolLabel: typeof data.toolLabel === 'string' ? data.toolLabel : null,
          enableCloudSync: true,
        };
        saveBridgeConfig(this.configPath, this.config);
        this.restartHeartbeatLoop();
        this.emitStatus();
        void this.sendHeartbeatNow();
      }
    } catch {
      // Transient poll failure; retry on next tick
    }
  }

  public async sendHeartbeatNow(): Promise<CloudClientStatus> {
    if (!this.config.deviceToken || !this.config.enableCloudSync) {
      this.connected = false;
      this.emitStatus();
      return this.getStatus();
    }

    const net = getLocalNetworkInfo(this.config.webPort);
    const startMs = Date.now();
    try {
      const res = await this.fetchFn(`${this.config.serverUrl}/api/bridge/v1/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.deviceToken}`,
        },
        body: JSON.stringify({
          firmwareVersion: FIRMWARE_VERSION,
          localHostname: net.mdnsHost,
          localIp: net.localIp,
          localUrl: net.localUrl,
          liveState: this.getLiveState(),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const rtt = Date.now() - startMs;
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        this.connected = false;
        this.lastError =
          typeof data.error === 'string' ? `${data.error} (HTTP ${res.status})` : `HTTP ${res.status}`;
        this.emitStatus();
        return this.getStatus();
      }

      this.connected = true;
      this.lastHeartbeatAtIso = new Date().toISOString();
      this.lastHeartbeatRttMs = rtt;
      this.lastError = null;

      let configChanged = false;
      const nextToolId = typeof data.darkroomToolId === 'number' ? data.darkroomToolId : null;
      const nextToolLabel = typeof data.toolLabel === 'string' ? data.toolLabel : null;
      const nextDeviceId = typeof data.deviceId === 'string' ? data.deviceId : this.config.deviceId;
      if (
        nextToolId !== this.config.darkroomToolId ||
        nextToolLabel !== this.config.toolLabel ||
        nextDeviceId !== this.config.deviceId
      ) {
        this.config = {
          ...this.config,
          deviceId: nextDeviceId,
          darkroomToolId: nextToolId,
          toolLabel: nextToolLabel,
        };
        configChanged = true;
      }
      if (configChanged) {
        saveBridgeConfig(this.configPath, this.config);
      }

      this.emitStatus();
      void this.flushQueue();
      return this.getStatus();
    } catch (err) {
      this.connected = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      return this.getStatus();
    }
  }

  public queueStateUpdate(liveState: BridgeLiveState): void {
    if (!this.canSync()) return;
    this.pendingStateSnapshot = liveState;
    if (this.stateDebounceTimer) {
      clearTimeout(this.stateDebounceTimer);
    }
    this.stateDebounceTimer = setTimeout(() => {
      this.stateDebounceTimer = null;
      const snapshot = this.pendingStateSnapshot;
      this.pendingStateSnapshot = null;
      if (snapshot) {
        void this.postEvent('state_update', {}, snapshot, false);
      }
    }, STATE_DEBOUNCE_MS);
    this.stateDebounceTimer.unref();
  }

  public queueZoneUpdate(leds: ZoneLedEntry[], liveState: BridgeLiveState): void {
    if (!this.canSync()) return;
    const now = Date.now();
    const elapsed = now - this.lastZoneSentMs;
    if (elapsed >= ZONE_THROTTLE_MS) {
      this.lastZoneSentMs = now;
      this.pendingZoneLeds = null;
      void this.postEvent('zone_update', { leds }, liveState, false);
      return;
    }

    this.pendingZoneLeds = leds;
    if (!this.zoneThrottleTimer) {
      this.zoneThrottleTimer = setTimeout(() => {
        this.zoneThrottleTimer = null;
        const latest = this.pendingZoneLeds;
        this.pendingZoneLeds = null;
        if (latest) {
          this.lastZoneSentMs = Date.now();
          void this.postEvent('zone_update', { leds: latest }, this.getLiveState(), false);
        }
      }, Math.max(25, ZONE_THROTTLE_MS - elapsed));
      this.zoneThrottleTimer.unref();
    }
  }

  public sendExposureStart(
    payload: {
      grade: string | null;
      plannedTimeSec: number | null;
      burnSlot: string | null;
      trigger: 'comfort' | 'controller';
      startedAtIso: string;
    },
    liveState: BridgeLiveState,
  ): void {
    if (!this.canSync()) return;
    void this.postEvent('exposure_start', payload, liveState, false);
  }

  public sendExposureRecord(record: ExposureRecord, liveState: BridgeLiveState): void {
    if (!this.canSync()) return;
    const eventType: BridgeEventType =
      record.status === 'completed' ? 'exposure_complete' : 'exposure_paused';
    void this.postEvent(
      eventType,
      record as unknown as Record<string, unknown>,
      liveState,
      true,
    );
  }

  public sendDensityScan(densityRange: string, liveState: BridgeLiveState): void {
    if (!this.canSync()) return;
    const stops = Number((Number(densityRange) / 0.301).toFixed(1));
    void this.postEvent(
      'density_scan',
      { densityRange, stops: Number.isFinite(stops) ? stops : null },
      liveState,
      true,
    );
  }

  private async postEvent(
    eventType: BridgeEventType,
    payload: Record<string, unknown>,
    liveState: BridgeLiveState,
    durable: boolean,
    deviceTimestampMs: number = Date.now(),
  ): Promise<boolean> {
    if (!this.config.deviceToken || !this.config.enableCloudSync) {
      return false;
    }

    try {
      const res = await this.fetchFn(`${this.config.serverUrl}/api/bridge/v1/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.deviceToken}`,
        },
        body: JSON.stringify({
          eventType,
          payload,
          liveState,
          deviceTimestampMs,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        if (durable) {
          this.enqueueDurable({ eventType, payload, liveState, deviceTimestampMs });
        }
        return false;
      }
      if (!this.connected) {
        this.connected = true;
        this.lastError = null;
        this.emitStatus();
      }
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      if (durable) {
        this.enqueueDurable({ eventType, payload, liveState, deviceTimestampMs });
      }
      this.emitStatus();
      return false;
    }
  }

  private enqueueDurable(item: QueuedDurableEvent): void {
    this.queue.push(item);
    if (this.queue.length > MAX_QUEUE_SIZE) {
      this.queue.shift();
    }
    this.emitStatus();
  }

  private async flushQueue(): Promise<void> {
    if (this.flushingQueue || this.queue.length === 0 || !this.canSync()) {
      return;
    }
    this.flushingQueue = true;
    try {
      while (this.queue.length > 0 && this.canSync()) {
        const next = this.queue[0];
        const ok = await this.postEvent(
          next.eventType,
          next.payload,
          next.liveState,
          false,
          next.deviceTimestampMs,
        );
        if (!ok) {
          break;
        }
        this.queue.shift();
      }
      this.emitStatus();
    } finally {
      this.flushingQueue = false;
    }
  }

  private canSync(): boolean {
    return !this.stopped && this.config.enableCloudSync && Boolean(this.config.deviceToken);
  }

  private restartHeartbeatLoop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (!this.stopped && this.canSync()) {
      this.heartbeatTimer = setInterval(() => {
        void this.sendHeartbeatNow();
      }, HEARTBEAT_INTERVAL_MS);
      this.heartbeatTimer.unref();
    }
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }
}
