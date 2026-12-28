import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import {
  FIRMWARE_VERSION,
  getLocalNetworkInfo,
  type BridgeConfig,
} from '../bridge/config.js';
import type { CloudClientStatus, NegDevCloudClient } from '../bridge/cloudClient.js';
import { isValidSimulationScenario, type SimulationScenario } from '../bridge/simulator.js';
import type { ExposureRecord, HeilandState } from '../protocol/heiland.js';
import { renderAdminHtml } from './ui.js';

export interface DiagnosticPortInfo {
  label: string;
  device: string;
  actualBaud: number;
  frames: number;
  bytes: number;
  errorCount: number;
}

export interface RecentDialogItem {
  elapsedMs: number;
  summary: string;
}

export interface RecentFrameItem {
  elapsedMs: number;
  label: string;
  hex: string;
  ascii: string;
  errorCount: number;
}

export interface DiagnosticsSnapshot {
  hostname: string;
  mdnsHost: string;
  localIp: string | null;
  localUrl: string;
  firmwareVersion: string;
  configPath: string;
  baud: number;
  framing: string;
  simulateOnly: boolean;
  frameCount: number;
  errorCount: number;
  ports: DiagnosticPortInfo[];
  cpuTempC: number | null;
  memFreeMb: number;
  memTotalMb: number;
  uptimeSec: number;
  wifiRssiDbm: number | null;
  overlayFs: string;
}

export interface LocalAdminServerOptions {
  port: number;
  host?: string;
  configPath: string;
  logFile: string;
  cloudClient: NegDevCloudClient;
  getHeilandState: () => HeilandState;
  getDiagnostics: () => Omit<
    DiagnosticsSnapshot,
    | 'hostname'
    | 'mdnsHost'
    | 'localIp'
    | 'localUrl'
    | 'firmwareVersion'
    | 'configPath'
    | 'cpuTempC'
    | 'memFreeMb'
    | 'memTotalMb'
    | 'uptimeSec'
    | 'wifiRssiDbm'
    | 'overlayFs'
  >;
  onSimulate: (scenario: SimulationScenario) => void;
}

const MAX_BODY_BYTES = 32 * 1024;
const MAX_RING_DIALOGS = 100;
const MAX_RING_FRAMES = 100;
const MAX_RING_EXPOSURES = 50;

function readCpuTempC(): number | null {
  try {
    const raw = fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8').trim();
    const num = Number(raw);
    return Number.isFinite(num) ? Number((num / 1000).toFixed(1)) : null;
  } catch {
    return null;
  }
}

function readWifiRssiDbm(): number | null {
  try {
    const raw = fs.readFileSync('/proc/net/wireless', 'utf8');
    const lines = raw.trim().split('\n').slice(2);
    if (lines.length === 0) return null;
    const cols = lines[0].trim().split(/\s+/);
    const level = Number(cols[3]?.replace('.', ''));
    return Number.isFinite(level) ? level : null;
  } catch {
    return null;
  }
}

function readOverlayStatus(): string {
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8');
    if (/\s\/\s+overlay\s+/.test(mounts)) {
      return 'enabled (read-only)';
    }
    return 'disabled (writable)';
  } catch {
    return 'unknown';
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('Expected JSON object'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export class LocalAdminServer {
  private readonly options: LocalAdminServerOptions;
  private readonly html = renderAdminHtml();
  private server: http.Server | null = null;
  private sseClients = new Set<http.ServerResponse>();
  private keepaliveTimer: NodeJS.Timeout | null = null;
  private actualPort: number;

  private recentDialogs: RecentDialogItem[] = [];
  private recentFrames: RecentFrameItem[] = [];
  private recentExposures: ExposureRecord[] = [];

  constructor(options: LocalAdminServerOptions) {
    this.options = options;
    this.actualPort = options.port;
  }

  public getPort(): number {
    return this.actualPort;
  }

  public async start(): Promise<number> {
    if (this.server) {
      return this.actualPort;
    }

    const host = this.options.host ?? '0.0.0.0';
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.options.port, host, () => {
        const addr = this.server!.address();
        if (addr && typeof addr === 'object') {
          this.actualPort = addr.port;
        }
        resolve();
      });
    });

    this.keepaliveTimer = setInterval(() => {
      for (const client of this.sseClients) {
        try {
          client.write(': keepalive\n\n');
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 20_000);
    this.keepaliveTimer.unref();

    return this.actualPort;
  }

  public async close(): Promise<void> {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {}
    }
    this.sseClients.clear();
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close(() => resolve());
      });
      this.server = null;
    }
  }

  public publishDialog(elapsedMs: number, summary: string, state: HeilandState): void {
    this.recentDialogs.push({ elapsedMs, summary });
    if (this.recentDialogs.length > MAX_RING_DIALOGS) {
      this.recentDialogs.shift();
    }
    this.broadcast({ type: 'dialog', elapsedMs, summary, state });
  }

  public publishState(state: HeilandState): void {
    this.broadcast({ type: 'state', state });
  }

  public publishFrame(item: RecentFrameItem): void {
    this.recentFrames.push(item);
    if (this.recentFrames.length > MAX_RING_FRAMES) {
      this.recentFrames.shift();
    }
    this.broadcast({ type: 'raw_frame', ...item });
  }

  public publishExposure(record: ExposureRecord): void {
    this.recentExposures.unshift(record);
    if (this.recentExposures.length > MAX_RING_EXPOSURES) {
      this.recentExposures.pop();
    }
    this.broadcast({ type: 'exposure', record });
  }

  public publishCloudStatus(cloud: CloudClientStatus): void {
    this.broadcast({ type: 'cloud_status', cloud });
  }

  private broadcast(payload: Record<string, unknown>): void {
    if (this.sseClients.size === 0) return;
    const chunk = `data: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(chunk);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private buildDiagnostics(): DiagnosticsSnapshot {
    const base = this.options.getDiagnostics();
    const net = getLocalNetworkInfo(this.actualPort);
    return {
      ...base,
      hostname: net.hostname,
      mdnsHost: net.mdnsHost,
      localIp: net.localIp,
      localUrl: net.localUrl,
      firmwareVersion: FIRMWARE_VERSION,
      configPath: this.options.configPath,
      cpuTempC: readCpuTempC(),
      memFreeMb: Math.round(os.freemem() / (1024 * 1024)),
      memTotalMb: Math.round(os.totalmem() / (1024 * 1024)),
      uptimeSec: os.uptime(),
      wifiRssiDbm: readWifiRssiDbm(),
      overlayFs: readOverlayStatus(),
    };
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';

    try {
      if (method === 'GET' && url.pathname === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(this.html);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/status') {
        sendJson(res, 200, {
          liveState: this.options.getHeilandState(),
          cloud: this.options.cloudClient.getStatus(),
          diagnostics: this.buildDiagnostics(),
          recentDialogs: this.recentDialogs,
          recentFrames: this.recentFrames,
          recentExposures: this.recentExposures,
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
        this.sseClients.add(res);
        req.on('close', () => {
          this.sseClients.delete(res);
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/config') {
        const body = await readJsonBody(req);
        const patch: Partial<BridgeConfig> = {};
        if (typeof body.serverUrl === 'string') {
          const trimmed = body.serverUrl.trim().replace(/\/+$/, '');
          try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              sendJson(res, 400, { error: 'serverUrl must use http:// or https://' });
              return;
            }
            patch.serverUrl = trimmed;
          } catch {
            sendJson(res, 400, { error: 'Invalid serverUrl' });
            return;
          }
        }
        if (typeof body.deviceToken === 'string' && body.deviceToken.trim()) {
          patch.deviceToken = body.deviceToken.trim();
        }
        if (typeof body.enableCloudSync === 'boolean') {
          patch.enableCloudSync = body.enableCloudSync;
        }
        if (typeof body.captureRawLog === 'boolean') {
          patch.captureRawLog = body.captureRawLog;
        }
        this.options.cloudClient.updateConfig(patch);
        sendJson(res, 200, { ok: true, cloud: this.options.cloudClient.getStatus() });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/pair/start') {
        await this.options.cloudClient.startPairing();
        sendJson(res, 200, { ok: true, cloud: this.options.cloudClient.getStatus() });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/pair/cancel') {
        this.options.cloudClient.cancelPairing();
        sendJson(res, 200, { ok: true, cloud: this.options.cloudClient.getStatus() });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/pair/unlink') {
        await this.options.cloudClient.unlinkDevice();
        sendJson(res, 200, { ok: true, cloud: this.options.cloudClient.getStatus() });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/heartbeat') {
        const cloud = await this.options.cloudClient.sendHeartbeatNow();
        sendJson(res, 200, { ok: true, cloud });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/simulate') {
        const body = await readJsonBody(req);
        if (!isValidSimulationScenario(body.scenario)) {
          sendJson(res, 400, {
            error: 'Invalid scenario. Expected base_and_burn, density_and_zone, or pause.',
          });
          return;
        }
        this.options.onSimulate(body.scenario);
        sendJson(res, 200, { ok: true, scenario: body.scenario });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/capture/download') {
        if (!this.options.logFile || !fs.existsSync(this.options.logFile)) {
          sendJson(res, 404, { error: 'No capture file available' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Content-Disposition': `attachment; filename="heiland-capture.jsonl"`,
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(this.options.logFile).pipe(res);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: msg });
    }
  }
}
