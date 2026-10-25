import { CliRelease } from "../../packages/schema/src/cli-release.js"
import { Schema } from "effect"
import { DOWNLOAD_ORIGIN } from "./downloads.js"
import { ApiError } from "./http.js"
import { readReleaseObject, type ReleaseRequest } from "./release-downloads.js"

// The Vercel Blob store that CLIs before R2 accept archives from. The CLI release workflow keeps a copy there until the
// owner turns the bridge off, after which this copy stays at the last bridged release.
export const BRIDGE_ORIGIN = "https://42qryducihx01gl0.public.blob.vercel-storage.com"

export async function currentCliManifest(
  version: string,
  origin: typeof DOWNLOAD_ORIGIN | typeof BRIDGE_ORIGIN,
  request: ReleaseRequest = fetch,
) {
  const invalid = new ApiError(
    503,
    "CLI_RELEASE_INVALID",
    "Vector could not verify this CLI release. Please try again later.",
  )
  const text = await readReleaseObject(`${origin}/${CliRelease.manifestPath(version)}`, {
    maximum: CliRelease.MAX_MANIFEST_BYTES,
    request,
    missing: new ApiError(404, "CLI_RELEASE_NOT_FOUND", "This Vector CLI release is not available."),
    unavailable: new ApiError(503, "CLI_RELEASE_UNAVAILABLE", "Vector CLI downloads are temporarily unavailable."),
    tooLarge: invalid,
  })
  try {
    const manifest = CliRelease.decode(Schema.decodeUnknownSync(Schema.UnknownFromJsonString)(text), origin)
    if (Schema.is(CliRelease.Channel)(version) ? manifest.channel !== version : manifest.version !== version)
      throw new Error("Unexpected release identity")
    return manifest
  } catch {
    throw invalid
  }
}
