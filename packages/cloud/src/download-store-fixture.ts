import { DEFAULT_DOWNLOAD_ORIGIN, downloadHeaders, r2Store } from "./download-store"

// A download store held in memory, served at its origin through `request` the way the public store serves it, headers
// and byte ranges included. Every write is appended to `writes`, which several stores may share to record one order.
export function memoryDownloadStore(name: string, origin: string, writes: string[] = []) {
  const objects = new Map<string, { body: Uint8Array; contentType: string; cacheControl: string }>()
  return {
    origin,
    objects,
    writes,
    find: async (key: string) => (objects.has(key) ? { url: `${origin}/${key}` } : undefined),
    write: async (key: string, body: Bun.BunFile | string) => {
      const headers = downloadHeaders(key)
      objects.set(key, {
        body: typeof body === "string" ? new TextEncoder().encode(body) : await body.bytes(),
        ...headers,
      })
      writes.push(`${name} ${key}`)
      return { url: `${origin}/${key}` }
    },
    delete: async (key: string) => {
      objects.delete(key)
    },
    list: async (prefix: string) =>
      [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, size: value.body.length })),
    request: async (url: string, init: RequestInit) => {
      const location = new URL(url)
      const object = location.origin === origin ? objects.get(location.pathname.slice(1)) : undefined
      if (!object) return new Response(null, { status: 404 })
      const headers = { "content-type": object.contentType, "cache-control": object.cacheControl }
      if (init.method === "HEAD") return new Response(null, { headers })
      const range = new Headers(init.headers).get("range")?.match(/^bytes=(\d+)-(\d+)$/)
      if (range)
        return new Response(object.body.slice(Number(range[1]), Number(range[2]) + 1), { status: 206, headers })
      return new Response(object.body, { headers })
    },
  }
}

export function text(store: ReturnType<typeof memoryDownloadStore>, key: string) {
  const object = store.objects.get(key)
  return object && new TextDecoder().decode(object.body)
}

// The real R2 store against a local server. With dropCacheControl the server keeps a PUT's bytes but not its
// Cache-Control, which is what the store's header check is there to catch.
export function fakeR2(options: { dropCacheControl?: boolean; putStatus?: number } = {}) {
  const objects = new Map<string, { body: Uint8Array; contentType: string | null; cacheControl: string | null }>()
  const requests: Array<{ method: string; path: string; search: URLSearchParams; headers: Headers }> = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      requests.push({ method: request.method, path: url.pathname, search: url.searchParams, headers: request.headers })
      // Path-style S3 under the bucket; everything else is the public origin.
      if (!url.pathname.startsWith("/fixture-bucket/")) {
        const object = objects.get(url.pathname.slice(1))
        if (!object) return new Response(null, { status: 404 })
        const headers = new Headers()
        if (object.contentType) headers.set("content-type", object.contentType)
        if (object.cacheControl) headers.set("cache-control", object.cacheControl)
        return new Response(request.method === "HEAD" ? null : object.body, { headers })
      }
      const key = url.pathname.slice("/fixture-bucket/".length)
      if (request.method === "HEAD") return new Response(null, { status: objects.has(key) ? 200 : 404 })
      if (request.method === "DELETE") {
        objects.delete(key)
        return new Response(null, { status: 204 })
      }
      if (options.putStatus) return new Response("<Error/>", { status: options.putStatus })
      objects.set(key, {
        body: new Uint8Array(await request.arrayBuffer()),
        contentType: request.headers.get("content-type"),
        cacheControl: options.dropCacheControl ? null : request.headers.get("cache-control"),
      })
      return new Response(null)
    },
  })
  const store = r2Store({
    accountId: "fixture-account",
    accessKeyId: "fixture-key",
    secretAccessKey: "fixture-secret",
    bucket: "fixture-bucket",
    origin: DEFAULT_DOWNLOAD_ORIGIN,
    endpoint: server.url.origin,
    request: (url, init) => fetch(new URL(`${new URL(url).pathname}${new URL(url).search}`, server.url), init),
  })
  return { store, objects, requests, [Symbol.asyncDispose]: () => server.stop(true) }
}
