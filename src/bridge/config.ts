import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIRMWARE_VERSION = '0.2.0';
export const DEFAULT_SERVER_URL = 'https://neg.dev';
export const DEFAULT_WEB_PORT = 3030;
export const BOOT_SEED_CONFIG_PATH = '/boot/firmware/negdev-bridge.json';
export const SERVICE_CONFIG_PATH = '/var/lib/neg-dev-heiland/config.json';

export interface BridgeConfig {
  serverUrl: string;
  deviceToken: string | null;
  deviceId: string | null;
  darkroomToolId: number | null;
  toolLabel: string | null;
  displayName: string | null;
  webPort: number;
  enableCloudSync: boolean;
  captureRawLog: boolean;
}

export interface LocalNetworkInfo {
  hostname: string;
  mdnsHost: string;
  localIp: string | null;
  localUrl: string;
}

export const DEFAULT_BRIDGE_CONFIG: BridgeConfig = {
  serverUrl: DEFAULT_SERVER_URL,
  deviceToken: null,
  deviceId: null,
  darkroomToolId: null,
  toolLabel: null,
  displayName: null,
  webPort: DEFAULT_WEB_PORT,
  enableCloudSync: true,
  captureRawLog: false,
};

export function detectHardwareSerial(): string {
  try {
    if (fs.existsSync('/proc/cpuinfo')) {
      const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8');
      const match = cpuinfo.match(/Serial\s*:\s*([0-9a-fA-F]+)/i);
      if (match && match[1]) {
        const suffix = match[1].toUpperCase().slice(-8).padStart(8, '0');
        return `HLND-${suffix}`;
      }
    }
  } catch {
    // Fall through to deterministic host-based serial
  }
  const hash = crypto
    .createHash('sha256')
    .update(`neg-dev-heiland:${os.hostname()}`)
    .digest('hex')
    .toUpperCase()
    .slice(0, 8);
  return `HLND-${hash}`;
}

function isWritableDir(dir: string): boolean {
  try {
    if (!fs.existsSync(dir)) {
      return false;
    }
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isWritableFile(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) {
      return isWritableDir(path.dirname(filePath));
    }
    fs.accessSync(filePath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveConfigPath(): string {
  const envPath = process.env.NEGDEV_BRIDGE_CONFIG?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  if (isWritableDir(path.dirname(SERVICE_CONFIG_PATH))) {
    return SERVICE_CONFIG_PATH;
  }
  if (isWritableFile(BOOT_SEED_CONFIG_PATH)) {
    return BOOT_SEED_CONFIG_PATH;
  }
  return path.join(os.homedir(), '.config', 'neg-dev-heiland', 'config.json');
}

function normalizeServerUrl(raw: unknown): string {
  if (typeof raw !== 'string') {
    return DEFAULT_SERVER_URL;
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return DEFAULT_SERVER_URL;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_SERVER_URL;
    }
    return trimmed;
  } catch {
    return DEFAULT_SERVER_URL;
  }
}

function parsePartialConfig(raw: unknown): Partial<BridgeConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: Partial<BridgeConfig> = {};
  if (typeof obj.serverUrl === 'string') {
    out.serverUrl = normalizeServerUrl(obj.serverUrl);
  }
  if (obj.deviceToken === null || typeof obj.deviceToken === 'string') {
    const val = typeof obj.deviceToken === 'string' ? obj.deviceToken.trim() : '';
    out.deviceToken = val.length > 0 ? val : null;
  }
  if (obj.deviceId === null || typeof obj.deviceId === 'string') {
    out.deviceId = typeof obj.deviceId === 'string' && obj.deviceId.trim() ? obj.deviceId.trim() : null;
  }
  if (obj.darkroomToolId === null) {
    out.darkroomToolId = null;
  } else if (typeof obj.darkroomToolId === 'number' && Number.isInteger(obj.darkroomToolId) && obj.darkroomToolId > 0) {
    out.darkroomToolId = obj.darkroomToolId;
  }
  if (obj.toolLabel === null || typeof obj.toolLabel === 'string') {
    out.toolLabel = typeof obj.toolLabel === 'string' && obj.toolLabel.trim() ? obj.toolLabel.trim() : null;
  }
  if (obj.displayName === null || typeof obj.displayName === 'string') {
    out.displayName =
      typeof obj.displayName === 'string' && obj.displayName.trim() ? obj.displayName.trim() : null;
  }
  if (typeof obj.webPort === 'number' && Number.isInteger(obj.webPort) && obj.webPort >= 1 && obj.webPort <= 65535) {
    out.webPort = obj.webPort;
  }
  if (typeof obj.enableCloudSync === 'boolean') {
    out.enableCloudSync = obj.enableCloudSync;
  }
  if (typeof obj.captureRawLog === 'boolean') {
    out.captureRawLog = obj.captureRawLog;
  }
  return out;
}

function readJsonFile(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const text = fs.readFileSync(filePath, 'utf8').trim();
    if (!text) {
      return null;
    }
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function loadBridgeConfig(explicitPath?: string): { path: string; config: BridgeConfig } {
  const targetPath = explicitPath ? path.resolve(explicitPath) : resolveConfigPath();
  let merged: BridgeConfig = { ...DEFAULT_BRIDGE_CONFIG };

  // Load OverlayFS boot-partition seed first when using the default service config path
  if (!explicitPath && !process.env.NEGDEV_BRIDGE_CONFIG && targetPath !== BOOT_SEED_CONFIG_PATH) {
    const seed = readJsonFile(BOOT_SEED_CONFIG_PATH);
    if (seed) {
      merged = { ...merged, ...parsePartialConfig(seed) };
    }
  }

  const stored = readJsonFile(targetPath);
  if (stored) {
    merged = { ...merged, ...parsePartialConfig(stored) };
  }

  return { path: targetPath, config: merged };
}

export function saveBridgeConfig(configPath: string, nextConfig: BridgeConfig): void {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${configPath}.tmp.${process.pid}`;
  const serialized = `${JSON.stringify(nextConfig, null, 2)}\n`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, serialized, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, configPath);
}

export function maskToken(token: string | null | undefined): string | null {
  if (!token) {
    return null;
  }
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length <= 12) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  const prefix = trimmed.startsWith('negdev_dev_') ? 'negdev_dev_' : trimmed.slice(0, 6);
  return `${prefix}...${trimmed.slice(-4)}`;
}

export function getLocalNetworkInfo(webPort: number): LocalNetworkInfo {
  const hostname = os.hostname().split('.')[0] || 'heiland';
  const mdnsHost = `${hostname}.local`;
  let localIp: string | null = null;
  const interfaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs || name === 'lo' || name === 'lo0') continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        localIp = addr.address;
        break;
      }
    }
    if (localIp) break;
  }
  const urlHost = mdnsHost || localIp || 'localhost';
  return {
    hostname,
    mdnsHost,
    localIp,
    localUrl: `http://${urlHost}:${webPort}`,
  };
}
