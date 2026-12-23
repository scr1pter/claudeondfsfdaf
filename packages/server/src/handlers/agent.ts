import { AgentV2 } from "@vectordevai/core/agent"
import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { Redaction } from "@vectordevai/core/redaction"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { response } from "../location"
import { RequestOwner } from "../request-owner"

export const AgentHandler = HttpApiBuilder.group(Api, "server.agent", (handlers) =>
  handlers.handle("agent.list", () =>
    Effect.gen(function* () {
      const owner = yield* RequestOwner.owner
      // Request headers and body come from config and can carry keys. The sites the owner decided on in Vector's
      // browser, those of imported sign-ins among them, are not for a guest.
      return yield* response(
        AgentV2.Service.use((agent) => agent.all()).pipe(
          Effect.map((agents) =>
            agents.map((item) => ({
              ...item,
              request: Redaction.redact(item.request),
              permissions: owner
                ? item.permissions
                : item.permissions.filter((rule) => !SiteRules.names(rule.action, rule.resource)),
            })),
          ),
        ),
      )
    }),
  ),
)
