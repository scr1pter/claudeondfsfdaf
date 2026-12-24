import { Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/unstable/http"

/**
 * An answer holds chats, files and settings, and a browser may write any answer to its cache on disk. "no-cache" only
 * says when a copy may be used again, so an answer that names nothing itself says "no-store".
 */
export const noStoreLayer = HttpRouter.middleware(
  (effect) =>
    Effect.map(effect, (response) =>
      response.headers["cache-control"]
        ? response
        : HttpServerResponse.setHeader(response, "cache-control", "no-store"),
    ),
  { global: true },
)
