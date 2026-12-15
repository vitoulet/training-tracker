// Builds dist/: a self-contained index.html plus the offline/install files.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const engine = read('./src/engine.js').replace(/^export \{[^}]*\};?\s*$/m, '');
const ui = read('./src/ui.js');
const html = read('./src/app.html')
  .replace('/*ENGINE*/', () => engine)
  .replace('/*UI*/', () => ui);

const version = 'training-tracker-v' + Date.now();
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/index.html', import.meta.url), html);
writeFileSync(new URL('./dist/sw.js', import.meta.url), read('./src/sw.js').replace('__CACHE__', version));
for (const f of ['manifest.webmanifest', 'icon.svg']) {
  copyFileSync(new URL('./src/' + f, import.meta.url), new URL('./dist/' + f, import.meta.url));
}
console.log('Built dist/ (' + version + ')');
