import { detectGpioChip, LG_SET_PULL_UP, openLgpio, type LgpioBindings } from './lgpio.js';

export type ButtonName = 'button5' | 'button6';

export interface BonnetButtonsOptions {
  gpioChip?: number;
  button5Pin?: number;
  button6Pin?: number;
  pollIntervalMs?: number;
  debounceMs?: number;
  onPress: (button: ButtonName) => void;
}

/**
 * Polls Adafruit 2.13" e-Ink Bonnet buttons (#5 -> BCM 5, #6 -> BCM 6)
 * using liblgpio internal pull-ups (active-low).
 */
export class BonnetButtons {
  private readonly gpioChip: number;
  private readonly button5Pin: number;
  private readonly button6Pin: number;
  private readonly pollIntervalMs: number;
  private readonly debounceMs: number;
  private readonly onPress: (button: ButtonName) => void;

  private lg: LgpioBindings | null = null;
  private gpioHandle = -1;
  private claimedPins: number[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastLevel5 = 1;
  private lastLevel6 = 1;
  private lastPress5 = 0;
  private lastPress6 = 0;

  constructor(options: BonnetButtonsOptions) {
    this.gpioChip = options.gpioChip ?? detectGpioChip();
    this.button5Pin = options.button5Pin ?? 5;
    this.button6Pin = options.button6Pin ?? 6;
    this.pollIntervalMs = options.pollIntervalMs ?? 25;
    this.debounceMs = options.debounceMs ?? 150;
    this.onPress = options.onPress;
  }

  public open(): void {
    if (this.gpioHandle >= 0) {
      return;
    }

    const lg = openLgpio();
    this.lg = lg;

    const handle = lg.lgGpiochipOpen(this.gpioChip);
    if (handle < 0) {
      throw new Error(`lgGpiochipOpen(${this.gpioChip}) failed with code ${handle}`);
    }
    this.gpioHandle = handle;

    try {
      for (const pin of [this.button5Pin, this.button6Pin]) {
        const rc = lg.lgGpioClaimInput(handle, LG_SET_PULL_UP, pin);
        if (rc < 0) {
          throw new Error(`Failed to claim button GPIO ${pin} with pull-up (code ${rc})`);
        }
        this.claimedPins.push(pin);
      }

      this.lastLevel5 = lg.lgGpioRead(handle, this.button5Pin);
      this.lastLevel6 = lg.lgGpioRead(handle, this.button6Pin);

      this.timer = setInterval(() => this.poll(), this.pollIntervalMs);
      this.timer.unref();
    } catch (err) {
      this.close();
      throw err;
    }
  }

  private poll(): void {
    if (!this.lg || this.gpioHandle < 0) {
      return;
    }
    const now = Date.now();

    const level5 = this.lg.lgGpioRead(this.gpioHandle, this.button5Pin);
    if (level5 === 0 && this.lastLevel5 === 1 && now - this.lastPress5 >= this.debounceMs) {
      this.lastPress5 = now;
      this.onPress('button5');
    }
    if (level5 >= 0) {
      this.lastLevel5 = level5;
    }

    const level6 = this.lg.lgGpioRead(this.gpioHandle, this.button6Pin);
    if (level6 === 0 && this.lastLevel6 === 1 && now - this.lastPress6 >= this.debounceMs) {
      this.lastPress6 = now;
      this.onPress('button6');
    }
    if (level6 >= 0) {
      this.lastLevel6 = level6;
    }
  }

  public close(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.lg && this.gpioHandle >= 0) {
      for (const pin of this.claimedPins) {
        this.lg.lgGpioFree(this.gpioHandle, pin);
      }
      this.claimedPins = [];
      this.lg.lgGpiochipClose(this.gpioHandle);
      this.gpioHandle = -1;
    }
  }
}
