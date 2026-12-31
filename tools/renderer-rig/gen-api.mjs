// gen-api.mjs — read the REAL preload (src/preload/index.ts) and the renderer's own
// declaration of window.electronAPI (src/renderer/types.ts) and write api-surface.json:
// every method the real preload exposes, how it talks to main (invoke / send / on),
// and a type-shaped default answer for it.
//
// Nothing is written into the worktree. Run:
//   node gen-api.mjs            (uses the worktree's own `typescript`)
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const WORKTREE = process.env.JT_WORKTREE || join(here, '..', '..')   // the repo this rig lives in
const require = createRequire(join(WORKTREE, 'package.json'))
const ts = require('typescript')

// ── 1. The preload: name → kind + channel ─────────────────────────────────────
const preloadPath = join(WORKTREE, 'src/preload/index.ts')
const preloadText = readFileSync(preloadPath, 'utf-8')
const sf = ts.createSourceFile('preload.ts', preloadText, ts.ScriptTarget.Latest, true)
let apiObject = null
const findApi = (node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText() === 'electronAPI' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) apiObject = node.initializer
  if (!apiObject) ts.forEachChild(node, findApi)
}
findApi(sf)
if (!apiObject) throw new Error('electronAPI object literal not found in the preload')

const methods = {}
function collect(objLit, prefix) {
  for (const prop of objLit.properties) {
    if (!ts.isPropertyAssignment(prop) && !ts.isMethodDeclaration(prop)) continue
    const name = prefix + prop.name.getText()
    const fn = ts.isPropertyAssignment(prop) ? prop.initializer : prop
    // a namespace (recordShop: { resolve: ... }): its members are the methods
    if (ts.isObjectLiteralExpression(fn)) { collect(fn, name + '.'); continue }
    const calls = []
    const walk = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.getText() === 'ipcRenderer') {
        const m = n.expression.name.getText()
        const a0 = n.arguments[0]
        calls.push({ m, channel: a0 && (ts.isStringLiteral(a0) || ts.isNoSubstitutionTemplateLiteral(a0)) ? a0.text : null })
      }
      ts.forEachChild(n, walk)
    }
    walk(fn)
    const has = (m) => calls.find((c) => c.m === m)
    let kind = 'special'
    let channel = null
    const listens = has('on') ?? has('once')
    if (listens) { kind = 'on'; channel = listens.channel }
    else if (has('invoke')) { kind = 'invoke'; channel = has('invoke').channel }
    else if (has('sendSync')) { kind = 'sync'; channel = has('sendSync').channel }
    else if (has('send')) { kind = 'send'; channel = has('send').channel }
    const params = (fn.parameters ?? []).map((p) => p.name.getText())
    let cbIndex = -1
    if (kind === 'on') {
      cbIndex = (fn.parameters ?? []).findIndex((p) => (p.type && (ts.isFunctionTypeNode(p.type))) || /^(callback|cb|handler|listener|fn)$/.test(p.name.getText()))
      if (cbIndex < 0) cbIndex = params.length - 1
    }
    methods[name] = { kind, channel, params, ...(kind === 'on' ? { cbIndex } : {}), line: sf.getLineAndCharacterOfPosition(prop.getStart()).line + 1 }
  }
}
collect(apiObject, '')

// ── 2. The renderer's declaration: a default answer shaped like the return type ──
const typesPath = join(WORKTREE, 'src/renderer/types.ts')
const program = ts.createProgram([typesPath], {
  target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true, types: ['node'],
})
const checker = program.getTypeChecker()
const typesSf = program.getSourceFile(typesPath)
let apiDecl = null
const findDecl = (node) => {
  if (ts.isPropertySignature(node) && node.name.getText() === 'electronAPI' && node.parent && ts.isInterfaceDeclaration(node.parent) && node.parent.name.getText() === 'Window') apiDecl = node
  if (!apiDecl) ts.forEachChild(node, findDecl)
}
findDecl(typesSf)
if (!apiDecl) throw new Error('Window.electronAPI not found in types.ts')

const F = ts.TypeFlags
const UNDEF = { $undef: true }
function defaultFor(t, depth = 0) {
  if (depth > 7) return null
  if (t.flags & (F.Any | F.Unknown)) return null
  if (t.flags & (F.Void | F.Undefined | F.Never)) return UNDEF
  if (t.flags & F.Null) return null
  if (t.flags & F.BooleanLiteral) return checker.typeToString(t) === 'true'
  if (t.flags & F.Boolean) return false
  if (t.isNumberLiteral?.()) return t.value
  if (t.flags & F.NumberLike) return 0
  if (t.isStringLiteral?.()) return t.value
  if (t.flags & F.StringLike) return ''
  if (t.flags & F.BigIntLike) return 0
  if (t.isUnion?.()) {
    const parts = t.types
    if (parts.some((p) => p.flags & F.Null)) return null
    const rest = parts.filter((p) => !(p.flags & (F.Undefined | F.Void)))
    if (rest.length === 0) return UNDEF
    if (rest.every((p) => p.flags & F.BooleanLiteral)) return false
    // a result union: prefer the member that says ok: false
    const notOk = rest.find((p) => {
      const ok = p.getProperty?.('ok')
      if (!ok) return false
      const ot = checker.getTypeOfSymbol(ok)
      return (ot.flags & F.BooleanLiteral) && checker.typeToString(ot) === 'false'
    })
    return defaultFor(notOk ?? rest[0], depth + 1)
  }
  if (t.isIntersection?.()) {
    const out = {}
    for (const p of t.types) { const d = defaultFor(p, depth + 1); if (d && typeof d === 'object' && !Array.isArray(d) && d !== UNDEF) Object.assign(out, d) }
    return out
  }
  if (t.flags & F.Object) {
    if (checker.isTupleType(t)) return checker.getTypeArguments(t).map((a) => { const d = defaultFor(a, depth + 1); return d === UNDEF ? null : d })
    if (checker.isArrayType(t)) return []
    const sym = t.getSymbol?.()
    const symName = sym?.getName?.()
    if (symName === 'Promise') return defaultFor(checker.getAwaitedType(t) ?? t, depth + 1)
    if (symName && /^(Uint8Array|ArrayBuffer|Buffer|Date|Map|Set|Blob|File)$/.test(symName)) return null
    if (t.getCallSignatures().length) return { $fn: true }
    const props = t.getProperties()
    if (!props.length) return {}
    const out = {}
    for (const p of props) {
      if (p.flags & ts.SymbolFlags.Optional) continue
      const pt = checker.getTypeOfSymbol(p)
      const d = defaultFor(pt, depth + 1)
      if (d !== UNDEF) out[p.getName()] = d
    }
    return out
  }
  return null
}

const apiType = checker.getTypeAtLocation(apiDecl)
const declared = new Set()
function declare(type, prefix) {
  for (const p of type.getProperties()) {
    const name = prefix + p.getName()
    const pt = checker.getNonNullableType(checker.getTypeOfSymbol(p))
    const sig = pt.getCallSignatures()[0]
    if (!sig) { if (pt.getProperties().length) declare(pt, name + '.'); continue }
    declared.add(name)
    const ret = sig.getReturnType()
    const isPromise = ret.getSymbol?.()?.getName?.() === 'Promise'
    const awaited = isPromise ? (checker.getAwaitedType(ret) ?? ret) : ret
    const d = defaultFor(awaited)
    if (!methods[name]) methods[name] = { kind: 'declared-only', channel: null, params: [] }
    methods[name].returnType = checker.typeToString(ret, undefined, ts.TypeFormatFlags.NoTruncation).slice(0, 400)
    methods[name].promise = isPromise
    if (d === UNDEF) methods[name].defaultUndefined = true
    else methods[name].default = d
  }
}
declare(apiType, '')
for (const [name, m] of Object.entries(methods)) {
  if (m.kind !== 'declared-only' && !declared.has(name)) m.undeclared = true
}

let head = ''
try { head = execFileSync('git', ['-C', WORKTREE, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf-8' }).trim() } catch { /* fine */ }
const out = { generatedFrom: `${WORKTREE} @ ${head}`, generatedAt: new Date().toISOString(), count: Object.keys(methods).length, methods }
mkdirSync(join(here, '.out'), { recursive: true })
writeFileSync(join(here, '.out', 'api-surface.json'), JSON.stringify(out, null, 1))
const kinds = {}
for (const m of Object.values(methods)) kinds[m.kind] = (kinds[m.kind] ?? 0) + 1
console.log(`api-surface.json: ${out.count} methods`, kinds)
console.log('undeclared in types.ts:', Object.entries(methods).filter(([, m]) => m.undeclared).map(([n]) => n).join(', ') || '(none)')
console.log('declared but not in preload:', Object.entries(methods).filter(([, m]) => m.kind === 'declared-only').map(([n]) => n).join(', ') || '(none)')
console.log('special (no ipcRenderer call):', Object.entries(methods).filter(([, m]) => m.kind === 'special').map(([n]) => n).join(', ') || '(none)')
