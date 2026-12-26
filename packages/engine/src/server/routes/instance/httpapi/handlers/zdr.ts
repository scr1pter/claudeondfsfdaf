import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { omit } from "remeda"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { mergeReviewConfig } from "@vectordevai/core/review/config"
import { projectProblem, readZdrAttestation, regionProblem } from "@vectordevai/core/review/privacy"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { Config } from "@/config/config"
import { Provider } from "@/provider/provider"
import { ReviewRoutes } from "@/review/route"
import { ZdrState } from "@/zdr/state"
import { InstanceHttpApi } from "../api"
import {
  ZdrApiError,
  ZdrConfirmError,
  ZdrLockedError,
  type ZdrAttestationsPayload,
  type ZdrUpdatePayload,
} from "../groups/zdr"

const LOCKED = "Your organization manages these settings."
const CONFIRM = "This loosens zero data retention. Confirm it to apply it."
const CHANGED = "The change your config holds is different now. Look at it again before you confirm it."

export const zdrHandlers = HttpApiBuilder.group(InstanceHttpApi, "zdr", (handlers) =>
  Effect.gen(function* () {
    const config = yield* Config.Service
    const provider = yield* Provider.Service

    // The status the settings tab shows. The models are decided as admission decides them, also while zero data
    // retention is off, so the tab can say what turning it on would keep.
    const status = Effect.fn("ZdrHttpApi.status")(function* () {
      const state = ZdrState.status()
      const global = (yield* config.getGlobal()).review
      const review = mergeReviewConfig({ surface: "local", ...(global ? { global } : {}) }).config
      const policy = ReviewRoutes.policyOf(review)
      const covered = new Set(state.policy.attested.map((entry) => JSON.stringify(omit(entry, ["attestedAt"]))))
      const routes = provider.zdrRoutes ? yield* provider.zdrRoutes() : []
      const problem = Egress.logProblem()
      return {
        enabled: state.policy.enabled,
        web: state.policy.web,
        attested: [...state.policy.attested],
        forced: state.forced,
        locked: locked(),
        held: [...state.held],
        problems: [...state.problems],
        unreadable: [...state.unreadable],
        // One that covers nothing, or names no project where one is checked, is not offered for copying: recording it is
        // refused (addAttestations). The review settings' own warning says what to add.
        legacy: (review.zdrAttested ?? []).flatMap((entry) =>
          typeof entry === "string" ||
          covered.has(JSON.stringify(omit(entry, ["attestedAt"]))) ||
          regionProblem(entry) !== undefined ||
          projectProblem(entry) !== undefined
            ? []
            : [entry],
        ),
        review: { privacy: policy.privacy, attested: [...policy.attested] },
        models: routes.map((route) => ({
          providerID: route.providerID,
          modelID: route.modelID,
          name: route.name,
          status: !route.refusal
            ? ("ready" as const)
            : ZdrCopy.AGREEMENT.has(route.refusal)
              ? ("needs-agreement" as const)
              : ("not-available" as const),
          ...(route.agreement ? { agreement: route.agreement } : {}),
          ...(route.refusal
            ? {
                refusal: route.refusal,
                short: ZdrCopy.short(route.refusal),
                why: ZdrCopy.why(route.refusal, route.context),
                fix: ZdrCopy.COPY[route.refusal].fix,
              }
            : {}),
        })),
        log: { ...Config.localLog(), ...(problem ? { problem } : {}) },
      }
    })

    // What ZdrState.change answered, as the routes answer it. Writing the user's config by hand leaves the config
    // service's copy behind, so it reads the files again.
    const settle = Effect.fn("ZdrHttpApi.settle")(function* (outcome: ReturnType<typeof ZdrState.change>) {
      if ("confirm" in outcome)
        return yield* new ZdrConfirmError({
          name: "ZdrConfirmError",
          data: { message: CONFIRM, changes: [...outcome.confirm] },
        })
      if ("refused" in outcome) return yield* failure(outcome.code, outcome.refused)
      yield* config.invalidate()
      return yield* status()
    })

    const get = Effect.fn("ZdrHttpApi.get")(function* () {
      return yield* status()
    })

    const update = Effect.fn("ZdrHttpApi.update")(function* (ctx: { payload: typeof ZdrUpdatePayload.Type }) {
      yield* unlocked()
      const payload = ctx.payload
      return yield* settle(
        ZdrState.change(
          () => ({
            ...(payload.enabled === undefined ? {} : { enabled: payload.enabled }),
            ...(payload.web === undefined ? {} : { web: payload.web }),
          }),
          payload.confirm === true,
        ),
      )
    })

    // An agreement is the owner's own statement, which Vector cannot check: it is read as the config file's are, and
    // one without the day it was added is recorded with today's.
    const addAttestations = Effect.fn("ZdrHttpApi.addAttestations")(function* (ctx: {
      payload: typeof ZdrAttestationsPayload.Type
    }) {
      yield* unlocked()
      // The day it is where the engine runs, which is the owner's computer.
      const today = new Date().toLocaleDateString("en-CA")
      const read = ctx.payload.attestations.map((entry) =>
        readZdrAttestation({ ...entry, attestedAt: entry.attestedAt ?? today }),
      )
      const problem = read.find((item) => !("attestation" in item))
      if (problem && "problem" in problem)
        return yield* failure(
          "invalid",
          `The agreement${problem.id === undefined ? "" : ` with ${problem.id}`} ${problem.problem}, so nothing was added.`,
        )
      const added = read.flatMap((item) => ("attestation" in item ? [item.attestation] : []))
      const useless = added.find((entry) => regionProblem(entry) !== undefined)
      if (useless)
        return yield* failure(
          "invalid",
          `The agreement with ${useless.id} ${regionProblem(useless)}. Nothing was added. If it covers every region you use, add it without the region.`,
        )
      // An agreement already recorded, on any day, keeps the day it was first added and is not added again.
      const key = (entry: (typeof added)[number]) => JSON.stringify(omit(entry, ["attestedAt"]))
      return yield* settle(
        ZdrState.change(
          (base) => ({
            attested: [
              ...[...base.attested, ...added]
                .reduce((kept, entry) => (kept.has(key(entry)) ? kept : kept.set(key(entry), entry)), new Map())
                .values(),
            ],
          }),
          ctx.payload.confirm === true,
        ),
      )
    })

    // Removing makes zero data retention stricter, so it applies at once. Every agreement for the provider goes, in any
    // spelling of its ID.
    const removeAttestation = Effect.fn("ZdrHttpApi.removeAttestation")(function* (ctx: { params: { id: string } }) {
      yield* unlocked()
      const id = ctx.params.id.toLowerCase()
      return yield* settle(
        ZdrState.change((base) => ({ attested: base.attested.filter((entry) => entry.id.toLowerCase() !== id) })),
      )
    })

    // The held change applies only as the owner saw it: the files are read again first, and a different list refuses.
    const confirm = Effect.fn("ZdrHttpApi.confirm")(function* (ctx: { payload: { changes: readonly string[] } }) {
      yield* unlocked()
      ZdrState.refresh()
      const held = ZdrState.status().held
      if (JSON.stringify(held) !== JSON.stringify(ctx.payload.changes))
        return yield* new ZdrConfirmError({ name: "ZdrConfirmError", data: { message: CHANGED, changes: [...held] } })
      const result = ZdrState.confirm()
      if ("refused" in result) return yield* failure("agent", result.refused)
      yield* config.invalidate()
      return yield* status()
    })

    const discard = Effect.fn("ZdrHttpApi.discard")(function* () {
      yield* unlocked()
      const result = ZdrState.discard()
      if ("refused" in result) return yield* failure("unreadable", result.refused)
      yield* config.invalidate()
      return yield* status()
    })

    return handlers
      .handle("get", get)
      .handle("update", update)
      .handle("addAttestations", addAttestations)
      .handle("removeAttestation", removeAttestation)
      .handle("confirm", confirm)
      .handle("discard", discard)
  }),
)

// A company lock that names `zdr` keeps it as the company's policy says: nothing here changes it.
function locked() {
  return Config.lockedKeys().includes("zdr")
}

function unlocked() {
  return locked() ? Effect.fail(new ZdrLockedError({ name: "ZdrLockedError", data: { message: LOCKED } })) : Effect.void
}

function failure(code: typeof ZdrApiError.Type.data.code, message: string) {
  return new ZdrApiError({ name: "ZdrError", data: { code, message } })
}
