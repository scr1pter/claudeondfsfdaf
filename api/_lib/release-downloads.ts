import { ApiError } from "./http.js"
import {
  DOWNLOAD_MANIFEST_PATH,
  DOWNLOAD_ORIGIN,
  installerFromManifest,
  installerFor,
  parseDownloadManifestJson,
  type DownloadManifest,
} from "./downloads.js"

export type ReleaseRequest = (url: string, init: RequestInit) => Promise<Response>

export async function currentDownloadManifest(request: ReleaseRequest = fetch): Promise<DownloadManifest> {
  return parseDownloadManifestJson(
    await readReleaseObject(`${DOWNLOAD_ORIGIN}/${DOWNLOAD_MANIFEST_PATH}`, {
      maximum: 64_000,
      request,
      missing: new ApiError(503, "DOWNLOAD_MANIFEST_MISSING", "Vector's latest release is not available yet."),
      unavailable: new ApiError(503, "DOWNLOAD_MANIFEST_UNAVAILABLE", "Vector downloads are temporarily unavailable."),
      tooLarge: new ApiError(503, "DOWNLOAD_MANIFEST_INVALID", "Vector's release manifest is too large."),
    }),
  )
}

export async function currentInstaller(target: string | undefined) {
  installerFor(target)
  const manifest = await currentDownloadManifest()
  return { manifest, installer: installerFromManifest(manifest, target) }
}

// Release objects are public, so they are read over HTTPS with no token. The cache-buster and no-store skip any cached
// copy of a pointer that a release has just moved.
export async function readReleaseObject(
  url: string,
  input: { maximum: number; request: ReleaseRequest; missing: ApiError; unavailable: ApiError; tooLarge: ApiError },
) {
  const response = await input
    .request(`${url}?fresh=${Date.now()}`, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    })
    .catch(() => {
      throw input.unavailable
    })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    throw response.status === 404 ? input.missing : input.unavailable
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read().catch(() => {
        throw input.unavailable
      })
      if (part.done) return Buffer.concat(chunks).toString("utf8")
      size += part.value.byteLength
      if (size > input.maximum) throw input.tooLarge
      chunks.push(part.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
