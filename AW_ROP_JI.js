#!/usr/bin/env node
/**
 * AW_ROP_JI_Folders.js
 *
 * Usage:
 *   node AW_ROP_JI_Folders.js "11/3"
 *   node AW_ROP_JI_Folders.js "10/1" 116.54 46
 *
 * Output:
 *   ~/Downloads/ROP_<input>_..._JI
 *     ├─ ROP_<input>_..._JI_order1[_N]/   (contains paired .scl + .kbm for row 1)
 *     ├─ ROP_<input>_..._JI_order2[_N]/
 *     └─ ...
 *
 * Non-destructive:
 *  - Parent folder: non-destructive (suffix _N if needed)
 *  - Each order subfolder: non-destructive (suffix _N if needed)
 *  - Files within each order subfolder: non-destructive (suffix _N if needed)
 *
 * Defaults:
 *   hz = 261.626, midi = 60
 */

const fs = require("fs");
const path = require("path");
const os = require("os");

/* ------------------ math utilities ------------------ */

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function gcdArray(arr) {
  if (arr.length === 0) return 1;
  let g = Math.abs(arr[0]);
  for (let i = 1; i < arr.length; i++) g = gcd(g, arr[i]);
  return g || 1;
}

function simplifyFrac(n, d) {
  if (d === 0) throw new Error("Division by zero.");
  const sign = (n < 0) ^ (d < 0) ? -1 : 1;
  n = Math.abs(n);
  d = Math.abs(d);
  const g = gcd(n, d);
  return `${(n / g) * sign}/${d / g}`;
}

/* ------------------ parsing & usage ------------------ */

function usageAndExit(msg) {
  if (msg) console.error(`Error: ${msg}\n`);
  console.error(
`Usage:
  node AW_ROP_JI_Folders.js "11/3"
  node AW_ROP_JI_Folders.js "10/1" 116.54 46

Notes:
  - Defaults: 261.626 Hz, MIDI 60
  - Creates a parent folder in ~/Downloads containing one subfolder per order.
  - Parent, subfolders, and files are all non-destructive (suffix _N if needed).
`);
  process.exit(1);
}

function parseInputFraction(raw) {
  const clean = String(raw).replace(/\s+/g, "");
  const m = clean.match(/^(-?\d+)\/(-?\d+)$/);
  if (!m) usageAndExit(`Invalid fraction "${raw}". Use like "11/3".`);
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  if (!Number.isFinite(a) || !Number.isFinite(b)) usageAndExit("Invalid integers.");
  if (b === 0) usageAndExit("Denominator cannot be 0.");
  if (a === b) usageAndExit("Input cannot be 1/1 (needs p != q).");
  return { a, b, clean };
}

function getHzMidi(args) {
  const DEFAULT_HZ = 261.626;
  const DEFAULT_MIDI = 60;

  if (args.length === 1) {
    return { hz: DEFAULT_HZ, midi: DEFAULT_MIDI, hzMidiProvided: false };
  }

  if (args.length === 3) {
    const hz = Number(args[1]);
    const midi = Number(args[2]);

    if (!Number.isFinite(hz) || hz <= 0) usageAndExit(`Invalid frequency: ${args[1]}`);
    if (!Number.isInteger(midi) || midi < 0 || midi > 127)
      usageAndExit(`Invalid MIDI note: ${args[2]}`);

    return { hz, midi, hzMidiProvided: true };
  }

  usageAndExit("Provide either fraction alone OR fraction + hz + midi.");
}

/* ------------------ filesystem helpers ------------------ */

function makeUniqueFolder(basePath) {
  // If basePath doesn't exist, create it; otherwise create basePath_1, basePath_2, ...
  if (!fs.existsSync(basePath)) {
    fs.mkdirSync(basePath, { recursive: true });
    return basePath;
  }

  let n = 1;
  while (true) {
    const candidate = `${basePath}_${n}`;
    if (!fs.existsSync(candidate)) {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    }
    n++;
  }
}

function makeUniqueFilePath(fullPath) {
  // If fullPath doesn't exist, return it; otherwise return with _N before extension.
  if (!fs.existsSync(fullPath)) return fullPath;

  const dir = path.dirname(fullPath);
  const ext = path.extname(fullPath);
  const base = path.basename(fullPath, ext);

  let n = 1;
  while (true) {
    const candidate = path.join(dir, `${base}_${n}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
    n++;
  }
}

function toSafeIdForFolder(str) {
  // "11/3" -> "11_3"
  return String(str).replace(/[:/]/g, "_").replace(/\s+/g, "");
}

function toSafeHzTag(hz) {
  return String(hz).replace(/[^0-9.]/g, "_");
}

/* ------------------ ROP row generator ------------------ */

function buildROPRowsFromFraction(a, b) {
  // Use p = min, q = max (matches your examples: 11/3 -> rows based on 3/11)
  const p = Math.min(a, b);
  const q = Math.max(a, b);

  if (p <= 0 || q <= 0) {
    throw new Error("This implementation expects positive integers in the input fraction.");
  }
  if (p === q) {
    throw new Error("p and q must differ.");
  }

  const step = q - p;
  const rows = [];

  // i = 1 .. (q - p - 1)
  for (let i = 1; i <= step - 1; i++) {
    const row = [];
    const start = i * p;
    for (let k = 0; k <= i; k++) row.push(start + k * step);

    const g = gcdArray(row);
    rows.push(row.map(x => x / g));
  }

  // Final row: p, p+1, ..., q
  const finalRow = [];
  for (let x = p; x <= q; x++) finalRow.push(x);
  rows.push(finalRow);

  return rows;
}

/* ------------------ file writers ------------------ */

function writeSCL(targetPath, fileNameForHeader, label, ints) {
  const base = ints[0];
  const ratios = ints.slice(1).map(v => simplifyFrac(v, base));

  const lines = [
    `! ${fileNameForHeader}`,
    `!`,
    `Chord ${label}`,
    ` ${ratios.length}`,
    `!`,
    ...ratios.map(r => ` ${r}`),
    ``
  ];

  fs.writeFileSync(targetPath, lines.join("\n"), "utf8");
}

function writeKBM(targetPath, hz, midi, size) {
  const lines = [
    `! Template for a keyboard mapping`,
    `!`,
    `! Size of map. The pattern repeats every so many keys:`,
    `${size}`,
    `! First MIDI note number to retune:`,
    `0`,
    `! Last MIDI note number to retune:`,
    `127`,
    `! Middle note where the first entry of the mapping is mapped to:`,
    `${midi}`,
    `! Reference note for which frequency is given:`,
    `${midi}`,
    `! Frequency to tune the above note to`,
    `${hz}`,
    `! Scale degree to consider as formal octave (determines difference in pitch`,
    `! between adjacent mapping patterns):`,
    `${size}`,
    `! Mapping.`,
    `! The numbers represent scale degrees mapped to keys.`,
    ...Array.from({ length: size }, (_, i) => `${i}`),
    ``
  ];

  fs.writeFileSync(targetPath, lines.join("\n"), "utf8");
}

/* ------------------ main ------------------ */

function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) usageAndExit("Missing input fraction.");

  const { a, b, clean: inputFrac } = parseInputFraction(args[0]);
  const { hz, midi, hzMidiProvided } = getHzMidi(args);

  const rows = buildROPRowsFromFraction(a, b);

  // Print rows (slash-separated integers)
  for (const row of rows) console.log(row.join("/"));

  // Parent folder inside Downloads (non-destructive)
  const downloads = path.join(os.homedir(), "Downloads");
  const inputTag = toSafeIdForFolder(inputFrac);
  const hzTag = toSafeHzTag(hz);

  const parentFolderBaseName = hzMidiProvided
    ? `ROP_${inputTag}_${hzTag}_${midi}_JI`
    : `ROP_${inputTag}_JI`;

  const parentFolder = makeUniqueFolder(path.join(downloads, parentFolderBaseName));

  // Use the ACTUAL parent name for subfolder naming (if parent got _1 suffix, match it)
  const actualParentName = path.basename(parentFolder);

  // Include hz/midi in filenames when user supplied them (pairing when moved)
  const nameSuffix = hzMidiProvided ? `_${hzTag}_${midi}` : "";

  // Create one subfolder per order INSIDE parent folder (each non-destructive)
  rows.forEach((row, idx) => {
    const order = idx + 1;
    const subFolderBaseName = `${actualParentName}_order${order}`;
    const subFolder = makeUniqueFolder(path.join(parentFolder, subFolderBaseName));

    const rowLabel = row.join("/");
    const rowFileTag = row.join("_");
    const baseName = `Chord_${rowFileTag}${nameSuffix}_JI`;

    // Non-destructive file paths (add _N if file exists)
    const sclTarget = makeUniqueFilePath(path.join(subFolder, `${baseName}.scl`));
    const kbmTarget = makeUniqueFilePath(path.join(subFolder, `${baseName}.kbm`));

    // Header filename should match the actual on-disk filename (including _N if applied)
    writeSCL(
      sclTarget,
      path.basename(sclTarget),
      rowLabel,
      row
    );

    writeKBM(
      kbmTarget,
      hz,
      midi,
      row.length - 1
    );
  });

  console.error(`Created parent folder: ${parentFolder}`);
}

try {
  main();
} catch (e) {
  console.error(e.message || String(e));
  process.exit(1);
}
