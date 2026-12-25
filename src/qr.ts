// A QR code of one fixed size (version 5, error correction L), which fits any address of up to 106 bytes.
const SIZE = 37;
const DATA = 108;
const CHECK = 26;

/** The dark squares, as the path of an SVG with viewBox "0 0 45 45". */
export function qrPath(text: string): string {
  const bytes = Buffer.from(text);
  if (bytes.length > DATA - 2) throw new RangeError('too long for this QR code');

  // Mode 4 (bytes), the length, the text and four zero bits, then the standard padding.
  const hex = `4${bytes.length.toString(16).padStart(2, '0')}${bytes.toString('hex')}0`;
  const data = [...Buffer.from(hex, 'hex')];
  for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);

  const dark = Array.from({ length: SIZE }, () => new Array<boolean | undefined>(SIZE).fill(undefined));
  const set = (r: number, c: number, on: boolean) => {
    if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) dark[r]![c] = on;
  };
  for (let i = 0; i < SIZE; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const square = (row: number, col: number, radius: number, light: number[]) => {
    for (let r = -radius; r <= radius; r++) for (let c = -radius; c <= radius; c++) set(row + r, col + c, !light.includes(Math.max(Math.abs(r), Math.abs(c))));
  };
  for (const [r, c] of [[3, 3], [3, SIZE - 4], [SIZE - 4, 3]] as const) square(r, c, 4, [2, 4]);
  square(30, 30, 2, [1]);

  // Error correction L with mask 0, twice.
  [...'111011111000100'].forEach((bit, i) => {
    const on = bit === '1';
    set(8, i < 6 ? i : i < 8 ? i + 1 : SIZE - 15 + i, on);
    set(i < 7 ? SIZE - 1 - i : i < 9 ? 15 - i : 14 - i, 8, on);
  });
  set(8, SIZE - 8, true); // the eighth bit is a 1, and the corner above only has room for one of its copies
  set(SIZE - 8, 8, true);

  const bits = [...data, ...remainder(data)].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1));
  let next = 0;
  let up = true;
  for (let right = SIZE - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // the timing column
    for (let i = 0; i < SIZE; i++) {
      const r = up ? SIZE - 1 - i : i;
      for (const c of [right, right - 1]) if (dark[r]![c] === undefined) dark[r]![c] = ((bits[next++] ?? 0) === 1) !== ((r + c) % 2 === 0);
    }
  }
  return dark.flatMap((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : ''))).join('');
}

/** Reed-Solomon check bytes. */
function remainder(data: number[]): number[] {
  const multiply = (a: number, b: number) => {
    let out = 0;
    for (; b; b >>= 1, a = (a << 1) ^ (a & 0x80 ? 0x11d : 0)) if (b & 1) out ^= a;
    return out;
  };
  let generator = [1];
  for (let i = 0, root = 1; i < CHECK; i++, root = multiply(root, 2)) {
    generator = [...generator, 0].map((g, j) => g ^ multiply(j ? generator[j - 1]! : 0, root));
  }
  const rest = [...data, ...new Array<number>(CHECK).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i]!;
    generator.forEach((g, j) => (rest[i + j]! ^= multiply(g, lead)));
  }
  return rest.slice(data.length);
}
