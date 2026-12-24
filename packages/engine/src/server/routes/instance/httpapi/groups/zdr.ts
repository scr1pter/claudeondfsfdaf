import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { ROUTE_REFUSALS } from "@vectordevai/core/review/privacy"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware, WorkspaceRoutingQuery } from "../middleware/workspace-routing"
import { described } from "./metadata"

// Zero data retention for this computer: the policy in effect, what each model would do under it, and the owner's
// changes to it. Every route is the server owner's (packages/server/src/auth.ts). The policy is the process's, read
// from the user's own config files (ZdrState), never a repository's; the directory only says which repository's
// providers the model list is read for.

const root = "/zdr"

/** One agreement, as the `zdr.attested` list of the user config holds it. */
export const ZdrAttestation = Schema.Struct({
  /** The provider ID the agreement covers, such as anthropic or google-vertex. */
  id: Schema.String,
  /** Who processes the data, such as Anthropic or Google Cloud. */
  operator: Schema.String,
  /** The project, resource or account the agreement covers. Required for Google Vertex and Azure. */
  project: Schema.optional(Schema.String),
  region: Schema.optional(Schema.Literals(["eu", "us"])),
  /** The agreement also covers OpenAI's 24-hour prompt cache. */
  extendedCache: Schema.optional(Schema.Boolean),
  verify: Schema.optional(Schema.Literals(["attest", "api"])),
  /** The day the agreement was added, such as 2026-12-04. */
  attestedAt: Schema.optional(Schema.String),
}).annotate({ identifier: "ZdrAttestation" })

export const ZdrModel = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  name: Schema.String,
  /** "ready": it can be used. "needs-agreement": an agreement would let it. "not-available": nothing can. */
  status: Schema.Literals(["ready", "needs-agreement", "not-available"]),
  refusal: Schema.optional(Schema.Literals(ROUTE_REFUSALS)),
  /**
   * The ID of the agreement that makes it Ready, or, for a server on your network, the host an agreement must name:
   * an agreement with the provider never covers one.
   */
  agreement: Schema.optional(Schema.String),
  /** A word or two for the row, such as "Free model" or "Needs your agreement". */
  short: Schema.optional(Schema.String),
  /** Why it is refused, following "zero data retention is on, and". */
  why: Schema.optional(Schema.String),
  /** What to do next. */
  fix: Schema.optional(Schema.String),
}).annotate({ identifier: "ZdrModel" })

export const ZdrStatus = Schema.Struct({
  enabled: Schema.Boolean,
  web: Schema.Boolean,
  attested: Schema.Array(ZdrAttestation),
  /** On because VECTOR_ZDR is set, whatever the config says. */
  forced: Schema.Boolean,
  /** The company's policy locks `zdr`: nothing here can change it. */
  locked: Schema.Boolean,
  /** What a change to the config files would loosen, which waits for the owner to confirm or discard it. */
  held: Schema.Array(Schema.String),
  /** What in the `zdr` block Vector could not read, which applies nothing. */
  problems: Schema.Array(Schema.String),
  /** Config files Vector could not read or parse, which keep the last confirmed policy. */
  unreadable: Schema.Array(Schema.String),
  /** Agreements the review settings list (`review.zdrAttested`) that `zdr.attested` does not, for copying here. */
  legacy: Schema.Array(ZdrAttestation),
  /** What code reviews run under: their privacy and agreements, raised to zero data retention while it is on. */
  review: Schema.Struct({
    privacy: Schema.Literals(["standard", "zdr"]),
    attested: Schema.Array(Schema.Union([Schema.String, ZdrAttestation])),
  }),
  /** Every model the providers list, decided under the agreements in effect, whether or not it is on. */
  models: Schema.Array(ZdrModel),
  /** The network log (GET /local/egress), which lists every request Vector decides while it is on. */
  log: Schema.Struct({
    directory: Schema.String,
    retain_days: Schema.Finite,
    /** Why it is kept in memory only, when Vector could not write it to disk. */
    problem: Schema.optional(Schema.String),
  }),
}).annotate({ identifier: "ZdrStatus" })

export const ZdrUpdatePayload = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  web: Schema.optional(Schema.Boolean),
  /** The owner confirmed a change that loosens zero data retention. */
  confirm: Schema.optional(Schema.Boolean),
})

export const ZdrAttestationsPayload = Schema.Struct({
  attestations: Schema.Array(ZdrAttestation).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  /** The owner confirmed adding them, which loosens zero data retention. */
  confirm: Schema.optional(Schema.Boolean),
})

export const ZdrConfirmPayload = Schema.Struct({
  /** The held changes the owner saw (`held`), which must still be what the config holds. */
  changes: Schema.Array(Schema.String),
})

export class ZdrApiError extends Schema.ErrorClass<ZdrApiError>("ZdrError")(
  {
    name: Schema.Literal("ZdrError"),
    data: Schema.Struct({
      /**
       * "agent": a Vector an agent started cannot loosen it. "invalid": an agreement Vector cannot read.
       * "unreadable": a config file Vector cannot read, which it must not write over.
       */
      code: Schema.Literals(["agent", "invalid", "unreadable"]),
      message: Schema.String,
    }),
  },
  { httpApiStatus: 400 },
) {}

/** A change that would loosen zero data retention, sent without `confirm`, or a confirm for changes no longer held. */
export class ZdrConfirmError extends Schema.ErrorClass<ZdrConfirmError>("ZdrConfirmError")(
  {
    name: Schema.Literal("ZdrConfirmError"),
    data: Schema.Struct({
      message: Schema.String,
      /** What the change would loosen, or what the config holds now, for the owner's dialog. */
      changes: Schema.Array(Schema.String),
    }),
  },
  { httpApiStatus: 409 },
) {}

/** The company's policy locks `zdr`. */
export class ZdrLockedError extends Schema.ErrorClass<ZdrLockedError>("ZdrLockedError")(
  {
    name: Schema.Literal("ZdrLockedError"),
    data: Schema.Struct({ message: Schema.String }),
  },
  { httpApiStatus: 403 },
) {}

const errors = [ZdrApiError, ZdrConfirmError, ZdrLockedError]

export const ZdrApi = HttpApi.make("zdr")
  .add(
    HttpApiGroup.make("zdr")
      .add(
        HttpApiEndpoint.get("get", root, {
          query: WorkspaceRoutingQuery,
          success: described(ZdrStatus, "Zero data retention in effect, and what each model would do under it"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.get",
            summary: "Get zero data retention",
            description:
              "Zero data retention as it applies on this computer: on or off, whether the agent may use the web, your agreements, a change to your config that waits for you, a company lock, and every model with whether it is Ready and, if not, why. The models are decided the same way while it is off, so you can see what it would keep.",
          }),
        ),
        HttpApiEndpoint.put("update", root, {
          query: WorkspaceRoutingQuery,
          payload: ZdrUpdatePayload,
          success: described(ZdrStatus, "Zero data retention after the change"),
          error: errors,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.update",
            summary: "Change zero data retention",
            description:
              "Turn zero data retention on or off, or let the agent use the web, in your user config. A change that makes it stricter applies at once. One that loosens it (turning it off, or turning web on) fails with ZdrConfirmError and the list of what it loosens, unless the request says `confirm: true`, which an owner's app sends only after asking. A Vector an agent started cannot loosen it, and a company lock refuses every change.",
          }),
        ),
        HttpApiEndpoint.post("addAttestations", `${root}/attestations`, {
          query: WorkspaceRoutingQuery,
          payload: ZdrAttestationsPayload,
          success: described(ZdrStatus, "Zero data retention with the agreements added"),
          error: errors,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.attestations.add",
            summary: "Add agreements",
            description:
              "Add zero data retention agreements to your user config. An agreement is your own statement that the provider agreed not to keep your data; Vector cannot check it. One without `attestedAt` is recorded with today's date. Adding one loosens zero data retention, so the request needs `confirm: true`.",
          }),
        ),
        HttpApiEndpoint.delete("removeAttestation", `${root}/attestations/:id`, {
          params: { id: Schema.String },
          query: WorkspaceRoutingQuery,
          success: described(ZdrStatus, "Zero data retention without the provider's agreements"),
          error: errors,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.attestations.remove",
            summary: "Remove agreements",
            description:
              "Remove every agreement for a provider ID from your user config. This makes zero data retention stricter, so it applies at once.",
          }),
        ),
        HttpApiEndpoint.post("confirm", `${root}/confirm`, {
          query: WorkspaceRoutingQuery,
          payload: ZdrConfirmPayload,
          success: described(ZdrStatus, "Zero data retention with the held change applied"),
          error: errors,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.confirm",
            summary: "Confirm the held change",
            description:
              "Apply the change your config holds, which loosens zero data retention. `changes` must list what the owner saw (`held`); if the config holds something else now, it fails with ZdrConfirmError and the current list. A Vector an agent started cannot confirm.",
          }),
        ),
        HttpApiEndpoint.post("discard", `${root}/discard`, {
          query: WorkspaceRoutingQuery,
          success: described(ZdrStatus, "Zero data retention with the held change dropped"),
          error: errors,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "zdr.discard",
            summary: "Discard the held change",
            description:
              "Drop the change your config holds: the settings in effect are written back into your user config.",
          }),
        ),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "zdr",
          description:
            "Zero data retention: send model requests only to providers you have an agreement with, and refuse the rest before anything is sent.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "vector HttpApi",
      version: "0.0.1",
      description: "Effect HttpApi surface for instance routes.",
    }),
  )
