import { register } from 'node:module'
register('./hooks.mjs', import.meta.url)

// Nuxt / h3 auto-import 的全域函式
globalThis.defineEventHandler = fn => fn
globalThis.readBody = async event => event.body
globalThis.createError = ({ statusCode, message }) => Object.assign(new Error(message), { statusCode })
globalThis.useRuntimeConfig = () => ({ openaiApiKey: process.env.OPENAI_API_KEY || 'test-key' })
