import { list, put } from "@vercel/blob"

export const DEFAULT_DOWNLOAD_ORIGIN = "https://downloads.vectordev.ai"
export const LEGACY_BLOB_ORIGIN = "https://42qryducihx01gl0.public.blob.vercel-storage.com"

export type DownloadStore = {
  // The public origin objects are read back from.
  origin: string
  find: (key: string) => Promise<{ url: string } | undefined>
  // Headers come from downloadHeaders(key).
  write: (key: string, body: Bun.BunFile | string) => Promise<{ url: string }>
  // Public reads; tests inject it.
  request?: (url: string, init: RequestInit) => Promise<Response>
}

export type R2Store = DownloadStore & { delete: (key: string) => Promise<void> }
export type BlobStore = DownloadStore & { list: (prefix: string) => Promise<Array<{ key: string; size: number }>> }

const version = String.raw`(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?`
const file = String.raw`[A-Za-z0-9][A-Za-z0-9._-]*`
// Today's Blob headers for each download key. Anything not listed here, the model catalog included, is never written
// to download storage.
const downloadKeys = [
  {
    pattern: new RegExp(`^releases/vector-v${version}/(?:updater/)?(?!api\\.json$)${file}$`),
    maxAge: 2_592_000,
    mutable: false,
  },
  { pattern: new RegExp(`^releases/vector-downloads/${file}$`), maxAge: 60, mutable: true },
  { pattern: /^releases\/vector-(?:beta-)?updates\/latest(?:-[a-z0-9-]+)?\.yml$/, maxAge: 60, mutable: true },
  {
    pattern: new RegExp(`^releases/vector-(?:beta-)?updates/vector-desktop-${file}$`),
    maxAge: 31_536_000,
    mutable: false,
  },
  { pattern: /^releases\/vector-cli\/(?:latest|beta)\.json$/, maxAge: 60, mutable: true },
  { pattern: new RegExp(`^releases/vector-cli/v${version}/${file}$`), maxAge: 31_536_000, mutable: false },
  { pattern: new RegExp(`^releases/knowledge-pack-[1-9]\\d*/${file}$`), maxAge: 2_592_000, mutable: false },
  { pattern: /^releases\/vector-probe\/[A-Za-z0-9-]+\.txt$/, maxAge: 60, mutable: true },
]
const contentTypes = [
  [".json", "application/json"],
  [".yml", "text/yaml"],
  [".txt", "text/plain"],
  [".zip", "application/zip"],
  [".tar.gz", "application/gzip"],
] as const

// An https origin with no user, port, path, query or fragment; undefined or "" gives the default. The workflows read
// VECTOR_DOWNLOAD_ORIGIN with one trailing slash removed, so that slash names the same origin here.
export function downloadOrigin(value: string | undefined) {
  if (!value) return DEFAULT_DOWNLOAD_ORIGIN
  const origin = value.endsWith("/") ? value.slice(0, -1) : value
  if (
    !URL.canParse(origin) ||
    new URL(origin).protocol !== "https:" ||
    new URL(origin).port ||
    new URL(origin).origin !== origin
  )
    throw new Error(`A download origin must be https with no user, port, path, query or fragment: ${value}`)
  return origin
}

export function downloadHeaders(key: string) {
  const rule = downloadKeys.find((entry) => entry.pattern.test(key))
  if (!rule) throw new Error(`Not a download, so it is never written to download storage: ${key}`)
  return {
    contentType: contentTypes.find((entry) => key.endsWith(entry[0]))?.[1] ?? "application/octet-stream",
    cacheControl: `public, max-age=${rule.maxAge}`,
    mutable: rule.mutable,
  }
}

// Throws "<NAME> is required" naming each missing R2_* variable; origin from VECTOR_DOWNLOAD_ORIGIN.
export function r2StoreFromEnv(env: Record<string, string | undefined>) {
  const missing = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"].filter(
    (name) => !env[name],
  )
  if (missing.length) throw new Error(missing.map((name) => `${name} is required`).join("; "))
  return r2Store({
    accountId: env.R2_ACCOUNT_ID!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    bucket: env.R2_BUCKET!,
    origin: downloadOrigin(env.VECTOR_DOWNLOAD_ORIGIN),
  })
}

export function r2Store(input: {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  origin: string
  // Default https://<accountId>.r2.cloudflarestorage.com; tests pass a local server.
  endpoint?: string
  request?: DownloadStore["request"]
}) {
  if (downloadOrigin(input.origin) !== input.origin) throw new Error("An R2 store needs its public origin")
  const client = new Bun.S3Client({
    accessKeyId: input.accessKeyId,
    secretAccessKey: input.secretAccessKey,
    bucket: input.bucket,
    region: "auto",
    endpoint: input.endpoint ?? `https://${input.accountId}.r2.cloudflarestorage.com`,
  })
  const store: R2Store = {
    origin: input.origin,
    request: input.request,
    find: async (key) => ((await client.exists(key)) ? { url: `${input.origin}/${key}` } : undefined),
    write: async (key, body) => {
      const headers = downloadHeaders(key)
      // Bun's S3 client cannot send Cache-Control, so the two headers ride unsigned on a presigned PUT. The read-back
      // proves R2 kept them; if it ever stops, sign them rather than drop the check.
      const response = await fetch(client.presign(key, { method: "PUT", expiresIn: 3600 }), {
        method: "PUT",
        body,
        redirect: "error",
        headers: { "Content-Type": headers.contentType, "Cache-Control": headers.cacheControl },
      })
      await response.body?.cancel()
      if (!response.ok) throw new Error(`R2 refused ${key} with status ${response.status}`)
      await requireDownloadHeaders(store, key)
      return { url: `${input.origin}/${key}` }
    },
    delete: (key) => client.delete(key),
  }
  return store
}

// The Blob bridge serves builds and CLIs that only know Blob. Its origin is LEGACY_BLOB_ORIGIN.
export function blobBridgeStore(input: { token: string; request?: DownloadStore["request"] }) {
  const store: BlobStore = {
    origin: LEGACY_BLOB_ORIGIN,
    request: input.request,
    find: async (key) => {
      const blob = (await list({ prefix: key, limit: 10, token: input.token })).blobs.find(
        (item) => item.pathname === key,
      )
      return blob && { url: blobUrl(key, blob.url) }
    },
    list: (prefix) => listBlobs(input.token, prefix),
    write: async (key, body) => {
      const headers = downloadHeaders(key)
      const result = await put(key, body, {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: headers.mutable,
        cacheControlMaxAge: Number(headers.cacheControl.slice("public, max-age=".length)),
        contentType: headers.contentType,
        multipart: typeof body !== "string",
        token: input.token,
      })
      const url = blobUrl(key, result.url)
      await requireDownloadHeaders(store, key)
      return { url }
    },
  }
  return store
}

// Public reads skip every cache, as release verification needs the stored object.
export function readDownload(
  store: Pick<DownloadStore, "request">,
  url: string,
  init: { method?: "GET" | "HEAD"; headers?: Record<string, string>; signal?: AbortSignal } = {},
) {
  const location = new URL(url)
  location.searchParams.set("release-validation", `${Date.now()}`)
  return (store.request ?? fetch)(location.toString(), {
    method: init.method ?? "GET",
    signal: init.signal,
    redirect: "error",
    cache: "no-store",
    headers: { "Cache-Control": "no-cache", Pragma: "no-cache", ...init.headers },
  })
}

// The public copy must answer 200 with exactly downloadHeaders(key). Every write runs this after storing the bytes, so
// a failed check can leave the object behind: anything that reuses an existing object runs it again rather than trust
// that object's bytes alone.
export async function requireDownloadHeaders(store: DownloadStore, key: string) {
  const expected = downloadHeaders(key)
  const response = await readDownload(store, `${store.origin}/${key}`, { method: "HEAD" })
  await response.body?.cancel()
  if (
    response.status !== 200 ||
    response.headers.get("cache-control") !== expected.cacheControl ||
    response.headers.get("content-type") !== expected.contentType
  )
    throw new Error(`${store.origin === LEGACY_BLOB_ORIGIN ? "Blob" : "R2"} did not keep the headers for ${key}`)
}

export async function downloadDigest(stream: ReadableStream<Uint8Array>) {
  const sha256 = new Bun.CryptoHasher("sha256")
  const sha512 = new Bun.CryptoHasher("sha512")
  const reader = stream.getReader()
  let size = 0
  while (true) {
    const part = await reader.read()
    if (part.done) break
    size += part.value.byteLength
    sha256.update(part.value)
    sha512.update(part.value)
  }
  return { size, sha256: sha256.digest("hex"), sha512: sha512.digest("base64") }
}

async function listBlobs(
  token: string,
  prefix: string,
  cursor?: string,
): Promise<Array<{ key: string; size: number }>> {
  const page = await list({ prefix, cursor, limit: 1000, token })
  const blobs = page.blobs.map((blob) => {
    blobUrl(blob.pathname, blob.url)
    return { key: blob.pathname, size: blob.size }
  })
  return page.hasMore ? [...blobs, ...(await listBlobs(token, prefix, page.cursor))] : blobs
}

// put() and list() build URLs from the token's mixed-case store id while URL parsing lowercases the host, so compare
// the parsed form. A token for any other store fails here.
function blobUrl(key: string, url: string) {
  if (new URL(url).href !== `${LEGACY_BLOB_ORIGIN}/${key}`) throw new Error(`Blob answered ${url} for ${key}`)
  return `${LEGACY_BLOB_ORIGIN}/${key}`
}
