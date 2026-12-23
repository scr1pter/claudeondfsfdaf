import { Schema } from "effect"
import { HttpApi } from "effect/unstable/httpapi"
import { EventV2 } from "@vectordevai/core/event"
import { EventManifest } from "@/event-manifest"
import { Credential } from "@vectordevai/core/credential"
import { Integration } from "@vectordevai/core/integration"
import { SkillV2 } from "@vectordevai/core/skill"
import { InstanceDisposed } from "@/server/event"
import { Question } from "@/question"
import { ArtifactApi } from "./groups/artifact"
import { ConfigApi } from "./groups/config"
import { ComputerApi } from "./groups/computer"
import { ControlApi } from "./groups/control"
import { ControlPlaneApi } from "./groups/control-plane"
import { EventApi } from "./groups/event"
import { ExperimentalApi, UnattendedShellApi, UnattendedWorktreeApi } from "./groups/experimental"
import { FileApi } from "./groups/file"
import { InstanceApi } from "./groups/instance"
import { LocalApi } from "./groups/local"
import { McpApi } from "./groups/mcp"
import { MemoryApi } from "./groups/memory"
import { PermissionApi } from "./groups/permission"
import { ProjectApi } from "./groups/project"
import { ProjectCopyApi } from "./groups/project-copy"
import { ProviderApi } from "./groups/provider"
import { PtyApi, PtyConnectApi } from "./groups/pty"
import { QuestionApi } from "./groups/question"
import { ReviewApi } from "./groups/review"
import { ReviewMemoryControlApi } from "./groups/review-memory"
import { SessionApi } from "./groups/session"
import { SyncApi } from "./groups/sync"
import { TuiApi } from "./groups/tui"
import { WorkspaceApi } from "./groups/workspace"
import { ZdrApi } from "./groups/zdr"
import { makeApi } from "@vectordevai/protocol/api"
import { makeEventSchema } from "@vectordevai/protocol/groups/event"
import { LocationMiddleware } from "@vectordevai/server/location"
import { SessionLocationMiddleware } from "@vectordevai/server/middleware/session-location"
import { GlobalApi } from "./groups/global"
import { TeamsApi } from "./groups/teams"
import { ConnectApi } from "./groups/connect"
import { Authorization } from "./middleware/authorization"
import { SchemaErrorMiddleware } from "./middleware/schema-error"

const EventSchema = Schema.Union([
  ...EventManifest.Latest.values()
    .map((definition) =>
      Schema.Struct({
        id: EventV2.ID,
        type: Schema.Literal(definition.type),
        properties: definition.data,
      }).annotate({ identifier: `Event.${definition.type}` }),
    )
    .toArray(),
  InstanceDisposed,
]).annotate({ identifier: "Event" })

// What GET /api/event sends from this engine: the latest version of every event it publishes, as ServerApi documents
// them. Picked from the manifest's list rather than read from Latest's map, so each entry keeps its own schema type.
export const ServerEventSchema = makeEventSchema(
  EventManifest.Definitions.filter((definition) => EventManifest.Latest.get(definition.type) === definition),
)

export const ServerApi = makeApi({
  definitions: EventManifest.Latest.values().toArray(),
  locationMiddleware: LocationMiddleware,
  sessionLocationMiddleware: SessionLocationMiddleware,
})

export const RootHttpApi = HttpApi.make("vector-root")
  .addHttpApi(ControlApi)
  .addHttpApi(ControlPlaneApi)
  .addHttpApi(GlobalApi)
  .addHttpApi(TeamsApi)
  .middleware(SchemaErrorMiddleware)
  .middleware(Authorization)

export const InstanceHttpApi = HttpApi.make("vector-instance")
  .addHttpApi(ArtifactApi)
  .addHttpApi(ComputerApi)
  .addHttpApi(ConfigApi)
  .addHttpApi(ExperimentalApi)
  .addHttpApi(UnattendedWorktreeApi)
  .addHttpApi(UnattendedShellApi)
  .addHttpApi(FileApi)
  .addHttpApi(InstanceApi)
  .addHttpApi(LocalApi)
  .addHttpApi(McpApi)
  .addHttpApi(MemoryApi)
  .addHttpApi(ConnectApi)
  .addHttpApi(ProjectApi)
  .addHttpApi(ProjectCopyApi)
  .addHttpApi(PtyApi)
  .addHttpApi(QuestionApi)
  .addHttpApi(ReviewApi)
  .addHttpApi(ReviewMemoryControlApi)
  .addHttpApi(PermissionApi)
  .addHttpApi(ProviderApi)
  .addHttpApi(SessionApi)
  .addHttpApi(SyncApi)
  .addHttpApi(TuiApi)
  .addHttpApi(WorkspaceApi)
  .addHttpApi(ZdrApi)
  .middleware(SchemaErrorMiddleware)

export const VectorHttpApi = HttpApi.make("vector")
  .addHttpApi(RootHttpApi)
  .addHttpApi(EventApi)
  .addHttpApi(InstanceHttpApi)
  .addHttpApi(ServerApi)
  .addHttpApi(PtyConnectApi)
  .annotate(HttpApi.AdditionalSchemas, [
    EventSchema,
    Question.Replied,
    Question.Rejected,
    Credential.Value,
    Integration.Inputs,
    Integration.Method,
    Integration.Ref,
    SkillV2.Source,
  ])

export type RootHttpApiType = typeof RootHttpApi
export type InstanceHttpApiType = typeof InstanceHttpApi
