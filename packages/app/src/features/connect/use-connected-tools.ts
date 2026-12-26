// The connected members, their review runs and the review settings of one workspace: the state behind today's
// Connected tools card and the Signature Connected tools screen. Without a directory nothing is asked of the engine.
import { createEffect, createMemo, createResource, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import type { Connect } from "@vectordevai/schema/connect"
import { useServerSDK } from "@/context/server-sdk"
import { externalAgentsApi } from "@/features/agents/external-agent-desktop"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { held } from "@/utils/resource"
import { createConnectClient } from "./client"
import {
  actionableFindings,
  memberRows,
  parseReviewSettings,
  readReviewSettings,
  reviewSettingsPatch,
} from "./connect-model"
import { actOnFindings } from "./findings-card-model"

export function useConnectedTools(props: {
  directory?: string
  config?: Config
  /** The session whose findings can be handed to the composer. */
  sessionID?: string
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const sdk = useServerSDK()
  const scope = createMemo(() => (props.directory ? sdk().ensureDirSdkContext(props.directory) : undefined))
  const client = createMemo(() => {
    const selected = scope()
    return selected ? createConnectClient(selected.client) : undefined
  })
  const [state, setState] = createStore({
    after_run: "off",
    before_commit: "offer",
    max_rounds: "1",
    max_cost_usd: "2",
    error: "",
    saving: false,
    acting: "",
    epoch: Symbol(),
  })
  createEffect(on(client, () => setState({ acting: "", error: "" })))
  const saved = createMemo(() => readReviewSettings(props.config), undefined, {
    equals: (a, b) =>
      a.after_run === b.after_run &&
      a.before_commit === b.before_commit &&
      a.max_rounds === b.max_rounds &&
      a.max_cost_usd === b.max_cost_usd,
  })
  createEffect(
    on([client, saved], ([, settings]) => {
      setState({ ...settings, max_rounds: String(settings.max_rounds), max_cost_usd: String(settings.max_cost_usd) })
    }),
  )
  let pending: AbortController | undefined
  let blocked: ReturnType<typeof createConnectClient> | undefined
  let disposed = false
  let actionRead: AbortController | undefined
  const [data, { refetch, mutate }] = createResource(
    () => {
      const api = client()
      const epoch = state.epoch
      return !disposed && api && api !== blocked ? { api, epoch } : undefined
    },
    async (
      request,
    ): Promise<{
      client: ReturnType<typeof createConnectClient>
      epoch: symbol
      members: ReturnType<typeof memberRows>
      runs: readonly Connect.Run[]
      externalFailed: boolean
    }> => {
      const api = request.api
      pending?.abort()
      const abort = new AbortController()
      pending = abort
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)])
      const [members, runs] = await Promise.all([api.list(undefined, signal), api.runs(undefined, signal)]).catch(
        () => {
          if (request.epoch === state.epoch && api === client()) retire(api)
          throw new Error("Connected tools access could not be verified.")
        },
      )
      // Refused owner routes must not trigger discovery commands on this desktop.
      if (disposed || abort.signal.aborted || api !== client() || request.epoch !== state.epoch)
        throw new Error("The connected workspace changed.")
      const external = await (externalAgentsApi()
        ?.detect?.()
        .then((agents) => ({ agents, failed: false }))
        .catch(() => ({ agents: [], failed: true })) ?? { agents: [], failed: false })
      const desktop: Connect.Member[] = external.agents.map((agent) => ({
        id: `external:${agent.id}`,
        kind: "agent",
        title: agent.name,
        summary: "Uses this agent's own model and account settings.",
        owner: "user",
        place: "local",
        reach: "ui",
        state: agent.state === "ready" ? "ready" : agent.state === "not-installed" ? "not-installed" : "unavailable",
        ...(agent.state === "ready"
          ? {}
          : {
              reason:
                agent.state === "signed-out"
                  ? "Sign in to this agent in Agents."
                  : agent.state === "not-installed"
                    ? "Install this agent from Agents."
                    : "Check this agent's sign-in in Agents.",
            }),
      }))
      if (disposed || abort.signal.aborted || api !== client() || request.epoch !== state.epoch)
        throw new Error("The connected workspace changed.")
      return {
        client: api,
        epoch: request.epoch,
        members: memberRows(members, desktop),
        runs,
        externalFailed: external.failed,
      }
    },
  )
  const retire = (denied?: ReturnType<typeof createConnectClient>) => {
    blocked = denied
    pending?.abort()
    actionRead?.abort()
    mutate(undefined)
    setState({
      epoch: Symbol(),
      acting: "",
      saving: false,
      error: denied ? "Connected tools access could not be verified." : "",
    })
  }
  onCleanup(() => {
    disposed = true
    retire()
  })
  const loaded = () => {
    if (disposed) return
    // `latest` alone would blank the open page until the first answer.
    const value = held(data)
    if (!value || value.client !== client() || value.epoch !== state.epoch) return
    return value
  }
  createEffect(() => {
    const server = sdk()
    const directory = props.directory
    const stop = server.event.listen((event) => {
      if (server !== sdk()) return
      if (
        (event.name === "global" &&
          (event.details.type === "server.connected" || event.details.type === "global.disposed")) ||
        (event.name === directory && event.details.type === "server.instance.disposed")
      ) {
        retire()
      }
    })
    onCleanup(stop)
  })
  createEffect(() => {
    const active = scope()
    if (!active) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = active.event.on("connect.run.updated", () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        void refetch()
      }, 250)
    })
    onCleanup(() => {
      stop()
      if (timer) clearTimeout(timer)
    })
  })
  const save = () => {
    if (disposed) return
    setState("error", "")
    try {
      const settings = parseReviewSettings(state, saved())
      const active = client()
      const directory = props.directory
      const epoch = state.epoch
      const current = () =>
        !disposed && !!active && active === client() && directory === props.directory && epoch === state.epoch
      props.confirm("Save connected review settings?", () => {
        if (!current()) return
        setState("saving", true)
        void props
          .save(reviewSettingsPatch(settings))
          .catch((error: unknown) => {
            if (!current()) return
            setState("error", error instanceof Error ? error.message : "Could not save the review settings.")
          })
          .finally(() => {
            if (current()) setState("saving", false)
          })
      })
    } catch (error) {
      setState("error", error instanceof Error ? error.message : "Check the review settings.")
    }
  }
  const fix = async (run: Connect.Run, action: "fix" | "worktree") => {
    const active = client()
    const directory = props.directory
    const sessionID = props.sessionID
    const epoch = state.epoch
    if (disposed || !active || !sessionID || state.acting || !actionableFindings(run, sessionID, true).length) return
    const abort = new AbortController()
    actionRead?.abort()
    actionRead = abort
    const current = () =>
      !disposed &&
      !abort.signal.aborted &&
      active === client() &&
      directory === props.directory &&
      sessionID === props.sessionID &&
      epoch === state.epoch
    setState({ acting: run.id, error: "" })
    await actOnFindings(
      { run: run.id, sessionID, action },
      {
        load: (id, session) =>
          active.get(id, session, AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)])).catch(() => {
            if (current()) retire(active)
            throw new Error("Connected review access could not be verified.")
          }),
        send: (text) => current() && requestComposerPrompt({ text, send: true }),
        dismiss: async () => {
          throw new Error("A repair does not dismiss findings.")
        },
      },
    )
      .catch((error: unknown) => {
        if (current()) setState("error", error instanceof Error ? error.message : "Could not send these findings.")
      })
      .finally(() => {
        if (actionRead === abort) actionRead = undefined
        if (current()) setState("acting", "")
      })
  }
  const cancel = (run: Connect.Run) => {
    const value = loaded()
    if (!value) return
    void value.client
      .cancel(run.id, run.request.requester.sessionID)
      .then(() => refetch())
      .catch(() => setState("error", "Could not cancel this review."))
  }
  const refresh = () => {
    if (blocked) return retire()
    void refetch()
  }
  return { state, setState, saved, data, loaded, save, fix, cancel, refresh }
}
