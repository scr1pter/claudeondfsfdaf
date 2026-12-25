import { readFileSync, renameSync } from "node:fs"
import { readdir, readFile, rm, stat } from "node:fs/promises"
import { join } from "node:path"

const EMPTY_STORE_MAX_BYTES = 128
const DRAFT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const DRAFT_KEEP_RECENT = 100

type StoreKind = "draft" | "workspace"
type StoreCandidate = {
  name: string
  path: string
  kind: StoreKind
  modified: number
  empty: boolean
}

export async function cleanupStoreFiles(userDataPath: string, now = Date.now()) {
  const entries = await readdir(userDataPath, { withFileTypes: true }).catch(() => [])
  const candidates = (
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const kind = storeKind(entry.name)
          if (!kind) return

          const file = join(userDataPath, entry.name)
          const stats = await stat(file).catch(() => undefined)
          if (!stats?.isFile()) return

          return {
            name: entry.name,
            path: file,
            kind,
            modified: stats.mtimeMs,
            empty: await isEmptyStore(file, stats.size),
          }
        }),
    )
  ).filter((candidate) => !!candidate)

  const stale = new Set<StoreCandidate>()
  for (const candidate of candidates) {
    if (candidate.empty) stale.add(candidate)
    if (candidate.kind === "draft" && now - candidate.modified > DRAFT_RETENTION_MS) stale.add(candidate)
  }

  candidates
    .filter((candidate) => candidate.kind === "draft" && !candidate.empty)
    .sort((a, b) => b.modified - a.modified)
    .slice(DRAFT_KEEP_RECENT)
    .forEach((candidate) => stale.add(candidate))

  const deleted = await Promise.all(
    [...stale].map(async (candidate) => {
      await rm(candidate.path, { force: true })
      return candidate.name
    }),
  )

  return { scanned: candidates.length, deleted }
}

export async function deleteStoreFileIfEmpty(userDataPath: string, name: string) {
  if (!storeKind(name)) return false

  const file = join(userDataPath, name)
  const stats = await stat(file).catch(() => undefined)
  if (!stats?.isFile()) return false
  if (!(await isEmptyStore(file, stats.size))) return false

  await rm(file, { force: true })
  return true
}

/**
 * Moves each of these stores that cannot be read out of the way and answers with their names. Reading one throws, which
 * would end the start of the app before it has a window. The file stays beside, since it can hold a person's sign-in.
 */
export function setAsideDamagedStores(userDataPath: string, names: readonly string[], now = Date.now()) {
  return names.filter((name) => {
    const file = join(userDataPath, name)
    if (readable(file)) return false
    renameSync(file, `${file}.damaged-${now}`)
    return true
  })
}

/** A file that is not there reads as an empty store. */
function readable(file: string) {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"))
    return !!value && typeof value === "object" && !Array.isArray(value)
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT"
  }
}

// Earlier builds stored an activation key and a salted device hash here. Vector
// no longer uses them, so drop them from existing installs. Best effort only.
export async function removeLegacyAccessFiles(userDataPath: string) {
  await Promise.all(
    ["vector-license.json", "vector-license.json.tmp", "vector-license-config.json"].map((name) =>
      rm(join(userDataPath, name), { force: true }).catch(() => undefined),
    ),
  )
}

function storeKind(name: string): StoreKind | undefined {
  if (/^vector\.draft\..+\.dat$/.test(name)) return "draft"
  if (/^vector\.workspace\..+\.dat$/.test(name)) return "workspace"
}

async function isEmptyStore(file: string, size: number) {
  if (size > EMPTY_STORE_MAX_BYTES) return false

  const raw = await readFile(file, "utf8").catch(() => undefined)
  if (raw === undefined) return false
  if (raw.trim() === "") return true

  try {
    const parsed = JSON.parse(raw) as unknown
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && Object.keys(parsed).length === 0
  } catch {
    return false
  }
}
