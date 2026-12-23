import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Permission } from "@/permission"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { ConflictError, PermissionNotFoundError } from "../errors"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware, WorkspaceRoutingQuery } from "../middleware/workspace-routing"
import { described } from "./metadata"

const root = "/permission"
const ReplyPayload = Schema.Struct(PermissionV1.ReplyBody.fields)
const ApprovedRule = Schema.Struct({ permission: Schema.String, pattern: Schema.String })

export const PermissionApi = HttpApi.make("permission")
  .add(
    HttpApiGroup.make("permission")
      .add(
        HttpApiEndpoint.get("list", root, {
          query: WorkspaceRoutingQuery,
          success: described(Schema.Array(PermissionV1.Request), "List of pending permissions"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "permission.list",
            summary: "List pending permissions",
            description: "Get all pending permission requests across all sessions.",
          }),
        ),
        HttpApiEndpoint.post("reply", `${root}/:requestID/reply`, {
          params: { requestID: PermissionV1.ID },
          query: WorkspaceRoutingQuery,
          payload: ReplyPayload,
          success: described(Schema.Boolean, "Permission processed successfully"),
          error: [HttpApiError.BadRequest, PermissionNotFoundError, ConflictError],
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "permission.reply",
            summary: "Respond to permission request",
            description: "Approve or deny a permission request from the AI assistant.",
          }),
        ),
        HttpApiEndpoint.get("approved", `${root}/approved`, {
          query: WorkspaceRoutingQuery,
          success: described(Schema.Array(PermissionV1.Rule), "This folder's Allow always answers"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "permission.approved.list",
            summary: "List Allow always answers",
            description:
              "The allow rules Allow always answers added for this folder since Vector started. A guest sees none.",
          }),
        ),
        HttpApiEndpoint.post("forget", `${root}/approved/forget`, {
          query: WorkspaceRoutingQuery,
          payload: ApprovedRule,
          success: described(Schema.Boolean, "Whether the folder had that answer"),
          error: [HttpApiError.BadRequest, HttpApiError.Forbidden],
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "permission.approved.forget",
            summary: "Forget an Allow always answer",
            description: "Forget this folder's Allow always answer for one permission and pattern, so it asks again.",
          }),
        ),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "permission",
          description: "Experimental HttpApi permission routes.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "vector experimental HttpApi",
      version: "0.0.1",
      description: "Experimental HttpApi surface for selected instance routes.",
    }),
  )
