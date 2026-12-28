import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HeilandDialogTracker,
  parseComfortBytes,
  parseControllerTokens,
  type DialogEvent,
  type ExposureRecord,
} from './heiland.js';

test('parseComfortBytes decodes all Pass 1-3 Comfort commands', () => {
  const cmds = parseComfortBytes(Buffer.from('GgFfTtSBb', 'ascii'));
  assert.equal(cmds.length, 9);
  assert.deepEqual(
    cmds.map((c) => [c.ascii, c.known]),
    [
      ['G', true],
      ['g', true],
      ['F', true],
      ['f', true],
      ['T', true],
      ['t', true],
      ['S', true],
      ['B', true],
      ['b', true],
    ],
  );

  const unknown = parseComfortBytes(Buffer.from([0x01]));
  assert.equal(unknown[0].known, false);
  assert.match(unknown[0].name, /0x01/);
});

test('parseControllerTokens decodes Grade, Time, Blank, Config, Burn-in, and Blink frames', () => {
  assert.deepEqual(parseControllerTokens(Buffer.from('G 4.1', 'ascii')), [
    { type: 'grade', value: '4.1' },
  ]);
  assert.deepEqual(parseControllerTokens(Buffer.from('T26.2', 'ascii')), [
    { type: 'time', value: '26.2' },
  ]);
  assert.deepEqual(
    parseControllerTokens(
      Buffer.from([0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff]),
    ),
    [
      { type: 'time', value: null },
      { type: 'grade', value: null },
      { type: 'burn', slot: null },
      { type: 'led', clearAll: true, on: [], off: [], rawBytes: [0xff] },
    ],
  );
  assert.deepEqual(parseControllerTokens(Buffer.from('B1T3.95G 2.5', 'ascii')), [
    { type: 'burn', slot: '1' },
    { type: 'time', value: '3.95' },
    { type: 'grade', value: '2.5' },
  ]);
  assert.deepEqual(parseControllerTokens(Buffer.from('B2T18.2G00.0', 'ascii')), [
    { type: 'burn', slot: '2' },
    { type: 'time', value: '18.2' },
    { type: 'grade', value: '00.0' },
  ]);
  assert.deepEqual(parseControllerTokens(Buffer.from('GT', 'ascii')), [
    { type: 'blink', target: 'G' },
    { type: 'blink', target: 'T' },
  ]);

  const focusCfg = Buffer.from([
    0x2c, 0x45, 0x2a, 0x45, 0x2b, 0x45, 0x1f, 0xc8, 0x21, 0xc8,
    0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
  ]);
  const tokens = parseControllerTokens(focusCfg);
  assert.equal(tokens[0].type, 'config');
  assert.equal(tokens[0].pairs.length, 5);
  assert.deepEqual(tokens.slice(1), [
    { type: 'time', value: null },
    { type: 'grade', value: null },
    { type: 'burn', slot: null },
    { type: 'led', clearAll: true, on: [], off: [], rawBytes: [0xff] },
  ]);
});

test('HeilandDialogTracker pairs Pass 1 Grade & Focus/Measure interactions', () => {
  const events: DialogEvent[] = [];
  const tracker = new HeilandDialogTracker({
    onDialog: (ev) => events.push(ev),
  });

  tracker.onComfortFrame(Buffer.from('G'), 3905);
  tracker.onControllerFrame(Buffer.from('G 4.1'), 3928);
  tracker.onControllerFrame(Buffer.from('T26.2'), 3998);
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'Grade knob CW (+) -> Grade: 4.1 | Time: 26.2s');
  assert.equal(events[0].state.grade, '4.1');
  assert.equal(events[0].state.time, '26.2');

  tracker.onComfortFrame(Buffer.from('g'), 8638);
  tracker.onControllerFrame(Buffer.from('G 4.0'), 8650);
  tracker.onControllerFrame(Buffer.from('T25.6'), 8727);
  assert.equal(events.length, 2);
  assert.equal(events[1].summary, 'Grade knob CCW (-) -> Grade: 4.0 | Time: 25.6s');

  tracker.onComfortFrame(Buffer.from('F'), 11356);
  tracker.onControllerFrame(
    Buffer.from([0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff]),
    11348,
  );
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x45, 0x2a, 0x45, 0x2b, 0x45, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
    ]),
    11539,
  );
  assert.equal(events.length, 3);
  assert.match(events[2].summary, /^Grade button press \(Focus\) -> Focus\/Blank/);
});

test('HeilandDialogTracker pairs Pass 2 Time & Exposure Start/Pause', () => {
  const events: DialogEvent[] = [];
  const ticks: string[] = [];
  const exposures: ExposureRecord[] = [];
  const tracker = new HeilandDialogTracker({
    onDialog: (ev) => events.push(ev),
    onCountdownTick: (time) => ticks.push(time),
    onExposure: (rec) => exposures.push(rec),
  });

  tracker.onComfortFrame(Buffer.from('T'), 9399);
  tracker.onControllerFrame(Buffer.from('T30.8'), 9472);
  assert.equal(events[0].summary, 'Time knob CW (+) -> Time: 30.8s');

  tracker.onComfortFrame(Buffer.from('S'), 14084);
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
      0x47, 0x20, 0x33, 0x2e, 0x39, 0x54, 0x32, 0x38, 0x2e, 0x35,
    ]),
    14948,
  );
  assert.equal(events.length, 2);
  assert.equal(events[1].state.mode, 'exposing');
  assert.equal(
    events[1].summary,
    'Time button press (Start/Pause) -> EXPOSURE START: Normal | Grade: 3.9 | 30.80s',
  );

  tracker.onControllerFrame(Buffer.from('T28.4'), 15109);
  tracker.onControllerFrame(Buffer.from('T28.3'), 15189);
  assert.deepEqual(ticks, ['28.4', '28.3']);
  assert.equal(events.length, 2);

  tracker.onComfortFrame(Buffer.from('S'), 21936);
  tracker.flush();
  assert.equal(events.length, 3);
  assert.equal(events[2].summary, 'Time button press (Start/Pause) -> EXPOSURE PAUSED at 28.3s');
  assert.equal(exposures.length, 1);
  assert.equal(exposures[0].status, 'paused');
  assert.equal(exposures[0].remainingTimeSec, 28.3);
  assert.equal(exposures[0].trigger, 'comfort');
});

test('HeilandDialogTracker pairs Pass 3 Burn-in slots and Normal mode return', () => {
  const events: DialogEvent[] = [];
  const tracker = new HeilandDialogTracker({
    onDialog: (ev) => events.push(ev),
  });

  tracker.onComfortFrame(Buffer.from('B'), 95144);
  tracker.onControllerFrame(Buffer.from('T'), 95229);
  tracker.onControllerFrame(Buffer.from('GT'), 95268);
  tracker.onControllerFrame(Buffer.from('B1T3.95G 2.5'), 95477);
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'Burn-in knob CW (+) -> Burn #1 | Grade: 2.5 | Time: 3.95s');

  tracker.onComfortFrame(Buffer.from('b'), 102532);
  tracker.onControllerFrame(Buffer.from('B0T28.5G 3.9'), 102862);
  assert.equal(events.length, 2);
  assert.equal(events[1].summary, 'Burn-in knob CCW (-) -> Base (B0) | Grade: 3.9 | Time: 28.5s');

  tracker.onComfortFrame(Buffer.from('b'), 103206);
  tracker.onControllerFrame(
    Buffer.from([0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff]),
    103323,
  );
  tracker.onControllerFrame(Buffer.from('G 3.9'), 103419);
  tracker.onControllerFrame(Buffer.from('T28.5'), 103496);
  assert.equal(events.length, 3);
  assert.equal(
    events[2].summary,
    'Burn-in knob CCW (-) -> Normal mode | Grade: 3.9 | Time: 28.5s | LED=CLEAR',
  );
});

test('HeilandDialogTracker handles Test Strip lifecycle, controller start, coalesced ticks, and T0.00 completion', () => {
  const events: DialogEvent[] = [];
  const ticks: string[] = [];
  const exposures: ExposureRecord[] = [];
  const tracker = new HeilandDialogTracker({
    onDialog: (ev) => events.push(ev),
    onCountdownTick: (time) => ticks.push(time),
    onExposure: (rec) => exposures.push(rec),
  });

  // Controller selects Burn #2 @ 4.00s
  tracker.onControllerFrame(Buffer.from('T4.00G 3.9B2'), 256356);
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'CTRL update -> Burn #2 | Grade: 3.9 | Time: 4.00s');

  // Controller-triggered exposure start (no Comfort 'S')
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
      0x47, 0x20, 0x33, 0x2e, 0x39,
    ]),
    266650,
  );
  assert.equal(events.length, 2);
  assert.equal(events[1].summary, 'CTRL Exposure Start -> Burn #2 | Grade: 3.9 | 4.00s');
  assert.equal(events[1].state.mode, 'exposing');

  // Ticks including coalesced T5.29T5.28
  tracker.onControllerFrame(Buffer.from('T3.92'), 266771);
  tracker.onControllerFrame(Buffer.from('T5.29T5.28'), 268000);
  assert.deepEqual(ticks, ['3.92', '5.28']);
  assert.equal(events.length, 2);

  // Completion at T0.00
  tracker.onControllerFrame(Buffer.from('T0.00'), 270718);
  assert.equal(events.length, 3);
  assert.equal(events[2].summary, 'EXPOSURE COMPLETE -> Burn #2 | Grade: 3.9 | 4.00s');
  assert.equal(events[2].state.mode, 'normal');
  assert.equal(exposures.length, 1);
  assert.deepEqual(exposures[0], {
    status: 'completed',
    grade: '3.9',
    plannedTimeSec: 4,
    remainingTimeSec: 0,
    actualElapsedSec: 4,
    burnSlot: '2',
    densityRange: null,
    zoneLeds: [],
    startedAtMs: 266650,
    endedAtMs: 270718,
    trigger: 'controller',
  });

  // Next Comfort-triggered step: T5.04G 3.9B3 -> S -> T5.01 -> T0.00
  tracker.onControllerFrame(Buffer.from('T5.04G 3.9B3'), 271938);
  tracker.onComfortFrame(Buffer.from('S'), 273308);
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
      0x47, 0x20, 0x33, 0x2e, 0x39, 0x54, 0x35, 0x2e, 0x30, 0x31,
    ]),
    273814,
  );
  tracker.onControllerFrame(Buffer.from('T0.00'), 278924);
  assert.equal(exposures.length, 2);
  assert.equal(exposures[1].status, 'completed');
  assert.equal(exposures[1].burnSlot, '3');
  assert.equal(exposures[1].plannedTimeSec, 5.04);
  assert.equal(exposures[1].trigger, 'comfort');
});

test('parseControllerTokens decodes Zone System LED bar frames and Probe Density Range scans', () => {
  assert.deepEqual(parseControllerTokens(Buffer.from([0x4c, 0x81, 0x92, 0x90])), [
    {
      type: 'led',
      clearAll: false,
      on: [
        { index: 1, blink: false },
        { index: 18, blink: false },
        { index: 16, blink: false },
      ],
      off: [],
      rawBytes: [0x81, 0x92, 0x90],
    },
  ]);

  assert.deepEqual(parseControllerTokens(Buffer.from([0x4c, 0xb0, 0x81, 0x92, 0x8f])), [
    {
      type: 'led',
      clearAll: false,
      on: [
        { index: 1, blink: false },
        { index: 18, blink: false },
        { index: 15, blink: false },
      ],
      off: [{ index: 16, blink: false }],
      rawBytes: [0xb0, 0x81, 0x92, 0x8f],
    },
  ]);

  assert.deepEqual(parseControllerTokens(Buffer.from([0x4c, 0xb3, 0x81, 0x92, 0xd3])), [
    {
      type: 'led',
      clearAll: false,
      on: [
        { index: 1, blink: false },
        { index: 18, blink: false },
        { index: 19, blink: true },
      ],
      off: [{ index: 19, blink: false }],
      rawBytes: [0xb3, 0x81, 0x92, 0xd3],
    },
  ]);

  assert.deepEqual(parseControllerTokens(Buffer.from([0x4c, 0xf3, 0x81, 0x92, 0x93])), [
    {
      type: 'led',
      clearAll: false,
      on: [
        { index: 1, blink: false },
        { index: 18, blink: false },
        { index: 19, blink: false },
      ],
      off: [{ index: 19, blink: true }],
      rawBytes: [0xf3, 0x81, 0x92, 0x93],
    },
  ]);

  assert.deepEqual(
    parseControllerTokens(Buffer.from([0x4c, 0x86, 0xd3, 0x93, 0x4c, 0xff])),
    [
      {
        type: 'led',
        clearAll: false,
        on: [
          { index: 6, blink: false },
          { index: 19, blink: true },
          { index: 19, blink: false },
        ],
        off: [],
        rawBytes: [0x86, 0xd3, 0x93],
      },
      {
        type: 'led',
        clearAll: true,
        on: [],
        off: [],
        rawBytes: [0xff],
      },
    ],
  );

  const densityScan = Buffer.from('G0.01 G0.02 G0.03 G0.11 G0.44 G0.90 G1.29 ', 'ascii');
  assert.deepEqual(parseControllerTokens(densityScan), [
    { type: 'density', value: '0.01' },
    { type: 'density', value: '0.02' },
    { type: 'density', value: '0.03' },
    { type: 'density', value: '0.11' },
    { type: 'density', value: '0.44' },
    { type: 'density', value: '0.90' },
    { type: 'density', value: '1.29' },
  ]);
});

test('HeilandDialogTracker handles Zone bar without false EXPOSURE START and tracks densityRange', () => {
  const events: DialogEvent[] = [];
  const zoneTicks: Array<Array<{ index: number; blink: boolean }>> = [];
  const exposures: ExposureRecord[] = [];
  const tracker = new HeilandDialogTracker({
    onDialog: (ev) => events.push(ev),
    onZoneTick: (leds) => zoneTicks.push(leds),
    onExposure: (rec) => exposures.push(rec),
  });

  // Comfort 'f' enters Measure mode, then 'S' toggles Zone bar (no 2C=6D config)
  tracker.onComfortFrame(Buffer.from('f'), 1000);
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x45, 0x2a, 0x45, 0x2b, 0x45, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
    ]),
    1100,
  );
  assert.equal(events.length, 1);
  assert.equal(tracker.getState().mode, 'measure');

  tracker.onComfortFrame(Buffer.from('S'), 2000);
  tracker.onControllerFrame(Buffer.from([0x4c, 0x81, 0x92, 0x90]), 2200);
  tracker.flush();

  // Must NOT trigger EXPOSURE START
  assert.equal(events.length, 2);
  assert.doesNotMatch(events[1].summary, /EXPOSURE START/);
  assert.equal(tracker.getState().mode, 'zone');
  assert.equal(zoneTicks.length, 0);

  // Subsequent identical Zone frame is deduplicated; first outside pending establishes signature
  tracker.onControllerFrame(Buffer.from([0x4c, 0x81, 0x92, 0x90]), 2300);
  tracker.onControllerFrame(Buffer.from([0x4c, 0x81, 0x92, 0x90]), 2380);
  assert.equal(zoneTicks.length, 1);

  // Changed Zone frame fires onZoneTick
  tracker.onControllerFrame(Buffer.from([0x4c, 0xb0, 0x81, 0x92, 0x8f]), 2460);
  assert.equal(zoneTicks.length, 2);
  assert.deepEqual(zoneTicks[1], [
    { index: 1, blink: false },
    { index: 18, blink: false },
    { index: 15, blink: false },
  ]);

  // Density scan clears zone on 4C FF and updates densityRange
  tracker.onControllerFrame(Buffer.from([0x4c, 0xff]), 3000);
  assert.equal(tracker.getState().mode, 'normal');
  assert.deepEqual(tracker.getState().zoneLeds, []);

  tracker.onControllerFrame(Buffer.from('G0.01 G0.02 G0.44 G0.90 G1.29 ', 'ascii'), 3500);
  assert.equal(tracker.getState().densityRange, '1.29');
  assert.equal(events[events.length - 1].summary, 'Probe Density -> ΔD 1.29 (~4.3 stops)');

  // Subsequent completed exposure carries densityRange
  tracker.onControllerFrame(Buffer.from('T4.00G 2.5B1'), 4000);
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
      0x47, 0x20, 0x32, 0x2e, 0x35,
    ]),
    4500,
  );
  tracker.onControllerFrame(Buffer.from('T0.00'), 8500);
  assert.equal(exposures.length, 1);
  assert.equal(exposures[0].densityRange, '1.29');
  assert.deepEqual(exposures[0].zoneLeds, []);
});

test('HeilandDialogTracker detects Pin-3-only exposure pause when countdown ticks stop', async () => {
  const events: DialogEvent[] = [];
  const exposures: ExposureRecord[] = [];
  let resolvePaused!: () => void;
  const pausedPromise = new Promise<void>((resolve) => {
    resolvePaused = resolve;
  });
  const tracker = new HeilandDialogTracker({
    pauseTimeoutMs: 60,
    onDialog: (ev) => events.push(ev),
    onExposure: (rec) => {
      exposures.push(rec);
      if (rec.status === 'paused') {
        resolvePaused();
      }
    },
  });

  tracker.onControllerFrame(Buffer.from('T2.40G 3.5B0'), 1000);
  tracker.onControllerFrame(
    Buffer.from([
      0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
      0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
      0x47, 0x20, 0x33, 0x2e, 0x35,
    ]),
    1200,
  );
  tracker.onControllerFrame(Buffer.from('T2.32'), 1280);
  tracker.onControllerFrame(Buffer.from('T2.24'), 1360);

  let timeoutId!: NodeJS.Timeout;
  try {
    await Promise.race([
      pausedPromise,
      new Promise<void>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Timed out waiting for pause detection')), 1500);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }

  assert.equal(tracker.getState().mode, 'paused');
  assert.equal(exposures.length, 1);
  assert.equal(exposures[0].status, 'paused');
  assert.equal(exposures[0].remainingTimeSec, 2.24);
  assert.equal(exposures[0].plannedTimeSec, 2.4);
  assert.equal(exposures[0].burnSlot, '0');
  assert.match(events[events.length - 1].summary, /CTRL Exposure Paused -> Paused at 2\.24s/);
  tracker.dispose();
});
