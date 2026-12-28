import { FONT_HEIGHT, FONT_WIDTH, getGlyph } from './font5x7.js';

export const NATIVE_WIDTH = 122;
export const NATIVE_HEIGHT = 250;
export const STRIDE_BYTES = 16; // ceil(122 / 8)
export const BUFFER_SIZE = STRIDE_BYTES * NATIVE_HEIGHT; // 4000 bytes

export type Rotation = 0 | 90 | 180 | 270;
export type MonoColor = 'black' | 'white';

export interface TextOptions {
  scale?: number;
  color?: MonoColor;
}

/**
 * 1-bit monochrome framebuffer matching SSD1680 native BW RAM layout
 * (bit = 1 -> white, bit = 0 -> black, MSB first per byte).
 */
export class MonoCanvas {
  public readonly width: number;
  public readonly height: number;
  public readonly rotation: Rotation;
  private readonly buffer = new Uint8Array(BUFFER_SIZE);

  constructor(rotation: Rotation = 90) {
    this.rotation = rotation;
    if (rotation === 90 || rotation === 270) {
      this.width = NATIVE_HEIGHT;
      this.height = NATIVE_WIDTH;
    } else {
      this.width = NATIVE_WIDTH;
      this.height = NATIVE_HEIGHT;
    }
    this.clear('white');
  }

  public clear(color: MonoColor = 'white'): void {
    this.buffer.fill(color === 'white' ? 0xff : 0x00);
  }

  private mapToNative(x: number, y: number): [number, number] | null {
    const ix = Math.trunc(x);
    const iy = Math.trunc(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) {
      return null;
    }
    switch (this.rotation) {
      case 0:
        return [ix, iy];
      case 90:
        return [NATIVE_WIDTH - 1 - iy, ix];
      case 180:
        return [NATIVE_WIDTH - 1 - ix, NATIVE_HEIGHT - 1 - iy];
      case 270:
        return [iy, NATIVE_HEIGHT - 1 - ix];
    }
  }

  public setPixel(x: number, y: number, color: MonoColor = 'black'): void {
    const mapped = this.mapToNative(x, y);
    if (!mapped) {
      return;
    }
    const [nx, ny] = mapped;
    const byteIdx = ny * STRIDE_BYTES + (nx >> 3);
    const mask = 0x80 >> (nx & 7);
    if (color === 'white') {
      this.buffer[byteIdx] |= mask;
    } else {
      this.buffer[byteIdx] &= ~mask;
    }
  }

  public getPixel(x: number, y: number): MonoColor {
    const mapped = this.mapToNative(x, y);
    if (!mapped) {
      return 'white';
    }
    const [nx, ny] = mapped;
    const byteIdx = ny * STRIDE_BYTES + (nx >> 3);
    const mask = 0x80 >> (nx & 7);
    return (this.buffer[byteIdx] & mask) !== 0 ? 'white' : 'black';
  }

  public drawHLine(x: number, y: number, w: number, color: MonoColor = 'black'): void {
    for (let dx = 0; dx < w; dx++) {
      this.setPixel(x + dx, y, color);
    }
  }

  public drawVLine(x: number, y: number, h: number, color: MonoColor = 'black'): void {
    for (let dy = 0; dy < h; dy++) {
      this.setPixel(x, y + dy, color);
    }
  }

  public drawRect(x: number, y: number, w: number, h: number, color: MonoColor = 'black'): void {
    if (w <= 0 || h <= 0) return;
    this.drawHLine(x, y, w, color);
    this.drawHLine(x, y + h - 1, w, color);
    this.drawVLine(x, y, h, color);
    this.drawVLine(x + w - 1, y, h, color);
  }

  public fillRect(x: number, y: number, w: number, h: number, color: MonoColor = 'black'): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.setPixel(x + dx, y + dy, color);
      }
    }
  }

  public measureText(text: string, scale = 1): { width: number; height: number } {
    if (text.length === 0) {
      return { width: 0, height: FONT_HEIGHT * scale };
    }
    const advance = (FONT_WIDTH + 1) * scale;
    return {
      width: text.length * advance - scale,
      height: FONT_HEIGHT * scale,
    };
  }

  public drawText(text: string, x: number, y: number, options: TextOptions = {}): void {
    const scale = options.scale ?? 1;
    const color = options.color ?? 'black';
    const advance = (FONT_WIDTH + 1) * scale;

    for (let i = 0; i < text.length; i++) {
      const glyph = getGlyph(text[i]);
      const charX = x + i * advance;

      for (let col = 0; col < FONT_WIDTH; col++) {
        const bits = glyph[col];
        for (let row = 0; row < FONT_HEIGHT; row++) {
          if ((bits & (1 << row)) !== 0) {
            if (scale === 1) {
              this.setPixel(charX + col, y + row, color);
            } else {
              this.fillRect(charX + col * scale, y + row * scale, scale, scale, color);
            }
          }
        }
      }
    }
  }

  public toNativeBuffer(): Uint8Array {
    return new Uint8Array(this.buffer);
  }

  /**
   * Render a compact Unicode half-block preview for terminal inspection.
   * Each terminal row represents 2 pixel rows using ▀, ▄, █, or space.
   */
  public toAsciiPreview(stepX = 1, stepY = 1): string {
    const lines: string[] = [];
    for (let y = 0; y < this.height; y += 2 * stepY) {
      let line = '';
      for (let x = 0; x < this.width; x += stepX) {
        const top = this.getPixel(x, y) === 'black';
        const bottom = y + stepY < this.height ? this.getPixel(x, y + stepY) === 'black' : false;
        if (top && bottom) line += '█';
        else if (top) line += '▀';
        else if (bottom) line += '▄';
        else line += ' ';
      }
      lines.push(line);
    }
    return lines.join('\n');
  }
}
