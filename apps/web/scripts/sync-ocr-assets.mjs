import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const webRoot = resolve(import.meta.dirname, '..');
const outDir = join(webRoot, 'public', 'ocr');

mkdirSync(outDir, { recursive: true });

function resolvePkgDir(pkgName) {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`);
  return dirname(pkgJsonPath);
}

// 1. Tesseract worker
const tessDir = resolvePkgDir('tesseract.js');
const workerSrc = join(tessDir, 'dist', 'worker.min.js');
if (!existsSync(workerSrc)) {
  throw new Error(`Tesseract worker não encontrado em ${workerSrc}`);
}
copyFileSync(workerSrc, join(outDir, 'worker.min.js'));

// 2. Tesseract WASM core files (resolved from tesseract.js so non-hoisted VPS installs work)
const tessRequire = createRequire(join(tessDir, 'package.json'));
const coreDir = dirname(tessRequire.resolve('tesseract.js-core/package.json'));
for (const entry of readdirSync(coreDir)) {
  if (/^tesseract-core.*\.(wasm|wasm\.js|js)$/.test(entry) && entry !== 'index.js') {
    copyFileSync(join(coreDir, entry), join(outDir, entry));
  }
}

// 3. Portuguese traineddata (decompressed to raw .traineddata so VPS static servers never double-gzip)
const porDir = resolvePkgDir('@tesseract.js-data/por');
const preferredPaths = [
  join(porDir, '4.0.0_best_int', 'por.traineddata.gz'),
  join(porDir, '4.0.0', 'por.traineddata.gz'),
];
const porGz = preferredPaths.find((p) => existsSync(p));
if (!porGz) {
  throw new Error(`Modelo por.traineddata.gz não encontrado em ${porDir}`);
}
const rawTrainedData = gunzipSync(readFileSync(porGz));
writeFileSync(join(outDir, 'por.traineddata'), rawTrainedData);

// 4. PDF.js worker
const pdfDir = resolvePkgDir('pdfjs-dist');
const pdfWorkerSrc = join(pdfDir, 'build', 'pdf.worker.min.mjs');
if (!existsSync(pdfWorkerSrc)) {
  throw new Error(`PDF.js worker não encontrado em ${pdfWorkerSrc}`);
}
copyFileSync(pdfWorkerSrc, join(outDir, 'pdf.worker.min.mjs'));

process.stdout.write(`OCR/PDF assets sincronizados em ${outDir}\n`);
