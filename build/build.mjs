// Builds ../editor/{image,markdown,pdf,docx,pptx}.html: self-contained single-file HTML bundles
// for Orca's isolated custom-editor frames (no external scripts/styles, no network, no workers, no eval).
// Also writes ../THIRD_PARTY_NOTICES.txt from the packages that end up in the bundles.
import { build } from 'esbuild'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { zipSync } from 'fflate'

const HERE = import.meta.dirname
const PLUGIN = path.resolve(HERE, '..')
const OUT_DIR = path.join(PLUGIN, 'editor')
const NOTICES = path.join(PLUGIN, 'THIRD_PARTY_NOTICES.txt')

const ENTRIES = [
  { id: 'image', title: 'Omni Annotator', entry: 'editor-src/entries/image.ts' },
  { id: 'markdown', title: 'Omni Annotator · Markdown', entry: 'editor-src/entries/markdown.ts' },
  { id: 'pdf', title: 'Omni Annotator · PDF', entry: 'editor-src/entries/pdf.ts' },
  { id: 'docx', title: 'Omni Annotator · Word', entry: 'editor-src/entries/docx.ts' },
  { id: 'pptx', title: 'Omni Annotator · PowerPoint', entry: 'editor-src/entries/pptx.ts' }
]

function buildPdfAssetsBase64() {
  const files = {}
  const pdfRoot = path.join(HERE, 'node_modules', 'pdfjs-dist')
  for (const dir of ['cmaps', 'standard_fonts']) {
    const fullDir = path.join(pdfRoot, dir)
    for (const name of readdirSync(fullDir)) {
      if (/^LICENSE/i.test(name)) continue
      files[`${dir}/${name}`] = new Uint8Array(readFileSync(path.join(fullDir, name)))
    }
  }
  const zipped = zipSync(files, { level: 9 })
  return Buffer.from(zipped).toString('base64')
}

const pdfAssetsBase64 = buildPdfAssetsBase64()

const sharedPlugins = [
  {
    name: 'jszip-source',
    setup(builder) {
      builder.onResolve({ filter: /^jszip$/ }, () => ({
        path: path.join(HERE, 'node_modules', 'jszip', 'lib', 'index.js'),
        namespace: 'jszip-source'
      }))
      builder.onLoad({ filter: /.*/, namespace: 'jszip-source' }, ({ path: file }) => ({
        contents: readFileSync(file, 'utf8'),
        loader: 'js',
        resolveDir: path.dirname(file)
      }))
    }
  },
  {
    name: 'pdfjs-csp',
    setup(builder) {
      builder.onLoad({ filter: /pdfjs-dist[\\/]legacy[\\/]build[\\/](pdf|pdf\.worker)\.mjs$/ }, ({ path: file }) => {
        let code = readFileSync(file, 'utf8')
        // Replace feature probe that triggers CSP eval check with false.
        code = code.replace(
          /function isEvalSupported\(\)\s*\{[\s\S]*?return false;\s*\}\s*\}/,
          'function isEvalSupported() { return false; }'
        )
        // Remove dead PostScript JIT compiler branch (falls back to PostScriptEvaluator).
        code = code.replace(
          /return new Function\("src", "srcOffset", "dest", "destOffset", compiled\);/,
          'throw new Error("eval disabled by CSP");'
        )
        // Ensure Web Worker fallback never instantiates new Worker under strict CSP.
        code = code.replace(
          /new Worker\(workerSrc,\s*\{\s*type:\s*"module"\s*\}\)/g,
          '(() => { throw new Error("Web Workers disabled by CSP"); })()'
        )
        // Eliminate core-js bare Function() probes inside pdfjs legacy bundles so orca plugin check has 0 CSP warnings.
        code = code.replace(
          /Function\('return require\("' \+ [a-zA-Z_$][\w$]* \+ '"\) '\)\(\)|Function\('return require\("' \+ [a-zA-Z_$][\w$]* \+ '"\)'\)\(\)/g,
          'undefined'
        )
        code = code.replace(
          /Function\(["']return this["']\)\(\)/g,
          'globalThis'
        )
        return { contents: code, loader: 'js', resolveDir: path.dirname(file) }
      })
    }
  },
  {
    name: 'pptx-renderer-csp',
    setup(builder) {
      builder.onLoad({ filter: /@aiden0z[\\/]pptx-renderer[\\/]dist[\\/].*\.js$/ }, ({ path: file }) => {
        const code = readFileSync(file, 'utf8').replace(
          /new Worker\([^)]+\)/g,
          '(() => { throw new Error("Web Workers disabled by CSP"); })()'
        )
        return { contents: code, loader: 'js', resolveDir: path.dirname(file) }
      })
    }
  },
  {
    name: 'pdf-assets',
    setup(builder) {
      builder.onResolve({ filter: /^omni:pdf-assets$/ }, () => ({
        path: 'omni:pdf-assets',
        namespace: 'pdf-assets'
      }))
      builder.onLoad({ filter: /.*/, namespace: 'pdf-assets' }, () => ({
        contents: `export const pdfAssetsBase64 = ${JSON.stringify(pdfAssetsBase64)};`,
        loader: 'js'
      }))
    }
  }
]

const packages = new Map()
const filterFlag = process.argv.slice(2).filter(Boolean)
const selected = filterFlag.length ? ENTRIES.filter(e => filterFlag.includes(e.id)) : ENTRIES
if (!selected.length) throw new Error('No matching entries for: ' + filterFlag.join(', '))

mkdirSync(OUT_DIR, { recursive: true })

for (const item of selected) {
  const result = await build({
    entryPoints: [path.join(PLUGIN, item.entry)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    mainFields: ['module', 'main'],
    target: 'chrome120',
    minify: true,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
    absWorkingDir: PLUGIN,
    nodePaths: [path.join(HERE, 'node_modules')],
    alias: {
      setimmediate: path.join(HERE, 'src', 'set-immediate.js'),
      stream: path.join(HERE, 'src', 'no-node-stream.js'),
      canvas: path.join(HERE, 'src', 'no-node-stream.js'),
      '@napi-rs/canvas': path.join(HERE, 'src', 'no-node-stream.js')
    },
    plugins: sharedPlugins
  })

  // Prevent HTML parser prematurely ending inline <script> on literal `<!--` or `<script`.
  const js = result.outputFiles[0].text.replace(/<(!--|script)/gi, '\\x3C$1').trim()
  new vm.Script(js)
  if (/<\/script/i.test(js)) {
    throw new Error(`${item.id}: bundle contains closing </script tag`)
  }
  if (/\beval\s*\(|(?:\bnew\s+)?\bFunction\s*\(/.test(js)) {
    throw new Error(`${item.id}: bundle contains eval() or Function() which Orca CSP forbids`)
  }
  if (/\bnew Worker\s*\(/.test(js)) {
    throw new Error(`${item.id}: bundle contains new Worker() which Orca CSP forbids`)
  }

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${item.title}</title>
</head>
<body>
<script>${js}</script>
</body>
</html>
`
  const outPath = path.join(OUT_DIR, `${item.id}.html`)
  writeFileSync(outPath, html)
  const kb = (statSync(outPath).size / 1024).toFixed(1)
  console.log(`Built editor/${item.id}.html (${kb} KiB)`)

  for (const rawInput of Object.keys(result.metafile.inputs)) {
    const input = rawInput.replace(/^jszip-source:/, '')
    const at = input.lastIndexOf('node_modules/')
    if (at === -1) continue
    const name = /^(?:@[^/]+\/)?[^/]+/.exec(input.slice(at + 'node_modules/'.length))[0]
    const dir = path.resolve(PLUGIN, input.slice(0, at), 'node_modules', name)
    if (!packages.has(dir)) {
      packages.set(dir, { ...JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')), dir })
    }
  }
}

if (!filterFlag.length) {
  const licenceText = (pkg) => {
    const file = readdirSync(pkg.dir).find(entry => /^(licen[cs]e|copying)(\.|$)/i.test(entry))
    if (!file) return `License: ${pkg.license || 'See package metadata'}`
    return readFileSync(path.join(pkg.dir, file), 'utf8').replace(/\r\n/g, '\n').trim()
  }
  const sections = [...packages.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(pkg => `${pkg.name}@${pkg.version} (${pkg.license})\n${pkg.homepage ?? ''}\n\n${licenceText(pkg)}`)
  const header = `Omni Annotator (jackxu3111.omni-annotator) bundles the following third-party software inside editor/*.html:\n\n`
  writeFileSync(NOTICES, header + sections.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n')
  console.log(`Wrote THIRD_PARTY_NOTICES.txt (${packages.size} packages)`)
}
