#!/usr/bin/env node
// Dependency-free contract check (docs/06-upgrade-plan.md R3):
//  1. every canonical/*.schema.json parses, declares 2020-12 and a unique $id
//  2. every $ref (schemas and bff.openapi.yaml) resolves, including JSON pointers
//  3. label enums agree with x-labels and with the Go / Python copies
//  4. the web snapshot fixtures and gateway response fixtures carry the required keys (and valid enum / type
//     values) of their schema — the fixtures are the first contract test.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(pkgDir, '..', '..')
const canonicalDir = join(pkgDir, 'canonical')
const DRAFT = 'https://json-schema.org/draft/2020-12/schema'

const errors = []
const fail = (msg) => errors.push(msg)
const rel = (p) => relative(repoRoot, p)

// 1. Load schemas ------------------------------------------------------------
const byId = new Map() // $id -> { file, schema }
const byFile = new Map() // absolute path -> $id
for (const name of readdirSync(canonicalDir).filter((f) => f.endsWith('.schema.json')).sort()) {
  const file = join(canonicalDir, name)
  let schema
  try {
    schema = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`${rel(file)}: invalid JSON: ${e.message}`)
    continue
  }
  if (schema.$schema !== DRAFT) fail(`${rel(file)}: $schema must be ${DRAFT}`)
  if (typeof schema.$id !== 'string' || !schema.$id) {
    fail(`${rel(file)}: missing $id`)
    continue
  }
  if (!schema.$id.endsWith('/' + name)) fail(`${rel(file)}: $id should end with /${name}`)
  if (byId.has(schema.$id)) fail(`${rel(file)}: duplicate $id ${schema.$id} (also ${rel(byId.get(schema.$id).file)})`)
  byId.set(schema.$id, { file, schema })
  byFile.set(file, schema.$id)
}

// 2. $ref resolution ---------------------------------------------------------
function pointer(doc, fragment) {
  if (!fragment || fragment === '#') return doc
  if (!fragment.startsWith('#/')) return undefined
  let node = doc
  for (const raw of fragment.slice(2).split('/')) {
    const key = decodeURIComponent(raw).replaceAll('~1', '/').replaceAll('~0', '~')
    if (node === null || typeof node !== 'object' || !(key in node)) return undefined
    node = node[key]
  }
  return node
}

/** Resolve ref against baseId; returns { schema, id } or undefined. */
function resolveRef(ref, baseId) {
  const url = new URL(ref, baseId)
  const hash = url.hash
  url.hash = ''
  const target = byId.get(url.href)
  if (!target) return undefined
  const schema = pointer(target.schema, hash)
  return schema === undefined ? undefined : { schema, id: url.href }
}

function* refs(node, path = '#') {
  if (Array.isArray(node)) {
    for (const [i, v] of node.entries()) yield* refs(v, `${path}/${i}`)
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') yield { ref: v, path }
      else yield* refs(v, `${path}/${k}`)
    }
  }
}

let refCount = 0
for (const [id, { file, schema }] of byId) {
  for (const { ref, path } of refs(schema)) {
    refCount++
    if (!resolveRef(ref, id)) fail(`${rel(file)} ${path}: unresolved $ref "${ref}"`)
  }
}

// OpenAPI: no YAML parser on purpose; scan $ref values textually.
const openapiFile = join(pkgDir, 'bff.openapi.yaml')
if (existsSync(openapiFile)) {
  const text = readFileSync(openapiFile, 'utf8')
  const schemaNames = new Set()
  const block = text.split(/^components:\s*$/m)[1] ?? ''
  const schemasBlock = block.split(/^ {2}schemas:\s*$/m)[1] ?? ''
  for (const m of schemasBlock.matchAll(/^ {4}([A-Za-z0-9_]+):/gm)) schemaNames.add(m[1])
  const sections = {}
  for (const section of ['parameters', 'responses', 'securitySchemes']) {
    const part = block.split(new RegExp(`^ {2}${section}:\\s*$`, 'm'))[1] ?? ''
    sections[section] = new Set([...part.split(/^ {2}\S/m)[0].matchAll(/^ {4}([A-Za-z0-9_]+):/gm)].map((m) => m[1]))
  }
  for (const m of text.matchAll(/\$ref:\s*['"]?([^'"\s}]+)['"]?/g)) {
    refCount++
    const ref = m[1]
    if (ref.startsWith('#/components/')) {
      const [, , kind, name] = ref.split('/')
      const known = kind === 'schemas' ? schemaNames : sections[kind]
      if (!known?.has(name)) fail(`bff.openapi.yaml: unresolved $ref "${ref}"`)
    } else {
      const [path, frag = ''] = ref.split('#')
      const id = byFile.get(resolve(pkgDir, path))
      if (!id || !resolveRef(frag ? `#${frag}` : '#', id)) fail(`bff.openapi.yaml: unresolved $ref "${ref}"`)
    }
  }
} else {
  fail('bff.openapi.yaml missing')
}

// 3. Labels ------------------------------------------------------------------
const labelsId = [...byId.keys()].find((id) => id.endsWith('/labels.schema.json'))
const crossCopies = [
  'services/gateway/internal/domain/labels.go',
  'services/py/common/src/horsemoon_common/enums.py',
]
  .map((p) => join(repoRoot, p))
  .filter(existsSync)
  .map((p) => ({ p, text: readFileSync(p, 'utf8') }))
let labelCount = 0
if (labelsId) {
  const defs = byId.get(labelsId).schema.$defs ?? {}
  for (const [name, def] of Object.entries(defs)) {
    if (!def['x-labels']) continue
    const keys = Object.keys(def['x-labels'])
    const labels = Object.values(def['x-labels'])
    if (JSON.stringify(keys) !== JSON.stringify(def.enum)) fail(`labels.${name}: enum and x-labels keys differ`)
    const labelDef = defs[`${name}Label`]
    if (!labelDef || JSON.stringify(labelDef.enum) !== JSON.stringify(labels)) fail(`labels.${name}Label: must list x-labels values in order`)
    for (const [key, label] of Object.entries(def['x-labels'])) {
      labelCount++
      for (const { p, text } of crossCopies) {
        if (!text.includes(`"${key}"`) || !text.includes(`"${label}"`)) fail(`${rel(p)}: missing ${name} ${key} / "${label}"`)
      }
    }
  }
} else {
  fail('canonical/labels.schema.json missing')
}

// 4. Fixtures ----------------------------------------------------------------
/** Merge required keys and properties of a schema and its allOf $refs. */
function flatten(schema, id, seen = new Set()) {
  const out = { required: new Set(schema.required ?? []), properties: {} }
  for (const part of schema.allOf ?? []) {
    const r = part.$ref ? resolveRef(part.$ref, id) : { schema: part, id }
    if (!r || seen.has(part.$ref)) continue
    seen.add(part.$ref)
    const sub = flatten(r.schema, r.id, seen)
    sub.required.forEach((k) => out.required.add(k))
    Object.assign(out.properties, Object.fromEntries(Object.entries(sub.properties)))
  }
  for (const [k, v] of Object.entries(schema.properties ?? {})) out.properties[k] = { schema: v, id }
  return out
}

function deref(schema, id) {
  let cur = { schema, id }
  for (let i = 0; cur && cur.schema?.$ref && i < 10; i++) cur = resolveRef(cur.schema.$ref, cur.id)
  return cur
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)
const typeOk = (want, v) => {
  const t = typeOf(v)
  return [want].flat().some((w) => w === t || (w === 'number' && t === 'integer'))
}

const fixtures = [
  { file: 'apps/web/src/data/stocks.json', schema: 'stock-view' },
  { file: 'apps/web/src/data/sectors.json', schema: 'sector-wave' },
  { file: 'apps/web/src/data/news.json', schema: 'news-item' },
  // gateway responses: {data, meta} envelopes, a single one or an array of them
  { file: 'packages/contracts/fixtures/gateway/stock-view.json', schema: 'stock-view', envelope: true },
  { file: 'packages/contracts/fixtures/gateway/bars-columnar.json', schema: 'bars-columnar', envelope: true },
]
let itemCount = 0

function checkItem(item, where, schemaName) {
  const id = [...byId.keys()].find((k) => k.endsWith(`/${schemaName}.schema.json`))
  if (!id) return fail(`${schemaName}.schema.json missing`)
  const { required, properties } = flatten(byId.get(id).schema, id)
  itemCount++
  for (const key of required) if (!(key in item)) fail(`${where}: missing required "${key}" (${schemaName})`)
  for (const [key, value] of Object.entries(item)) {
    const prop = properties[key] && deref(properties[key].schema, properties[key].id)
    if (!prop) continue
    const s = prop.schema
    if (s.type && !typeOk(s.type, value)) fail(`${where}.${key}: expected ${[s.type].flat().join('|')}, got ${typeOf(value)}`)
    if (s.enum && !s.enum.includes(value)) fail(`${where}.${key}: ${JSON.stringify(value)} not in ${schemaName} enum`)
  }
}

for (const fx of fixtures) {
  const file = join(repoRoot, fx.file)
  if (!existsSync(file)) {
    fail(`${fx.file}: fixture missing`)
    continue
  }
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  const items = Array.isArray(parsed) ? parsed : fx.envelope ? [parsed] : []
  if (items.length === 0) {
    fail(`${fx.file}: expected a non-empty array`)
    continue
  }
  items.forEach((item, i) => {
    const where = `${fx.file}[${i}${item?.symbol ? ` ${item.symbol}` : item?.name ? ` ${item.name}` : ''}]`
    if (!fx.envelope) return checkItem(item, where, fx.schema)
    if (!item?.data || !item?.meta) return fail(`${where}: expected {data, meta}`)
    checkItem(item.data, `${where}.data`, fx.schema)
    checkItem(item.meta, `${where}.meta`, 'meta')
    if (fx.schema === 'bars-columnar') {
      const lens = ['t', 'o', 'h', 'l', 'c', 'v'].map((k) => item.data[k]?.length)
      if (new Set(lens).size > 1) fail(`${where}.data: column lengths differ (${lens})`)
    }
  })
}

// 5. model params ------------------------------------------------------------
const modelParams = join(pkgDir, 'model-params.yaml')
if (!existsSync(modelParams)) {
  fail('model-params.yaml: missing')
} else {
  const text = readFileSync(modelParams, 'utf8')
  for (const key of ['base', 'bo', 'dd', 'ftd', 'liq', 'sl', 'verdict', 'weights', 'flow', 'rrg']) {
    if (!new RegExp(`^${key}:`, 'm').test(text)) fail(`model-params.yaml: missing "${key}:"`)
  }
}

// Report ---------------------------------------------------------------------
if (errors.length) {
  console.error(`contracts check FAILED (${errors.length} problem${errors.length > 1 ? 's' : ''}):`)
  for (const e of errors) console.error('  ✗ ' + e)
  process.exit(1)
}
console.log(
  `contracts check OK: ${byId.size} schemas, ${refCount} $refs resolved, ${labelCount} labels cross-checked, ` +
    `${itemCount} fixture items valid (${fixtures.map((f) => f.file.split('/').pop()).join(', ')})`,
)
