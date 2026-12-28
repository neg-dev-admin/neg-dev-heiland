import os from 'node:os';
import { MonoCanvas, type Rotation } from './display/canvas.js';
import { Adafruit213Epd, type EpdDriverVariant } from './display/ssd1680.js';
import { parseSniffArgs, runSniffer } from './sniffer.js';

interface HelloCliArgs {
  driver: EpdDriverVariant;
  rotate: Rotation;
  message: string;
  preview: boolean;
}

function parseHelloArgs(argv: string[]): HelloCliArgs {
  let driver: EpdDriverVariant = 'ssd1680b';
  let rotate: Rotation = 90;
  let message = 'Hello, World!';
  let preview = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--preview') {
      preview = true;
    } else if (arg === '--driver' && argv[i + 1]) {
      const val = argv[++i];
      if (val !== 'ssd1680b' && val !== 'ssd1680') {
        throw new Error(`Invalid --driver "${val}". Expected ssd1680b or ssd1680.`);
      }
      driver = val;
    } else if (arg === '--rotate' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (val !== 0 && val !== 90 && val !== 180 && val !== 270) {
        throw new Error(`Invalid --rotate "${val}". Expected 0, 90, 180, or 270.`);
      }
      rotate = val;
    } else if (arg === '--message' && argv[i + 1]) {
      message = argv[++i];
    }
  }

  return { driver, rotate, message, preview };
}

function renderHelloScreen(canvas: MonoCanvas, message: string, driver: EpdDriverVariant): void {
  const { width, height } = canvas;
  canvas.clear('white');

  canvas.drawRect(2, 2, width - 4, height - 4, 'black');
  canvas.fillRect(2, 2, width - 4, 20, 'black');

  const headerText = 'RS-232 SNIFFER  PI 5';
  const headerMetrics = canvas.measureText(headerText, 1);
  const headerX = Math.max(8, Math.floor((width - headerMetrics.width) / 2));
  canvas.drawText(headerText, headerX, 9, { scale: 1, color: 'white' });

  const scale = canvas.measureText(message, 2).width <= width - 16 ? 2 : 1;
  const mainMetrics = canvas.measureText(message, scale);
  const mainX = Math.max(6, Math.floor((width - mainMetrics.width) / 2));
  const mainY = Math.floor((height - 22 - 18) / 2) + 12 - Math.floor(mainMetrics.height / 2);
  canvas.drawText(message, mainX, mainY, { scale, color: 'black' });

  const subtitle = 'Adafruit 2.13" e-Ink';
  const subMetrics = canvas.measureText(subtitle, 1);
  const subX = Math.max(6, Math.floor((width - subMetrics.width) / 2));
  canvas.drawText(subtitle, subX, mainY + mainMetrics.height + 10, { scale: 1, color: 'black' });

  const footerY = height - 18;
  canvas.drawHLine(4, footerY, width - 8, 'black');
  const footerText = `${driver.toUpperCase()} | ${os.hostname()}`;
  const footerMetrics = canvas.measureText(footerText, 1);
  const footerX = Math.max(8, Math.floor((width - footerMetrics.width) / 2));
  canvas.drawText(footerText, footerX, footerY + 5, { scale: 1, color: 'black' });
}

async function runHello(argv: string[]): Promise<void> {
  const args = parseHelloArgs(argv);
  const canvas = new MonoCanvas(args.rotate);
  renderHelloScreen(canvas, args.message, args.driver);

  if (args.preview) {
    console.log(canvas.toAsciiPreview());
    return;
  }

  const epd = new Adafruit213Epd({ driver: args.driver });
  try {
    console.log(
      `Updating Adafruit 2.13" e-Ink (${args.driver}, rotate=${args.rotate}) with "${args.message}"...`,
    );
    epd.open();
    await epd.display(canvas.toNativeBuffer());
    console.log('Display updated.');
  } finally {
    epd.close();
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const first = argv[0];

  if (first === 'hello') {
    await runHello(argv.slice(1));
    return;
  }

  const sniffArgv = first === 'sniff' ? argv.slice(1) : argv;
  await runSniffer(parseSniffArgs(sniffArgv));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
