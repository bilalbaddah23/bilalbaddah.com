// A text of at most 134 letters as a QR code, always with 41 x 41 squares (version 6, error correction L). Answers the
// path for an SVG. Made here because the key inside it should not go to a website that draws QR codes.
const size = 41, all = [...Array(size).keys()];

// Multiplies two bytes the way QR codes count.
const times = (a, b) => { let result = 0; for (; b; b >>= 1) { if (b & 1) result ^= a; a = a << 1 ^ (a >> 7) * 0x11d; } return result; };

// The 18 bytes that repair a half of 68 bytes (Reed-Solomon).
const divisor = [...Array(17).fill(0), 1];
for (let i = 0, root = 1; i < 18; i++, root = times(root, 2)) for (let j = 0; j < 18; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0);
const repair = half => half.reduce((rest, byte) => { const factor = byte ^ rest[0]; return divisor.map((d, i) => times(d, factor) ^ (rest[i + 1] ?? 0)); }, Array(18).fill(0));

const masks = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2,
  (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2,
];

// How hard a pattern is to read: long lines, blocks, parts that look like a corner, and too much of one colour.
function trouble(grid) {
  const rows = grid.map(row => row.join('')), lines = [...rows, ...all.map(x => grid.map(row => row[x]).join(''))];
  let sum = 0;
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) sum += run.length - 2;
    sum += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y - 1][x - 1]) sum += 3;
  const dark = rows.join('').replaceAll('0', '').length / size ** 2;
  return sum + 10 * Math.floor(Math.abs(dark - .5) * 20);
}

export function qr(text) {
  // "These are bytes", how many, the bytes, the end, and filling.
  const letters = [...new TextEncoder().encode(text)];
  if (letters.length > 134) throw Error('This text is too long.');
  const bytes = `0100${[letters.length, ...letters].map(b => b.toString(2).padStart(8, '0')).join('')}0000`.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; bytes.length < 136; i++) bytes.push(i % 2 ? 0x11 : 0xec);
  const halves = [bytes.slice(0, 68), bytes.slice(68)], both = ([a, b]) => a.flatMap((byte, i) => [byte, b[i]]);
  const bits = [...both(halves), ...both(halves.map(repair))].map(b => b.toString(2).padStart(8, '0')).join('');

  // What is the same in every code: three corners, the small square, and two dotted lines. 1 is dark, 0 is light.
  const fixed = all.map(() => Array(size));
  const square = (x, y, reach, light) => { for (let v = -reach; v <= reach; v++) for (let u = -reach; u <= reach; u++) if (fixed[y + v] && x + u >= 0 && x + u < size) fixed[y + v][x + u] = +!light.includes(Math.max(Math.abs(u), Math.abs(v))); };
  for (const i of all.slice(8, 33)) fixed[6][i] = fixed[i][6] = +(i % 2 === 0);
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, [2, 4]);
  square(size - 7, size - 7, 2, [1]);
  // Which mask is used is written twice, around the corners.
  const note = (grid, mask) => {
    let rest = 8 | mask;
    for (let i = 0; i < 10; i++) rest = rest << 1 ^ (rest >> 9) * 0x537;
    const word = ((8 | mask) << 10 | rest) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const bit = word >> i & 1;
      if (i < 8) grid[i < 6 ? i : i + 1][8] = grid[8][size - 1 - i] = bit;
      else { grid[8][i === 8 ? 7 : 14 - i] = bit; grid[size - 15 + i][8] = bit; }
    }
    grid[size - 8][8] = 1;
  };
  note(fixed, 0);

  // The bits go up and down in columns of two, from the right to the left, around everything that is fixed.
  const free = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (const i of all) for (const x of [right, right - 1]) { const y = up ? size - 1 - i : i; if (fixed[y][x] === undefined) free.push([x, y]); }
  }
  const [best] = masks.map((mask, number) => {
    const grid = fixed.map(row => [...row]);
    free.forEach(([x, y], i) => { grid[y][x] = +(bits[i] ?? 0) ^ (mask(x, y) === 0); });
    note(grid, number);
    return grid;
  }).sort((a, b) => trouble(a) - trouble(b));
  return best.map((row, y) => [...row.join('').matchAll(/1+/g)].map(run => `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`).join('')).join('');
}
