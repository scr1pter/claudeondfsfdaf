import { createEffect, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { desktopErrorText, withoutGithub } from "@/utils/desktop-error"
import type { AgentsStatus, GithubAgentsAPI } from "./agents-model"

/** A repository change retires every in-flight status read before it can enable an action. */
export function createAgentsStatus(input: {
  cwd: () => string | undefined
  api: () => Pick<GithubAgentsAPI, "status"> | undefined
  onRetire?: () => void
}) {
  const [state, setState] = createStore<{
    status?: AgentsStatus
    error?: string
    /** The repository is not on GitHub: `error` says so, and nothing failed. */
    offGithub?: boolean
    loading: boolean
    revision: number
    authorityEpoch: number
  }>({
    loading: true,
    revision: 0,
    authorityEpoch: 0,
  })
  let requestEpoch = 0
  const retire = () => {
    requestEpoch += 1
    untrack(() => input.onRetire?.())
    setState({ status: undefined, error: undefined, offGithub: undefined, loading: false })
    setState("authorityEpoch", (value) => value + 1)
  }
  const reload = () => {
    retire()
    setState("revision", (value) => value + 1)
  }
  createEffect(() => {
    const directory = input.cwd()
    state.revision
    const api = input.api()
    retire()
    const current = requestEpoch
    onCleanup(() => {
      requestEpoch += 1
    })
    setState({ status: undefined, error: undefined, offGithub: undefined, loading: !!directory && !!api })
    if (!directory || !api) return
    void api
      .status(directory)
      .then((status) => {
        if (current === requestEpoch) setState({ status, loading: false })
      })
      .catch((cause: unknown) => {
        const error = desktopErrorText(cause, "Could not check GitHub. Try again.")
        if (current === requestEpoch) setState({ error, offGithub: withoutGithub(cause), loading: false })
      })
  })
  return { state, reload }
}
