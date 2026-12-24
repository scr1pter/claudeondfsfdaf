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
      // The config says the sites the owner decided on in Vector's browser once, those of imported sign-ins among them.
      // They are not for a guest.
      const hidden = (yield* RequestOwner.owner) ? SiteRules.single : SiteRules.names
      // Request headers and body come from config and can carry keys.
      return yield* response(
        AgentV2.Service.use((agent) => agent.all()).pipe(
          Effect.map((agents) =>
            agents.map((item) => ({
              ...item,
              request: Redaction.redact(item.request),
              permissions: item.permissions.filter((rule) => !hidden(rule.action, rule.resource)),
            })),
          ),
        ),
      )
    }),
  ),
)
