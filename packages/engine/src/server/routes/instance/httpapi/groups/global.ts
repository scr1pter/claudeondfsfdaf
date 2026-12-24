import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { EventV2 } from "@vectordevai/core/event"
import { EventManifest } from "@/event-manifest"
import { InstanceDisposed } from "@/server/event"
import "@vectordevai/core/account"
import "@/server/event"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { ConfigLockedError, ConfigWithLocks } from "./config"
import { described } from "./metadata"

const GlobalHealth = Schema.Struct({
  healthy: Schema.Literal(true),
  version: Schema.String,
})

const SyncEventSchemas = EventManifest.Latest.values()
  .flatMap((definition) => {
    if (!definition.durable) return []
    return [
      Schema.Struct({
        type: Schema.Literal("sync"),
        id: EventV2.ID,
        syncEvent: Schema.Struct({
          type: Schema.Literal(EventV2.versionedType(definition.type, definition.durable.version)),
          id: EventV2.ID,
          seq: Schema.Finite,
          aggregateID: Schema.String,
          data: definition.data,
        }),
      }).annotate({ identifier: `SyncEvent.${definition.type}` }),
    ]
  })
  .toArray()

const GlobalEventSchema = Schema.Struct({
  directory: Schema.String,
  project: Schema.optional(Schema.String),
  workspace: Schema.optional(Schema.String),
  payload: Schema.Union([
    ...EventManifest.Latest.values()
      .map((definition) =>
        Schema.Struct({ id: EventV2.ID, type: Schema.Literal(definition.type), properties: definition.data }),
      )
      .toArray(),
    InstanceDisposed,
    ...SyncEventSchemas,
  ]),
}).annotate({ identifier: "GlobalEvent" })

export const GlobalUpgradeInput = Schema.Struct({
  target: Schema.optional(Schema.String),
})

const GlobalUpgradeResult = Schema.Union([
  Schema.Struct({
    success: Schema.Literal(true),
    version: Schema.String,
  }),
  Schema.Struct({
    success: Schema.Literal(false),
    error: Schema.String,
  }),
])

export const GlobalForgetInput = Schema.Struct({
  permission: Schema.Record(Schema.String, ConfigPermissionV1.Object),
})

const GlobalZdr = Schema.Struct({
  enabled: Schema.Boolean,
}).annotate({ identifier: "GlobalZdr" })

export const GlobalPaths = {
  health: "/global/health",
  event: "/global/event",
  config: "/global/config",
  forget: "/global/config/forget",
  zdr: "/global/zdr",
  dispose: "/global/dispose",
  upgrade: "/global/upgrade",
} as const

export const GlobalApi = HttpApi.make("global").add(
  HttpApiGroup.make("global")
    .add(
      HttpApiEndpoint.get("health", GlobalPaths.health, {
        success: described(GlobalHealth, "Health information"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.health",
          summary: "Get health",
          description: "Get health information about the Vector server.",
        }),
      ),
      HttpApiEndpoint.get("event", GlobalPaths.event, {
        success: GlobalEventSchema,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.event",
          summary: "Get global events",
          description: "Subscribe to global events from the Vector system using server-sent events.",
        }),
      ),
      HttpApiEndpoint.get("configGet", GlobalPaths.config, {
        success: described(ConfigWithLocks, "Get global config info"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.config.get",
          summary: "Get global configuration",
          description: "Retrieve the current global Vector configuration settings and preferences.",
        }),
      ),
      HttpApiEndpoint.patch("configUpdate", GlobalPaths.config, {
        // JSON has no value that says "back to the default", so the setting to put back is named here.
        query: { reset: Schema.optional(Schema.Literal("compaction.max_context")) },
        payload: ConfigV1.Info,
        success: described(ConfigWithLocks, "Successfully updated global config"),
        error: [HttpApiError.BadRequest, ConfigLockedError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.config.update",
          summary: "Update global configuration",
          description:
            "Update global Vector configuration settings and preferences. Under a company lock, a change to a key the company keeps fails with ConfigLocked; the parts of Vector Local the company leaves to you still change.",
        }),
      ),
      HttpApiEndpoint.post("configForget", GlobalPaths.forget, {
        payload: GlobalForgetInput,
        success: described(Schema.Boolean, "Whether the global config changed"),
        error: [HttpApiError.BadRequest, ConfigLockedError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.config.forget",
          summary: "Take back permission rules",
          description:
            "Take permission rules out of the global Vector configuration again, such as the ones an import of sign-ins added. A rule that says something else by now stays.",
        }),
      ),
      HttpApiEndpoint.get("zdr", GlobalPaths.zdr, {
        success: described(GlobalZdr, "Whether zero data retention is on for this computer"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.zdr",
          summary: "Get whether zero data retention is on",
          description:
            "Whether zero data retention is in effect on this computer, as `GET /zdr` reports it. It loads no project and lists no model, so a program can ask before every request it sends.",
        }),
      ),
      HttpApiEndpoint.post("dispose", GlobalPaths.dispose, {
        success: described(Schema.Boolean, "Global disposed"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.dispose",
          summary: "Dispose instance",
          description: "Clean up and dispose all Vector instances, releasing all resources.",
        }),
      ),
      HttpApiEndpoint.post("upgrade", GlobalPaths.upgrade, {
        payload: [HttpApiSchema.NoContent, GlobalUpgradeInput],
        success: described(GlobalUpgradeResult, "Upgrade result"),
        error: HttpApiError.BadRequest,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "global.upgrade",
          summary: "Upgrade vector",
          description: "Upgrade vector to the specified version or latest if not specified.",
        }),
      ),
    )
    .annotateMerge(OpenApi.annotations({ title: "global", description: "Global server routes." })),
)
