import { SessionID } from "@/session/schema"
import { Artifact } from "@vectordevai/schema/artifact"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { ApiNotFoundError } from "../errors"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware, WorkspaceRoutingQueryFields } from "../middleware/workspace-routing"
import { described } from "./metadata"

export const ArtifactListQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  sessionID: Schema.optional(SessionID),
})

export const ArtifactPaths = {
  list: "/artifact",
} as const

export const ArtifactApi = HttpApi.make("artifact").add(
  HttpApiGroup.make("artifact")
    .add(
      HttpApiEndpoint.get("list", ArtifactPaths.list, {
        query: ArtifactListQuery,
        success: described(Artifact.List, "Artifacts"),
        error: ApiNotFoundError,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "artifact.list",
          summary: "List artifacts",
          description:
            "List the pages, documents, diagrams, reports and screenshots made in one session, or in the most recently updated sessions of this directory. Never carries file contents or images.",
        }),
      ),
    )
    .annotateMerge(
      OpenApi.annotations({
        title: "artifact",
        description: "What sessions made that a person can look at.",
      }),
    )
    .middleware(InstanceContextMiddleware)
    .middleware(WorkspaceRoutingMiddleware)
    .middleware(Authorization),
)
