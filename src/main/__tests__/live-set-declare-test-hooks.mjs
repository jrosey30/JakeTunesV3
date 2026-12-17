// Node module hooks for live-set-declare.test.ts: the renderer's imports carry
// no extension (vite adds it), so a relative import resolves to its .ts here too.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier, context.parentURL)
    const path = fileURLToPath(url)
    if (!existsSync(path) && existsSync(`${path}.ts`)) return next(`${url.href}.ts`, context)
  }
  return next(specifier, context)
}
