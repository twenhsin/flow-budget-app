#!/usr/bin/env node

/**
 * Filo 視覺防呆檢查腳本
 * 掃描 pages/ 與 components/ 內所有 .vue 檔案（含子資料夾），
 * 找出寫死的色碼（hex / rgba）與字級，並動態比對根目錄 tokens.json 給出建議 token。
 *
 * 規則來源：Skills/dev/design-system.md（第四節例外清單、第五節 SOP）
 * 用法：node Skills/dev/scan-hardcoded-values.js [--verbose]
 *   --verbose  一併列出被白名單排除的項目
 * 結束代碼：有違規時回傳 1，方便日後接 CI / pre-commit
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// package.json 為 "type": "module"，以 ESM 撰寫
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const SCAN_DIRS = ['components', 'pages']
const VERBOSE = process.argv.includes('--verbose')

// ─── 動態讀取 tokens.json ────────────────────────────────────────────────────

const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, 'tokens.json'), 'utf-8'))

// 攤平成 { 'semantic.color.accent': { value, type } }
function flatten(node, prefix, out) {
  for (const [key, child] of Object.entries(node)) {
    const p = prefix ? `${prefix}.${key}` : key
    if (child && typeof child === 'object' && 'value' in child) out[p] = child
    else if (child && typeof child === 'object') flatten(child, p, out)
  }
  return out
}
const flat = flatten(tokens, '', {})

// 解析 {color.orange.500} 這類參照（參照不含層級前綴，依 primitive → semantic 順序找）
function resolve(value, depth = 0) {
  const m = typeof value === 'string' && value.match(/^\{(.+)\}$/)
  if (!m || depth > 10) return value
  for (const layer of ['primitive', 'semantic', 'component']) {
    const hit = flat[`${layer}.${m[1]}`]
    if (hit) return resolve(hit.value, depth + 1)
  }
  return value
}

const normColor = v => v.replace(/\s+/g, '').toLowerCase()
  .replace(/^rgb\((\d+),(\d+),(\d+)\)$/, 'rgba($1,$2,$3,1)')
  .replace(/,(0?\.\d+|1|0)\)$/, (_, a) => `,${parseFloat(a)})`)

// 反查表：數值 → token 名稱（優先顯示 semantic）
const COLOR_MAP = {}
const FONT_SIZE_MAP = {}
const RADIUS_MAP = {}
const LAYER_RANK = { semantic: 0, component: 1, primitive: 2 }
const sortedEntries = Object.entries(flat).sort(([a], [b]) => LAYER_RANK[a.split('.')[0]] - LAYER_RANK[b.split('.')[0]])

for (const [name, t] of sortedEntries) {
  const v = resolve(t.value)
  if (typeof v !== 'string') continue
  const push = (map, key) => { (map[key] ||= []).includes(name) || map[key].push(name) }
  if (t.type === 'color') push(COLOR_MAP, normColor(v))
  if (t.type === 'fontSizes') push(FONT_SIZE_MAP, v.toLowerCase())
  if (t.type === 'dimension' && name.includes('radius')) push(RADIUS_MAP, v.toLowerCase())
}

// ─── 白名單（design-system.md 第四節） ──────────────────────────────────────

const WHITELIST = [
  {
    id: 'W1',
    reason: '動態光球 keyframes 色（限 layouts/default.vue）',
    test: ({ file, ctx, kind }) => kind !== 'font-size' && file === 'layouts/default.vue' && ctx.orb,
  },
  {
    id: 'W2',
    reason: 'hover / 背景淡色染 rgba(224,122,79, 0.08/0.1/0.15)',
    test: ({ value }) => ['rgba(224,122,79,0.08)', 'rgba(224,122,79,0.1)', 'rgba(224,122,79,0.15)'].includes(value),
  },
  {
    id: 'W3',
    reason: 'SVG fill 色碼（#E07A4F、#90C8A0）',
    test: ({ value, line }) => ['#e07a4f', '#90c8a0'].includes(value) && /fill\s*[=:]/i.test(line),
  },
  {
    id: 'W4',
    reason: '數據條底色 #e0ccba／比例條背景 #E8E0D8',
    test: ({ value }) => ['#e0ccba', '#e8e0d8'].includes(value),
  },
]

// ─── 掃描規則 ────────────────────────────────────────────────────────────────

const PATTERNS = [
  { kind: 'hex', regex: /(?<![&\w])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g, value: m => m[0].toLowerCase() },
  { kind: 'rgba', regex: /rgba?\([^)]*\)/g, value: m => normColor(m[0]) },
  { kind: 'font-size', regex: /font-size\s*:\s*([\d.]+(?:px|rem))/gi, value: m => m[1].toLowerCase() },
  { kind: 'font-size', regex: /fontSize\s*:\s*['"`]([\d.]+(?:px|rem))/g, value: m => m[1].toLowerCase() },
  { kind: 'font-size', regex: /\btext-\[([\d.]+(?:px|rem))\]/g, value: m => m[1].toLowerCase() },
  // SVG 屬性字級（無單位，視為 px）：<text font-size="8">
  { kind: 'font-size', regex: /\bfont-size="([\d.]+)(?:px)?"/g, value: m => `${m[1]}px` },
  { kind: 'radius', regex: /border-radius\s*:\s*([\d.]+px)(?:\s*;|\s*$)/gi, value: m => m[1].toLowerCase() },
]

function suggest(kind, value) {
  const map = kind === 'font-size' ? FONT_SIZE_MAP : kind === 'radius' ? RADIUS_MAP : COLOR_MAP
  const hits = map[value]
  if (hits) return { mapped: true, text: `改用 token：${hits.slice(0, 3).join('、')}` }
  return { mapped: false, text: 'tokens.json 無對應值（需收斂到既有 token，或先新增 token）' }
}

// ─── 掃描檔案 ────────────────────────────────────────────────────────────────

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return walk(p)
    return e.name.endsWith('.vue') ? [p] : []
  })
}

function scanFile(absPath) {
  const file = path.relative(ROOT, absPath)
  const lines = fs.readFileSync(absPath, 'utf-8').split('\n')
  const results = []

  // 追蹤 CSS 區塊上下文：是否位於光球相關區塊（@keyframes *orb*、@property --*、.orb* 選擇器）
  let depth = 0
  let orbDepth = -1
  let inBlockComment = false

  lines.forEach((rawLine, i) => {
    let line = rawLine
    if (inBlockComment) {
      const end = line.indexOf('*/')
      if (end === -1) return
      line = line.slice(end + 2)
      inBlockComment = false
    }
    line = line.replace(/\/\*.*?\*\//g, '').replace(/<!--.*?-->/g, '')
    const open = line.indexOf('/*')
    if (open !== -1) { line = line.slice(0, open); inBlockComment = true }
    if (/^\s*\/\//.test(line)) return

    if (orbDepth === -1 && /(@keyframes\s+\w*orb\w*|@property\s+--|\.orb[\w-]*)[^{]*\{/i.test(line)) orbDepth = depth
    const ctx = { orb: orbDepth !== -1 }

    for (const p of PATTERNS) {
      const regex = new RegExp(p.regex.source, p.regex.flags)
      let m
      while ((m = regex.exec(line)) !== null) {
        const value = p.value(m)
        const hit = { file, line: i + 1, kind: p.kind, raw: m[0], value, src: rawLine.trim() }
        const wl = WHITELIST.find(w => w.test({ ...hit, line: rawLine, ctx }))
        if (wl) hit.status = 'whitelisted', hit.note = `${wl.id} ${wl.reason}`
        else if (ctx.orb && p.kind !== 'font-size' && p.kind !== 'radius') hit.status = 'orb-dup', hit.note = '頁面自帶光球色（例外清單只允許 layouts/default.vue）'
        else if (p.kind === 'radius') {
          const s = suggest(p.kind, value)
          hit.status = s.mapped ? 'info-mapped' : 'info', hit.note = s.text
        }
        else {
          const s = suggest(p.kind, value)
          hit.status = 'violation', hit.mapped = s.mapped, hit.note = s.text
        }
        results.push(hit)
      }
    }

    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length
    if (orbDepth !== -1 && depth <= orbDepth) orbDepth = -1
  })

  return results
}

// ─── 主程式 ──────────────────────────────────────────────────────────────────

function main() {
  const files = SCAN_DIRS.flatMap(d => walk(path.join(ROOT, d))).sort()
  const all = files.flatMap(scanFile)

  const by = s => all.filter(h => h.status === s)
  const violations = by('violation')
  const orbDup = by('orb-dup')
  const whitelisted = by('whitelisted')
  const radiusInfo = by('info')

  console.log('╔══════════════════════════════════════════════════════════╗')
  console.log('║         Filo Hardcoded Value 掃描報告                    ║')
  console.log('╚══════════════════════════════════════════════════════════╝\n')
  console.log(`📁 掃描範圍：${SCAN_DIRS.map(d => d + '/').join('、')}（含子資料夾）`)
  console.log(`📄 掃描檔案：${files.length} 個 .vue`)
  console.log(`🎨 Token 來源：tokens.json（色彩 ${Object.keys(COLOR_MAP).length}／字級 ${Object.keys(FONT_SIZE_MAP).length}／圓角 ${Object.keys(RADIUS_MAP).length} 組數值）\n`)

  const printGroup = (title, hits) => {
    if (!hits.length) return
    console.log('─'.repeat(60))
    console.log(title)
    console.log('─'.repeat(60))
    const byFile = {}
    hits.forEach(h => (byFile[h.file] ||= []).push(h))
    for (const [file, list] of Object.entries(byFile)) {
      console.log(`\n📄 ${file}  (${list.length} 筆)`)
      list.forEach(h => {
        console.log(`  行 ${String(h.line).padEnd(4)} │ [${h.kind}] ${h.raw}`)
        console.log(`         │ 💡 ${h.note}`)
      })
    }
    console.log()
  }

  printGroup(`❌ 違規：寫死色碼／字級（${violations.length} 筆）`, violations)
  printGroup(`⚠️  需決策：頁面內重複實作的光球色（${orbDup.length} 筆）`, orbDup)
  printGroup(`ℹ️  提示：圓角不在 tokens.json（${radiusInfo.length} 筆，不計入違規）`, radiusInfo)
  if (VERBOSE) printGroup(`✅ 白名單排除（${whitelisted.length} 筆）`, whitelisted)

  console.log('─'.repeat(60))
  console.log('📊 統計')
  const kinds = { hex: 'Hex 色碼', rgba: 'RGBA 色碼', 'font-size': '字級' }
  for (const [k, label] of Object.entries(kinds)) {
    const list = violations.filter(h => h.kind === k)
    const mapped = list.filter(h => h.mapped).length
    console.log(`  ${label.padEnd(10)} ${String(list.length).padStart(4)} 筆（可直接換 token ${mapped}／無對應 ${list.length - mapped}）`)
  }
  console.log(`  光球重複     ${String(orbDup.length).padStart(4)} 筆`)
  const wlCount = {}
  whitelisted.forEach(h => { const id = h.note.split(' ')[0]; wlCount[id] = (wlCount[id] || 0) + 1 })
  console.log(`  白名單排除   ${String(whitelisted.length).padStart(4)} 筆 ${JSON.stringify(wlCount)}${VERBOSE ? '' : '（加 --verbose 檢視）'}`)

  if (!violations.length) console.log('\n✅ 未發現違規寫死值')
  process.exitCode = violations.length ? 1 : 0
}

main()
