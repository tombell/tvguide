// Builds the app into dist/ (or serves it for desktop development with --dev).
// One classic script, not an ES module: webOS 4's Chromium 53 has no module scripts.
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const dev = process.argv.includes('--dev');
const out = dev ? 'dist-dev' : 'dist';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });
const appinfo = JSON.parse(readFileSync('public/appinfo.json', 'utf8'));
appinfo.version = pkg.version;
writeFileSync(`${out}/appinfo.json`, JSON.stringify(appinfo, null, 2) + '\n');
if (!dev) {
  mkdirSync(`${out}/licenses`, { recursive: true });
  cpSync('../../LICENSE', `${out}/licenses/LICENSE.txt`);
  cpSync('../../THIRD_PARTY_NOTICES.md', `${out}/licenses/THIRD_PARTY_NOTICES.md`);
}

const options = {
  entryPoints: { app: dev ? 'src/dev.ts' : 'src/app.ts' },
  bundle: true,
  format: 'iife',
  target: ['chrome53'],
  minify: !dev,
  sourcemap: dev,
  legalComments: 'none',
  outdir: out,
  logLevel: 'info',
};
const css = {
  entryPoints: { app: 'src/style.css' },
  bundle: true,
  target: ['chrome53'],
  minify: !dev,
  outdir: out,
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]', // unhashed, so index.html can preload them
  logLevel: 'info',
};

if (dev) {
  const ctx = await esbuild.context(options);
  const cssCtx = await esbuild.context(css);
  await Promise.all([ctx.watch(), cssCtx.watch()]);
  const { hosts, port } = await ctx.serve({ servedir: out, host: '127.0.0.1', port: 8000 });
  console.log(`Guide (fake TV data): http://${hosts[0]}:${port}/  Arrows, Enter = OK, Esc = Back, PageUp/Down = CH`);
} else {
  await esbuild.build(options);
  await esbuild.build(css);
}
