import { NamedError } from "@vectordevai/core/util/error"
import { ConfigErrorV1 } from "@vectordevai/core/v1/config/error"
import { Cause, Effect } from "effect"
import { HttpRouter, HttpServerError, HttpServerRespondable, HttpServerResponse } from "effect/unstable/http"
import { MODEL_SETUP_GUIDANCE } from "@/provider/setup"
import { isRecord } from "@/util/record"

// Keep typed HttpApi failures on their declared error path; this boundary only replaces defect-only empty 500s.
export const errorLayer = HttpRouter.middleware<{ handles: unknown }>()((effect) =>
  effect.pipe(
    Effect.catchCause((cause) => {
      const defect = cause.reasons.filter(Cause.isDieReason).find((reason) => {
        if (HttpServerResponse.isHttpServerResponse(reason.defect)) return false
        if (HttpServerError.isHttpServerError(reason.defect)) return false
        if (HttpServerRespondable.isRespondable(reason.defect)) return false
        return true
      })
      if (!defect) return Effect.failCause(cause)

      const error = defect.defect
      if (isRecord(error) && (error._tag === "ProviderNoProvidersError" || error._tag === "ProviderNoModelsError")) {
        return Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { _tag: "InvalidRequestError", kind: "model_setup", message: MODEL_SETUP_GUIDANCE },
            { status: 400 },
          ),
        )
      }
      if (
        ConfigErrorV1.JsonError.isInstance(error) ||
        ConfigErrorV1.InvalidError.isInstance(error) ||
        ConfigErrorV1.FrontmatterError.isInstance(error) ||
        ConfigErrorV1.DirectoryTypoError.isInstance(error)
      ) {
        return Effect.succeed(HttpServerResponse.jsonUnsafe(error.toObject(), { status: 400 }))
      }

      if (ConfigErrorV1.RemoteError.isInstance(error))
        return Effect.succeed(HttpServerResponse.jsonUnsafe(error.toObject(), { status: 500 }))

      const ref = `err_${crypto.randomUUID().slice(0, 8)}`
      const prettyCause = Cause.pretty(cause)
      const detail = error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : error
      console.error("[Vector server] unexpected request failure", { ref, error: detail, cause: prettyCause })

      return Effect.logError("failed", { ref, error, cause: prettyCause }).pipe(
        Effect.as(
          HttpServerResponse.jsonUnsafe(
            new NamedError.Unknown({
              message: "Unexpected server error. Check server logs for details.",
              ref,
            }).toObject(),
            { status: 500 },
          ),
        ),
      )
    }),
  ),
).layer
