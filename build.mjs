// Builds the server and the web app into dist/. Runtime needs only Node 22.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
mkdirSync('dist/web', { recursive: true });
await build({ entryPoints: ['src/server/main.ts'], bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true, outfile: 'dist/server.js', logLevel: 'warning' });
await build({ entryPoints: ['src/web/main.tsx'], bundle: true, minify: true, format: 'iife', target: 'es2020', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' }, outfile: 'dist/web/app.js', logLevel: 'warning' });
for (const f of readdirSync('src/web/public')) copyFileSync(`src/web/public/${f}`, `dist/web/${f}`);
// Stamp app.js and app.css with a fingerprint of their contents, so browsers load a new version as soon as it exists
// instead of keeping an old copy from their cache.
const v = f => createHash('sha256').update(readFileSync(`dist/web/${f}`)).digest('hex').slice(0, 10);
const html = readFileSync('dist/web/index.html', 'utf8').replace('/app.js"', `/app.js?v=${v('app.js')}"`).replace('/app.css"', `/app.css?v=${v('app.css')}"`);
writeFileSync('dist/web/index.html', html);
console.log('Built dist/server.js and dist/web/');