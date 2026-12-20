// Builds the page into _site/. With --serve it also serves it on port 8315.
import { createReadStream, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { buildSync } from 'esbuild'

const out = new URL('../_site/', import.meta.url).pathname
const from = new URL('../site/', import.meta.url).pathname
rmSync(out, { recursive: true, force: true })
mkdirSync(out)
for (const file of ['index.html', 'style.css']) cpSync(from + file, out + file)
buildSync({
  entryPoints: [`${from}main.ts`],
  outdir: out,
  bundle: true,
  tsconfigRaw: {},
  loader: { '.s': 'text' },
  minify: true,
  format: 'esm',
  target: 'es2022',
  logLevel: 'warning',
})

if (process.argv.includes('--serve')) {
  const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' }
  createServer((req, res) => {
    const name = req.url === '/' ? 'index.html' : (req.url ?? '').slice(1)
    if (!/^[a-z]+\.(html|css|js)$/.test(name) || !existsSync(out + name)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[name.split('.')[1]] })
    createReadStream(out + name).pipe(res)
  }).listen(8315, '127.0.0.1', () => console.log('http://127.0.0.1:8315'))
}
