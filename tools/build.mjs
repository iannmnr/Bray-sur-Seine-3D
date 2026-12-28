// Assemble src/ dans site/. Les données portent une empreinte (?v=…) : gardées en cache par le navigateur, renouvelées seulement si elles changent.
import esbuild from 'esbuild'; import { createHash } from 'crypto'; import fs from 'fs';
const h = createHash('sha1'); for (const d of ['a', 'w']) for (const f of fs.readdirSync('site/' + d).sort()) h.update(d + f).update(fs.readFileSync(`site/${d}/${f}`)); const v = h.digest('hex').slice(0, 10);
const r = await esbuild.build({ entryPoints: { app: 'src/main.js', worker: 'src/worker.js' }, bundle: true, minify: true, format: 'esm', target: 'es2022', outdir: 'site', define: { __V__: JSON.stringify(v) }, metafile: true });
console.log('données', v, Object.entries(r.metafile.outputs).map(([f, o]) => f + ' ' + Math.round(o.bytes / 1024) + ' Ko').join(', '));
