// Shared helpers for the Signature registries (build plan 1.5). Pure: no Solid, no DOM, no app context.
import type { VxsKey } from "../i18n"

export type { VxsKey }
/** A VxsIcon name (packages/ui/src/signature/icons.ts). Typed loosely here so the registries stay free of the UI package. */
export type Glyph = string

const ID = /^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/

/** Throws when an id is not lower-case kebab or dotted (`more-view`, `session.new`). */
export function assertId(kind: string, id: string) {
  if (!ID.test(id)) throw new Error(`${kind}: bad id "${id}" (lower-case letters, digits, "-" and ".")`)
}

/** Sorted by `order` (missing = last), then by id, so file load order never matters. */
export function byOrder<T extends { id: string; order?: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.id.localeCompare(b.id))
}

/** Checks ids and uniqueness, then sorts. Every registry's `create*` goes through this. */
export function collect<T extends { id: string; order?: number }>(kind: string, items: readonly T[]): T[] {
  const seen = new Set<string>()
  for (const item of items) {
    assertId(kind, item.id)
    if (seen.has(item.id)) throw new Error(`${kind}: "${item.id}" is defined twice`)
    seen.add(item.id)
  }
  return byOrder(items)
}

/**
 * The default export of every module `import.meta.glob` found. A file may export one definition or a list of them;
 * a file with no default export is a mistake and throws, naming the file.
 */
export function fromModules<T>(kind: string, modules: Record<string, { default?: T | T[] }>): T[] {
  return Object.entries(modules)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([path, mod]) => {
      if (mod.default === undefined) throw new Error(`${kind}: ${path} has no default export`)
      return Array.isArray(mod.default) ? mod.default : [mod.default]
    })
}
