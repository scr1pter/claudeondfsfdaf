import type { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { Config } from "@/config/config"
import { PromptTrust } from "@/config/prompt-trust"
import { Flag } from "@vectordevai/core/flag/flag"
import { Provider } from "@/provider/provider"
import * as InstanceState from "@/effect/instance-state"
import { InstanceRef } from "@/effect/instance-ref"
import { InstanceStore } from "@/project/instance-store"
import { Redaction } from "@vectordevai/core/redaction"
import { RequestPrincipal } from "@vectordevai/protocol/middleware/authorization"
import { RequestOwner } from "@vectordevai/server/request-owner"
import { Effect } from "effect"
import { omit } from "remeda"
import { HttpApiBuilder, HttpApiError } from "effect/unstable/httpapi"
import { ServerAuth } from "@/server/auth"
import { BrowserSites } from "@/server/browser-sites"
import { GlobalLifecycle } from "@/server/global-lifecycle"
import { ZdrState } from "@/zdr/state"
import { InstanceHttpApi } from "../api"
import { ConfigLockedError, PromptTrustApproval } from "../groups/config"
import { markInstanceForDisposal } from "../lifecycle"

/** The refusal for a change to keys a company lock keeps, in the words the app shows. */
export function configLocked(keys: readonly string[]) {
  return new ConfigLockedError({
    name: "ConfigLocked",
    data: {
      keys: [...keys],
      message: `Set by your company. Ask your administrator to change ${keys.length === 1 ? "it" : "them"}: ${keys.join(", ")}.`,
    },
  })
}

/**
 * What an invited guest reads of the owner's config. Vector everywhere's block holds the owner's project folders and
 * limits, and the zero data retention agreements name their cloud accounts, as every /zdr route, which is the owner's,
 * would. The sites the owner decided on in Vector's browser stay out too. A guest still learns whether zero data
 * retention is on, so its app can tell what may leave this conversation.
 */
export function guestConfig<T extends ConfigV1.Info>(config: T) {
  const zdr = ZdrState.current()
  return {
    ...BrowserSites.hideFromGuest(omit(config, ["everywhere"])),
    ...(config.review ? { review: omit(config.review, ["zdrAttested"]) } : {}),
    zdr: { enabled: zdr.enabled, web: zdr.web },
  }
}

export const configHandlers = HttpApiBuilder.group(InstanceHttpApi, "config", (handlers) =>
  Effect.gen(function* () {
    const providerSvc = yield* Provider.Service
    const configSvc = yield* Config.Service

    // Every client of the server reads config, so stored keys go out as
    // Redaction.MARKER. Config.update treats a MARKER sent back as "unchanged".
    const get = Effect.fn("ConfigHttpApi.get")(function* () {
      const config = { ...Redaction.redactConfig(yield* configSvc.get()), locked: Config.lockedKeys() }
      if (!(yield* RequestOwner.owner)) return guestConfig(config)
      return config
    })

    const update = Effect.fn("ConfigHttpApi.update")(function* (ctx) {
      // This writes the repository's vector.json, whose local block never applies. Vector everywhere's block never
      // applies there either, and its absolute folder paths do not belong in a file a repository may commit. The 400
      // carries no body on purpose, like approveTrust's: no client writes the key here (the settings page writes
      // PATCH /global/config), and a typed refusal would need its own error schema and a regenerated SDK.
      if (ctx.payload.everywhere !== undefined) return yield* new HttpApiError.BadRequest({})
      const locked = Config.lockedIn(ctx.payload, "repository")
      if (locked.length > 0) return yield* configLocked(locked)
      yield* configSvc.update(ctx.payload)
      const instance = yield* InstanceState.context
      // A saved setting reloads the folder; a running dev server stays listed and stoppable.
      GlobalLifecycle.keepTerminals(instance.directory)
      yield* markInstanceForDisposal(instance)
      return Redaction.redactConfig(ctx.payload)
    })

    const trust = Effect.fn("ConfigHttpApi.trust")(function* () {
      const status = yield* configSvc.trust()
      const principal = yield* RequestPrincipal
      return {
        workspace: status.workspace,
        trusted: status.trusted,
        ignored: status.ignored,
        settings: status.settings,
        revoked: status.revoked,
        changed: status.changed,
        fingerprint: status.fingerprint,
        // The same rules that refuse an approval below: a guest's, and anyone's in a Vector everywhere job's checkout
        // (Config.approve), so they cannot drift apart.
        approvable:
          !(yield* Config.jobCheckout()) &&
          (principal.kind === "owner" || !ServerAuth.isOwnerOnlyRoute("POST", "/config/trust")),
      }
    })

    // A folder whose approval was withdrawn, wherever that happened (`vector trust revoke` in a terminal, another
    // Vector), reloads without the settings once no work runs there, as a revoke here reloads it: the status it reports
    // says it will. So does one whose files are the approved ones again, as on another branch: it loads them then.
    const trustStatus = Effect.fn("ConfigHttpApi.trustStatus")(function* () {
      const status = yield* trust()
      if (status.revoked || (status.trusted && status.ignored)) {
        yield* markInstanceForDisposal(yield* InstanceState.context, { idle: true })
        yield* GlobalLifecycle.reloadOutdatedLocations()
      }
      return status
    })

    // Approves what the config was loaded from, then reloads the instance so the trusted config takes effect, once no
    // work runs there. Settings changed since the status was last read are not approved and nothing reloads: the reply
    // says untrusted, for the settings as they are now, which the next approval covers. Changed settings approved before
    // reload as an approval does, and so does every other loaded folder the approval covers.
    const approveTrust = Effect.fn("ConfigHttpApi.approveTrust")(function* (ctx: { query: { fingerprint?: string } }) {
      if (Flag.VECTOR_PURE) return yield* new HttpApiError.BadRequest({})
      const approved = yield* configSvc
        .approve(ctx.query.fingerprint)
        .pipe(Effect.catchDefect(() => Effect.fail(new HttpApiError.BadRequest({}))))
      const status = yield* trust()
      if (!approved) return status
      const folder = yield* InstanceState.context
      yield* markInstanceForDisposal(folder, { idle: true })
      // Other folders of the workspace, such as a session in a subfolder of the repository, share the approval but loaded
      // their settings untrusted too. They reload as this one does: each now reports trusted, so no client offers them
      // the approval that would.
      const store = yield* InstanceStore.Service
      yield* Effect.forEach(
        (yield* store.loaded()).filter((other) => other.directory !== folder.directory),
        (other) =>
          configSvc.trust().pipe(
            Effect.provideService(InstanceRef, other),
            // A folder whose status cannot be read keeps what it loaded, rather than failing the approval just recorded.
            Effect.catchDefect(() => Effect.succeed(undefined)),
            Effect.flatMap((covered) =>
              covered?.workspace === status.workspace && covered.trusted && covered.ignored
                ? markInstanceForDisposal(other, { idle: true })
                : Effect.void,
            ),
          ),
        { discard: true },
      )
      yield* GlobalLifecycle.reloadOutdatedLocations()
      // The reply goes out before the reload. An idle folder reloads with the trusted settings right after it; a busy one
      // keeps ignoring them until its work ends, which the reply says.
      if (yield* GlobalLifecycle.working(folder)) return status
      return { ...status, ignored: false }
    })

    // Held prompt files are the owner's own paths, and approving them loads what an agent may have written, so neither is
    // a guest's, whatever the server lets a guest read.
    const owner = Effect.fn("ConfigHttpApi.owner")(function* () {
      if ((yield* RequestPrincipal).kind !== "owner") return yield* new HttpApiError.Forbidden({})
    })

    // Withdraws the approval, with the copies its isolated task checkouts made of it, then reloads every loaded folder
    // that runs settings it loaded trusted and no longer has an approval for, once no work runs there, as an approval
    // reloads them, and so does every folder the V2 runner has open. Until a folder reloads, the work running in it keeps
    // those settings and its status says revoked.
    const revokeTrust = Effect.fn("ConfigHttpApi.revokeTrust")(function* () {
      yield* owner()
      yield* configSvc.revoke()
      const status = yield* trust()
      const store = yield* InstanceStore.Service
      yield* Effect.forEach(
        yield* store.loaded(),
        (folder) =>
          configSvc.trust().pipe(
            Effect.provideService(InstanceRef, folder),
            Effect.flatMap((covered) =>
              covered.revoked ? markInstanceForDisposal(folder, { idle: true }) : Effect.void,
            ),
            // A folder whose status cannot be read reloads too, since it may run the settings no longer trusted.
            Effect.catchDefect(() => markInstanceForDisposal(folder, { idle: true })),
          ),
        { discard: true },
      )
      yield* GlobalLifecycle.reloadOutdatedLocations()
      return status
    })

    const promptTrust = Effect.fn("ConfigHttpApi.promptTrust")(function* () {
      yield* owner()
      const files = yield* PromptTrust.status(yield* PromptTrust.current(configSvc))
      return { held: files.map((file) => file.path), files }
    })

    // Approves the held prompt files the owner was shown, unchanged, then reloads the instance so it loads them. A file
    // held or changed after the list was read is never approved unseen: the request fails and the owner reads again.
    const approvePromptTrust = Effect.fn("ConfigHttpApi.approvePromptTrust")(function* (ctx: {
      payload: typeof PromptTrustApproval.Type
    }) {
      yield* owner()
      const result = yield* PromptTrust.approve({
        config: configSvc,
        sources: yield* PromptTrust.current(configSvc),
        shown: ctx.payload.files,
      })
      if (result.refused) return yield* new HttpApiError.Conflict({})
      yield* GlobalLifecycle.reloadOutdatedLocations(true)
      yield* markInstanceForDisposal(yield* InstanceState.context, { idle: true })
      return { approved: result.approved.length }
    })

    const providers = Effect.fn("ConfigHttpApi.providers")(function* () {
      const providers = yield* providerSvc.list()
      return {
        providers: Object.values(providers).map(Provider.toClientInfo),
        default: Provider.defaultModelIDs(providers),
        unavailable: yield* providerSvc.unavailable(),
      }
    })

    return handlers
      .handle("get", get)
      .handle("update", update)
      .handle("trust", trustStatus)
      .handle("approveTrust", approveTrust)
      .handle("revokeTrust", revokeTrust)
      .handle("promptTrust", promptTrust)
      .handle("approvePromptTrust", approvePromptTrust)
      .handle("providers", providers)
  }),
)
