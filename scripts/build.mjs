/**
 * plugin-dev-workbench — 零依赖构建脚本。
 *
 * src/index.ts        → lib/index.js
 * src/client/index.ts → lib/client.js
 * src/selfevolution.ts → lib/selfevolution.js
 *
 * 策略：node ≥22.6（建议 24）原生 module.stripTypeScriptTypes —— AST 级类型擦除，
 * 不转译语法、不改语义、不会误伤三元冒号/对象冒号。无 typescript 依赖。
 *
 * 用法：npm run build（= node scripts/build.mjs）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')

const PAIRS = [
  ['src/index.ts', 'lib/index.js'],
  ['src/client/index.ts', 'lib/client.js'],
  ['src/selfevolution.ts', 'lib/selfevolution.js'],
  ['src/alerts.ts', 'lib/alerts.js'],
]

function build() {
  for (const [srcRel, outRel] of PAIRS) {
    const srcPath = join(ROOT, srcRel)
    const outPath = join(ROOT, outRel)
    if (!existsSync(srcPath)) {
      console.error('skip (no source):', srcRel)
      continue
    }
    mkdirSync(dirname(outPath), { recursive: true })
    const src = readFileSync(srcPath, 'utf8')
    const js = stripTypeScriptTypes(src, { mode: 'strip', sourceUrl: srcPath })
    writeFileSync(outPath, js, 'utf8')
    console.log(`built ${srcRel} -> ${outRel} (${src.length}B -> ${js.length}B)`)
  }
}

try {
  build()
} catch (err) {
  console.error('build failed:', err?.message ?? err)
  process.exit(1)
}
