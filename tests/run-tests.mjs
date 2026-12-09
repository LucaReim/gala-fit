// Unit tests for the parser and the file-name value reader.
// Run with:  node tests/run-tests.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseSpectrum, detectUnit } from '../js/parser.js';
import { valueFromFileName } from '../js/series.js';
import { CSV_CITE_LINE } from '../js/config.js';
import { wavelengthToRgbArray, cmapBlueOrange, cmapColors, peakColor, OUTSIDE_VISIBLE } from '../js/colors.js';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, 'data');
let failed = 0, passed = 0;
function check(name, cond, info = '') {
  if (cond) { passed++; } else { failed++; console.log(`FAIL ${name} ${info}`); }
}
const read = (f) => readFileSync(join(dataDir, f), 'utf8');

// 1) All variants of LR23_5s.txt parse to identical numbers.
const ref = parseSpectrum(read('LR23_5s.txt'));
check('reference length', ref.x.length === 201, ref.x.length);
check('reference has negatives', ref.y.some((v) => v < 0));
check('reference unit', detectUnit(ref.x).unit === 'nm');
for (const f of readdirSync(dataDir).filter((f) => f.startsWith('variant_'))) {
  const p = parseSpectrum(read(f));
  const same = p.x.length === ref.x.length &&
    p.x.every((v, i) => v === ref.x[i] && p.y[i] === ref.y[i]);
  check(`variant ${f} identical`, same, `(sep=${p.separator}, n=${p.x.length})`);
}

// 2) Bad files give clear errors.
for (const [f, re] of [['bad_ambiguous_comma.csv', /ambiguous/], ['bad_no_data.txt', /No data/]]) {
  let msg = '';
  try { parseSpectrum(read(f)); } catch (e) { msg = e.message; }
  check(`error for ${f}`, re.test(msg), msg);
}

// 3) Repository example files.
const ex1 = parseSpectrum(readFileSync(join(here, '../data/examplePL.csv'), 'utf8'));
check('examplePL.csv header skipped', ex1.skippedLines === 1 && ex1.x[0] === 471);
const ex2 = parseSpectrum(readFileSync(join(here, '../data/examplePL_subpopulation.txt'), 'utf8'));
check('examplePL_subpopulation rows', ex2.x.length === 161);

// 4) Small cases.
const unsorted = parseSpectrum('3.0 1\n2.0 2\n' + Array.from({ length: 30 }, (_, i) => `${2.1 + i * 0.01} 5`).join('\n'));
check('sorted ascending', unsorted.x.every((v, i, a) => i === 0 || v >= a[i - 1]));
check('eV detection', detectUnit(unsorted.x).unit === 'eV');
const extra = parseSpectrum('x,y,z\n' + Array.from({ length: 25 }, (_, i) => `${400 + i},${i}.5,99`).join('\n'));
check('extra column ignored', extra.y[3] === 3.5 && extra.extraColumns);
check('few points warning', parseSpectrum('1;2\n3;4').warnings.length === 1);

// 5) File-name values.
const cases = [
  ['LR23_5s.txt', 'time', 5], ['sample_0.5 s.csv', 'time', 0.5], ['run_10min.txt', 'time', 600],
  ['A_2h.dat', 'time', 7200], ['x_1,5s.txt', 'time', 1.5], ['B_250ms.txt', 'time', 0.25],
  ['CsPbBr3_300K.txt', 'temperature', 300], ['77 K.txt', 'temperature', 77],
  ['T_25C.txt', 'temperature', 298.15], ['T_25°C.txt', 'temperature', 298.15],
  ['np_4.2k.csv', 'temperature', 4.2],
];
for (const [name, kind, expected] of cases) {
  const r = valueFromFileName(name, kind);
  check(`name ${name}`, r && Math.abs(r.value - expected) < 1e-9, JSON.stringify(r));
}
for (const [name, kind] of [['5samples.txt', 'time'], ['LR23.txt', 'time'], ['LR23_5s.txt', 'temperature']]) {
  check(`no value in ${name} (${kind})`, valueFromFileName(name, kind) === null,
    JSON.stringify(valueFromFileName(name, kind)));
}

// 6) Plot colors (same numbers as the matplotlib reference script).
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-12);
check('rgb 450 nm', near(wavelengthToRgbArray(450), [0, 0.2, 1]));
check('rgb 600 nm', near(wavelengthToRgbArray(600), [1, 45 / 65, 0]));
check('rgb 400 nm falloff', near(wavelengthToRgbArray(400), [2 / 3 * 0.65, 0, 0.65]));
check('rgb 750 nm falloff', near(wavelengthToRgbArray(750), [0.3 + 0.7 * 30 / 80, 0, 0]));
check('rgb outside', near(wavelengthToRgbArray(900), [0, 0, 0]));
check('peak color outside visible', peakColor(1.2) === OUTSIDE_VISIBLE);
check('cmap ends', cmapBlueOrange(0) === 'rgb(86,180,233)' && cmapBlueOrange(1) === 'rgb(230,159,0)');
check('cmap middle stop', cmapBlueOrange(0.5) === 'rgb(51,34,136)');
check('cmap halfway between stops', cmapBlueOrange(0.125) === 'rgb(43,147,206)', cmapBlueOrange(0.125));
check('cmap colors n=1', cmapColors(1)[0] === cmapBlueOrange(0));

// 8) CSV citation line: a single quoted cell with the DOI only.
check('csv cite line', CSV_CITE_LINE === '"Please cite: DOI 10.1021/acs.nanolett.6c04076"', CSV_CITE_LINE);

// 7) Cache busting: every local script/style URL carries the same ?v=<version>.
{
  const root = join(here, '..');
  const files = ['index.html', 'privacy.html', ...readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];
  const versions = new Set();
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const m of src.matchAll(/from\s+'(\.\/[^']+)'|new URL\('(\.\/worker[^']*)'|(?:src|href)="((?:js|css)\/[^"]+)"/g)) {
      const url = m[1] || m[2] || m[3];
      const v = url.match(/\?v=([\w.-]+)$/);
      check(`version on ${url} in ${f}`, !!v);
      if (v) versions.add(v[1]);
    }
  }
  check('one asset version everywhere', versions.size === 1, [...versions].join(', '));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
