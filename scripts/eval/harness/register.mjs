import { register } from 'node:module'
register('./hooks.mjs', import.meta.url)

// Nuxt / h3 auto-import 的全域函式
// 以 Object.assign 掛上，避免 nuxi typecheck 將其推斷為全域宣告而覆蓋 Nuxt 的型別
Object.assign(globalThis, {
  defineEventHandler: fn => fn,
  readBody: async event => event.body,
  createError: ({ statusCode, message }) => Object.assign(new Error(message), { statusCode }),
  useRuntimeConfig: () => ({ openaiApiKey: process.env.OPENAI_API_KEY || 'test-key' }),
})
