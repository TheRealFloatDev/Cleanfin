/**
 * Minimal QR Code encoder (ISO/IEC 18004): byte mode, error correction level
 * M, versions 1–40, automatic mask selection by the standard's penalty rules.
 * Self-contained and dependency-free – enough for a URL on a sign-in screen.
 *
 * The matrix is returned without quiet zone; renderers add the 4-module
 * border themselves (see {@link qrPath}).
 */

/** A square module matrix; `true` = dark module. Row-major, `modules[y][x]`. */
export interface QrMatrix {
  /** Modules per side (21 for version 1, +4 per version). */
  readonly size: number;
  readonly version: number;
  /** The mask pattern (0–7) that was applied. */
  readonly mask: number;
  readonly modules: readonly (readonly boolean[])[];
}

export interface QrEncodeOptions {
  /** Force a mask pattern (0–7) instead of choosing the lowest penalty (tests). */
  readonly mask?: number;
}

/** Error correction codewords per block, level M, index = version. */
const ECC_PER_BLOCK = [
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];

/** Number of error correction blocks, level M, index = version. */
const ECC_BLOCKS = [
  -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
  26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

/** Format information bits for level M (`00`). */
const EC_LEVEL_BITS = 0;

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 40;

/** Thrown when the payload does not fit into a version-40-M symbol. */
export class QrCapacityError extends Error {
  constructor(bytes: number) {
    super(`QR payload too long (${bytes} bytes)`);
    this.name = 'QrCapacityError';
  }
}

/** Array element or 0 (indices are always in range here; keeps the types honest). */
function at(values: readonly number[], index: number): number {
  return values[index] ?? 0;
}

/** Data modules of a version (everything but function patterns and format/version info). */
function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

/** Data codewords (without error correction) of a version at level M. */
function dataCodewords(version: number): number {
  return (
    Math.floor(rawDataModules(version) / 8) - at(ECC_PER_BLOCK, version) * at(ECC_BLOCKS, version)
  );
}

/** UTF-8 bytes of a string (no TextEncoder dependency in tests or old engines). */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    }
  }
  return out;
}

// ---- Reed–Solomon over GF(256), polynomial 0x11D ------------------------------

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = gfMultiply(at(result, j), root);
      if (j + 1 < degree) result[j] = at(result, j) ^ at(result, j + 1);
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ (result.shift() ?? 0);
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] = at(result, i) ^ gfMultiply(coef, factor);
    });
  }
  return result;
}

// ---- Codewords -------------------------------------------------------------------

function chooseVersion(length: number): number {
  for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v += 1) {
    const countBits = v < 10 ? 8 : 16;
    if (length < 1 << countBits && 4 + countBits + length * 8 <= dataCodewords(v) * 8) return v;
  }
  throw new QrCapacityError(length);
}

function dataWithPadding(bytes: readonly number[], version: number): number[] {
  const bits: number[] = [];
  const append = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  append(0b0100, 4); // byte mode
  append(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) append(b, 8);
  const capacity = dataCodewords(version) * 8;
  append(0, Math.min(4, capacity - bits.length)); // terminator
  append(0, (8 - (bits.length % 8)) % 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | at(bits, i + j);
    codewords.push(byte);
  }
  for (let pad = 0xec; codewords.length < capacity / 8; pad ^= 0xec ^ 0x11) codewords.push(pad);
  return codewords;
}

/** Splits into blocks, appends error correction, interleaves. */
function withErrorCorrection(data: readonly number[], version: number): number[] {
  const blocks = at(ECC_BLOCKS, version);
  const eccLength = at(ECC_PER_BLOCK, version);
  const raw = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blocks - (raw % blocks);
  const shortLength = Math.floor(raw / blocks);
  const divisor = rsDivisor(eccLength);
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  for (let i = 0, k = 0; i < blocks; i += 1) {
    const length = shortLength - eccLength + (i < shortBlocks ? 0 : 1);
    const block = data.slice(k, k + length);
    k += length;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, divisor));
  }
  const result: number[] = [];
  const longest = shortLength - eccLength + 1;
  for (let i = 0; i < longest; i += 1) {
    for (const block of dataBlocks) if (i < block.length) result.push(at(block, i));
  }
  for (let i = 0; i < eccLength; i += 1) {
    for (const block of eccBlocks) result.push(at(block, i));
  }
  return result;
}

// ---- Matrix ----------------------------------------------------------------------

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

/** Module at column `x`, row `y` (light outside the matrix). */
function cell(modules: readonly (readonly boolean[])[], x: number, y: number): boolean {
  return modules[y]?.[x] ?? false;
}

class Grid {
  readonly modules: boolean[][];
  readonly isFunction: boolean[][];
  readonly size: number;

  constructor(size: number) {
    this.size = size;
    this.modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.isFunction = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }

  get(x: number, y: number): boolean {
    return cell(this.modules, x, y);
  }

  set(x: number, y: number, dark: boolean): void {
    const row = this.modules[y];
    if (row) row[x] = dark;
  }

  isFunctionModule(x: number, y: number): boolean {
    return cell(this.isFunction, x, y);
  }

  setFunction(x: number, y: number, dark: boolean): void {
    this.set(x, y, dark);
    const row = this.isFunction[y];
    if (row) row[x] = true;
  }
}

function drawFinder(grid: Grid, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) continue;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      grid.setFunction(x, y, dist !== 2 && dist !== 4);
    }
  }
}

function drawAlignment(grid: Grid, cx: number, cy: number): void {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      grid.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

/** 15-bit format information (level M, mask) with BCH code and XOR mask. */
export function formatBits(mask: number): number {
  const data = (EC_LEVEL_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormat(grid: Grid, mask: number): void {
  const bits = formatBits(mask);
  const bit = (i: number): boolean => ((bits >>> i) & 1) !== 0;
  const size = grid.size;
  for (let i = 0; i <= 5; i += 1) grid.setFunction(8, i, bit(i));
  grid.setFunction(8, 7, bit(6));
  grid.setFunction(8, 8, bit(7));
  grid.setFunction(7, 8, bit(8));
  for (let i = 9; i < 15; i += 1) grid.setFunction(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i += 1) grid.setFunction(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) grid.setFunction(8, size - 15 + i, bit(i));
  grid.setFunction(8, size - 8, true); // the dark module
}

function drawVersion(grid: Grid, version: number): void {
  if (version < 7) return;
  let rem = version;
  for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    grid.setFunction(a, b, dark);
    grid.setFunction(b, a, dark);
  }
}

function drawFunctionPatterns(grid: Grid, version: number): void {
  const size = grid.size;
  for (let i = 0; i < size; i += 1) {
    grid.setFunction(6, i, i % 2 === 0);
    grid.setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  positions.forEach((y, i) => {
    positions.forEach((x, j) => {
      // Skip the three corners occupied by finder patterns.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      drawAlignment(grid, x, y);
    });
  });
  drawFormat(grid, 0); // reserve the area; real bits are drawn after masking
  drawVersion(grid, version);
}

function placeCodewords(grid: Grid, codewords: readonly number[]): void {
  const size = grid.size;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing pattern
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!grid.isFunctionModule(x, y) && i < codewords.length * 8) {
          grid.set(x, y, ((at(codewords, i >>> 3) >>> (7 - (i & 7))) & 1) !== 0);
          i += 1;
        }
      }
    }
  }
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function applyMask(grid: Grid, mask: number): void {
  for (let y = 0; y < grid.size; y += 1) {
    for (let x = 0; x < grid.size; x += 1) {
      if (!grid.isFunctionModule(x, y) && maskBit(mask, x, y)) {
        grid.set(x, y, !grid.get(x, y));
      }
    }
  }
}

/** Penalty score of a finished matrix (ISO/IEC 18004 §7.8.3, rules N1–N4). */
export function penalty(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  const mod = (x: number, y: number, vertical: boolean): boolean =>
    vertical ? cell(modules, y, x) : cell(modules, x, y);
  let score = 0;
  for (const vertical of [false, true]) {
    for (let y = 0; y < size; y += 1) {
      // N1: runs of five or more same-coloured modules.
      let run = 1;
      for (let x = 1; x <= size; x += 1) {
        if (x < size && mod(x, y, vertical) === mod(x - 1, y, vertical)) {
          run += 1;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      // N3: 1:1:3:1:1 finder-like pattern with four light modules on one side.
      let window = 0;
      for (let x = 0; x < size; x += 1) {
        window = ((window << 1) & 0x7ff) | (mod(x, y, vertical) ? 1 : 0);
        if (x >= 10 && (window === 0x5d0 || window === 0x05d)) score += 40;
      }
    }
  }
  // N2: 2×2 blocks of one colour.
  let dark = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const c = cell(modules, x, y);
      if (c) dark += 1;
      if (
        x + 1 < size &&
        y + 1 < size &&
        c === cell(modules, x + 1, y) &&
        c === cell(modules, x, y + 1) &&
        c === cell(modules, x + 1, y + 1)
      ) {
        score += 3;
      }
    }
  }
  // N4: deviation of the dark share from 50 %, in steps of 5 %.
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/**
 * Encodes `text` (UTF-8, byte mode) at error correction level M in the
 * smallest version that fits. Deterministic: the same input always yields
 * the same matrix.
 */
export function encodeQr(text: string, options: QrEncodeOptions = {}): QrMatrix {
  const bytes = utf8Bytes(text);
  const version = chooseVersion(bytes.length);
  const codewords = withErrorCorrection(dataWithPadding(bytes, version), version);
  const size = version * 4 + 17;

  const build = (mask: number): Grid => {
    const grid = new Grid(size);
    drawFunctionPatterns(grid, version);
    placeCodewords(grid, codewords);
    applyMask(grid, mask);
    drawFormat(grid, mask);
    return grid;
  };

  let mask = options.mask ?? -1;
  let grid: Grid | null = null;
  if (mask < 0) {
    let best = Infinity;
    for (let m = 0; m < 8; m += 1) {
      const candidate = build(m);
      const score = penalty(candidate.modules);
      if (score < best) {
        best = score;
        mask = m;
        grid = candidate;
      }
    }
  }
  grid ??= build(mask);
  return { size, version, mask, modules: grid.modules };
}

/** Quiet zone the standard requires around the symbol, in modules. */
export const QR_QUIET_ZONE = 4;

/**
 * The dark modules as one SVG path in module units, offset by the quiet zone:
 * use with `viewBox="0 0 {size + 8} {size + 8}"`. Horizontal runs are merged,
 * so the path stays short.
 */
export function qrPath(matrix: QrMatrix, quietZone = QR_QUIET_ZONE): string {
  let d = '';
  matrix.modules.forEach((row, y) => {
    let x = 0;
    while (x < matrix.size) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < matrix.size && row[x]) x += 1;
      d += `M${start + quietZone} ${y + quietZone}h${x - start}v1h${start - x}z`;
    }
  });
  return d;
}
