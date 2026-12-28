export type SimulationScenario = 'base_and_burn' | 'density_and_zone' | 'pause';

interface SimStep {
  delayMs: number;
  bytes: Buffer;
}

const EXPOSURE_CFG = Buffer.from([
  0x2c, 0x6d, 0x2a, 0x6d, 0x2b, 0x74, 0x1f, 0xc8, 0x21, 0xc8,
  0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
]);

const MEASURE_CFG = Buffer.from([
  0x2c, 0x45, 0x2a, 0x45, 0x2b, 0x45, 0x1f, 0xc8, 0x21, 0xc8,
  0x54, 0x20, 0x20, 0x20, 0x47, 0x20, 0x20, 0x20, 0x42, 0x20, 0x4c, 0xff,
]);

function buildCountdownSteps(startSec: number, endSec: number): SimStep[] {
  const steps: SimStep[] = [];
  let current = Math.round(startSec * 100);
  const stop = Math.round(endSec * 100);
  while (current >= stop) {
    const formatted = (current / 100).toFixed(2);
    steps.push({ delayMs: 80, bytes: Buffer.from(`T${formatted}`, 'ascii') });
    if (current === stop) break;
    current = Math.max(stop, current - 8);
  }
  return steps;
}

function getScenarioSteps(scenario: SimulationScenario): SimStep[] {
  if (scenario === 'density_and_zone') {
    return [
      { delayMs: 0, bytes: MEASURE_CFG },
      { delayMs: 220, bytes: Buffer.from([0x4c, 0x81, 0x92, 0x90]) },
      { delayMs: 260, bytes: Buffer.from([0x4c, 0xb0, 0x81, 0x92, 0x8f]) },
      { delayMs: 260, bytes: Buffer.from([0x4c, 0xaf, 0x81, 0x92, 0x8d]) },
      { delayMs: 260, bytes: Buffer.from([0x4c, 0xad, 0x81, 0x92, 0x93]) },
      { delayMs: 260, bytes: Buffer.from([0x4c, 0xb3, 0x81, 0x92, 0xd3]) },
      { delayMs: 300, bytes: Buffer.from([0x4c, 0xff]) },
      { delayMs: 200, bytes: Buffer.from('G0.01 G0.11 G0.44 G0.90 G1.29 ', 'ascii') },
    ];
  }

  if (scenario === 'pause') {
    return [
      { delayMs: 0, bytes: Buffer.from('T2.40G 3.5B0', 'ascii') },
      { delayMs: 300, bytes: Buffer.concat([EXPOSURE_CFG, Buffer.from('G 3.5T2.40', 'ascii')]) },
      ...buildCountdownSteps(2.32, 1.2),
    ];
  }

  // 'base_and_burn'
  return [
    { delayMs: 0, bytes: Buffer.from('G0.01 G0.44 G1.29 ', 'ascii') },
    { delayMs: 250, bytes: Buffer.from('B0T1.60G 3.9', 'ascii') },
    { delayMs: 300, bytes: Buffer.concat([EXPOSURE_CFG, Buffer.from('G 3.9T1.60', 'ascii')]) },
    ...buildCountdownSteps(1.52, 0.0),
    { delayMs: 350, bytes: Buffer.from('B1T0.80G 2.5', 'ascii') },
    { delayMs: 300, bytes: Buffer.concat([EXPOSURE_CFG, Buffer.from('G 2.5T0.80', 'ascii')]) },
    ...buildCountdownSteps(0.72, 0.0),
  ];
}

export function isValidSimulationScenario(value: unknown): value is SimulationScenario {
  return value === 'base_and_burn' || value === 'density_and_zone' || value === 'pause';
}

export function runSimulationScenario(
  scenario: SimulationScenario,
  onControllerFrame: (bytes: Buffer) => void,
  onDone?: () => void,
): () => void {
  const steps = getScenarioSteps(scenario);
  const timers: NodeJS.Timeout[] = [];
  let cancelled = false;
  let elapsed = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    elapsed += step.delayMs;
    const isLast = i === steps.length - 1;
    const timer = setTimeout(() => {
      if (cancelled) return;
      onControllerFrame(step.bytes);
      if (isLast) {
        onDone?.();
      }
    }, elapsed);
    timer.unref();
    timers.push(timer);
  }

  return () => {
    cancelled = true;
    for (const t of timers) {
      clearTimeout(t);
    }
  };
}
