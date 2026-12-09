// Cache busting for GitHub Pages (which serves files with max-age=600):
// every local JS/CSS URL carries ?v=<version>. Run this before each release
// so that browsers never mix a new index.html with old cached scripts.
//
//   node tools/set-version.mjs            # version = current date and time
//   node tools/set-version.mjs 2026-12-04a
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2] || new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const files = ['index.html', 'privacy.html', ...readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`)];

for (const f of files) {
  const p = join(root, f);
  const src = readFileSync(p, 'utf8');
  const out = src
    // import ... from './x.js' or './x.js?v=old'
    .replace(/(from\s+'\.\/[\w-]+\.js)(\?v=[\w.-]+)?'/g, `$1?v=${version}'`)
    // new URL('./worker.js?v=old', import.meta.url)
    .replace(/(new URL\('\.\/worker\.js)(\?v=[\w.-]+)?'/g, `$1?v=${version}'`)
    // <script src="js/main.js"> and <link href="css/style.css">
    .replace(/((?:src|href)="(?:js|css)\/[\w-]+\.(?:js|css))(\?v=[\w.-]+)?"/g, `$1?v=${version}"`);
  if (out !== src) writeFileSync(p, out);
}
console.log(`Asset version set to ${version}`);
