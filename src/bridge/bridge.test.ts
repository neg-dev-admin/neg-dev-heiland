import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { NegDevCloudClient, buildLiveState } from './cloudClient.js';
import { loadBridgeConfig, maskToken, saveBridgeConfig } from './config.js';
import { LocalAdminServer } from '../web/server.js';

test('maskToken hides secret body while keeping prefix and suffix', () => {
  assert.equal(maskToken(null), null);
  assert.equal(maskToken(''), null);
  assert.equal(maskToken('negdev_dev_abcdefghijklmnopqrstuvwx'), 'negdev_dev_...uvwx');
  assert.equal(maskToken('shortkey'), 'sh...ey');
});

test('saveBridgeConfig and loadBridgeConfig persist atomically', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heiland-cfg-'));
  const cfgPath = path.join(dir, 'config.json');
  try {
    saveBridgeConfig(cfgPath, {
      serverUrl: 'https://neg.dev',
      deviceToken: 'negdev_dev_test1234567890abcd',
      deviceId: 'dev-1',
      darkroomToolId: 42,
      toolLabel: 'Beseler 45MX',
      displayName: 'Darkroom Main',
      webPort: 3030,
      enableCloudSync: true,
      captureRawLog: false,
    });
    const loaded = loadBridgeConfig(cfgPath);
    assert.equal(loaded.config.darkroomToolId, 42);
    assert.equal(loaded.config.toolLabel, 'Beseler 45MX');
    assert.equal(loaded.config.deviceToken, 'negdev_dev_test1234567890abcd');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('NegDevCloudClient completes claim-code pairing and queues durable events offline', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heiland-cloud-'));
  const cfgPath = path.join(dir, 'config.json');
  let pollCount = 0;
  let eventsShouldFail = true;
  const calls: Array<{ url: string; auth?: string }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.Authorization });

    if (url.endsWith('/api/bridge/v1/pair/start')) {
      return new Response(
        JSON.stringify({
          claimCode: 'K7M-9P2',
          expiresAtIso: new Date(Date.now() + 600_000).toISOString(),
          pollSecret: 'secret-poll-token-123456',
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/api/bridge/v1/pair/poll')) {
      pollCount += 1;
      return new Response(
        JSON.stringify({
          status: 'claimed',
          deviceId: 'uuid-123',
          deviceToken: 'negdev_dev_live_token_987654',
          darkroomToolId: 7,
          toolLabel: 'DeVere 504 · Heiland LED',
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/api/bridge/v1/heartbeat')) {
      return new Response(
        JSON.stringify({
          ok: true,
          deviceId: 'uuid-123',
          darkroomToolId: 7,
          toolLabel: 'DeVere 504 · Heiland LED',
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/api/bridge/v1/events')) {
      if (eventsShouldFail) {
        return new Response(JSON.stringify({ error: 'temp down' }), { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true, eventId: 99 }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const liveState = () =>
    buildLiveState(
      {
        grade: '3.5',
        time: '12.0',
        burnSlot: '0',
        densityRange: '1.15',
        zoneLeds: [],
        mode: 'normal',
        lastCommand: null,
        lastEvent: null,
      },
      null,
      null,
    );

  const client = new NegDevCloudClient({
    configPath: cfgPath,
    config: {
      serverUrl: 'https://neg.dev',
      deviceToken: null,
      deviceId: null,
      darkroomToolId: null,
      toolLabel: null,
      displayName: null,
      webPort: 3030,
      enableCloudSync: true,
      captureRawLog: false,
    },
    serialNumber: 'HLND-TEST0001',
    getLiveState: liveState,
    fetchImpl: mockFetch,
  });

  try {
    const pair = await client.startPairing();
    assert.equal(pair.claimCode, 'K7M-9P2');
    await (client as unknown as { pollPairingOnce: () => Promise<void> }).pollPairingOnce();
    assert.equal(pollCount, 1);
    assert.equal(client.getStatus().configured, true);
    assert.equal(client.getStatus().darkroomToolId, 7);
    assert.ok(
      (client as unknown as { heartbeatTimer: NodeJS.Timeout | null }).heartbeatTimer !== null,
      'Expected recurring heartbeat timer to start immediately after pairing',
    );

    // Queue durable event while server returns 503
    client.sendExposureRecord(
      {
        status: 'completed',
        grade: '3.5',
        plannedTimeSec: 12,
        remainingTimeSec: 0,
        actualElapsedSec: 12,
        burnSlot: '0',
        densityRange: '1.15',
        zoneLeds: [],
        startedAtMs: 100,
        endedAtMs: 12100,
        trigger: 'controller',
      },
      liveState(),
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(client.getStatus().queuedEventCount, 1);

    // Recover & heartbeat should drain queue
    eventsShouldFail = false;
    await client.sendHeartbeatNow();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(client.getStatus().connected, true);
    assert.equal(client.getStatus().queuedEventCount, 0);
  } finally {
    client.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalAdminServer serves UI, masks token in status, updates config, and triggers simulation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heiland-web-'));
  const cfgPath = path.join(dir, 'config.json');
  const simulated: string[] = [];

  const cloud = new NegDevCloudClient({
    configPath: cfgPath,
    config: {
      serverUrl: 'https://neg.dev',
      deviceToken: 'negdev_dev_secret_abcdefghij',
      deviceId: null,
      darkroomToolId: null,
      toolLabel: null,
      displayName: null,
      webPort: 0,
      enableCloudSync: false,
      captureRawLog: false,
    },
    serialNumber: 'HLND-WEB00001',
    getLiveState: () =>
      buildLiveState(
        {
          grade: '2.5',
          time: '8.00',
          burnSlot: null,
          densityRange: null,
          zoneLeds: [],
          mode: 'normal',
          lastCommand: null,
          lastEvent: null,
        },
        null,
        null,
      ),
  });

  const server = new LocalAdminServer({
    port: 0,
    host: '127.0.0.1',
    configPath: cfgPath,
    logFile: path.join(dir, 'capture.jsonl'),
    cloudClient: cloud,
    getHeilandState: () => ({
      grade: '2.5',
      time: '8.00',
      burnSlot: null,
      densityRange: null,
      zoneLeds: [],
      mode: 'normal',
      lastCommand: null,
      lastEvent: null,
    }),
    getDiagnostics: () => ({
      baud: 62500,
      framing: '8N1',
      simulateOnly: true,
      frameCount: 0,
      errorCount: 0,
      ports: [],
    }),
    onSimulate: (s) => simulated.push(s),
  });

  try {
    const port = await server.start();
    const base = `http://127.0.0.1:${port}`;

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /neg\.dev Heiland Bridge/);

    const statusRes = await fetch(`${base}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { cloud: { maskedToken: string; deviceToken?: string } };
    assert.equal(statusJson.cloud.maskedToken, 'negdev_dev_...ghij');
    assert.equal(statusJson.cloud.deviceToken, undefined);

    const cfgRes = await fetch(`${base}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverUrl: 'https://staging.neg.dev', enableCloudSync: false }),
    });
    assert.equal(cfgRes.status, 200);
    assert.equal(cloud.getConfig().serverUrl, 'https://staging.neg.dev');

    const simRes = await fetch(`${base}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'base_and_burn' }),
    });
    assert.equal(simRes.status, 200);
    assert.deepEqual(simulated, ['base_and_burn']);
  } finally {
    cloud.stop();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
