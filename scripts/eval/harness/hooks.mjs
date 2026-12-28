// Node module hooks：讓 Nuxt server 程式碼能在純 Node 下執行
// - '#supabase/server' 轉到 stub
// - 無副檔名的相對 import 補 .ts
// - 任何位置的 '.../constants/categories' 指回專案檔（供 git 取出的舊版 baseline 使用）
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export async function resolve(spec, ctx, next) {
  if (spec === '#supabase/server') return { url: new URL('./stub-supabase.mjs', import.meta.url).href, shortCircuit: true }
  if (/(^|\/)constants\/categories$/.test(spec)) return { url: pathToFileURL(path.join(ROOT, 'constants/categories.ts')).href, shortCircuit: true }
  if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) {
    const u = new URL(spec + '.ts', ctx.parentURL)
    if (existsSync(fileURLToPath(u))) return { url: u.href, shortCircuit: true }
  }
  return next(spec, ctx)
}
