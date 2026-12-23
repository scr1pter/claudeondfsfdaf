// The bindings, runs and returned Brain proposals of the signed-in account, shared by today's list and the Signature
// GitHub page.
import { createEffect, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { agentsApi, type AgentBinding, type AgentRun, type AgentsStatus, type ReturnedPreview } from "./agents-model"
import { useAgentsAuthority } from "./use-authority"

export function useAgentsBindings(props: { cwd?: string; status: AgentsStatus }) {
  const [state, setState] = createStore<{
    bindings: AgentBinding[]
    runs: AgentRun[]
    loading: boolean
    busy: boolean
    error?: string
    revision: number
    confirm?: { repositoryId: string; authorityId: string; operationId: string }
    artifacts?: { artifactId: string; name: string; expiresAt?: string }[]
    selectedRun?: string
    preview?: ReturnedPreview
    approved?: string
    result?: string
    retired: boolean
  }>({ bindings: [], runs: [], loading: true, busy: false, revision: 0, retired: false })
  let revision = 0
  useAgentsAuthority(() => {
    revision += 1
    setState({
      bindings: [],
      runs: [],
      loading: false,
      busy: false,
      error: undefined,
      confirm: undefined,
      artifacts: undefined,
      selectedRun: undefined,
      preview: undefined,
      approved: undefined,
      result: undefined,
      retired: true,
    })
  })
  onCleanup(() => {
    revision += 1
  })
  createEffect(() => {
    props.cwd
    props.status.repositoryId
    props.status.authorityId
    props.status.publicRepository
    const listed = !state.retired && props.status.listed.agents && props.status.options?.mode === "codium"
    state.revision
    const token = ++revision
    const api = agentsApi()
    setState({
      bindings: [],
      runs: [],
      loading: !!api && listed,
      error: undefined,
      confirm: undefined,
      preview: undefined,
      approved: undefined,
      artifacts: undefined,
      selectedRun: undefined,
      result: undefined,
      busy: false,
    })
    if (!api || !listed) return
    void Promise.all([api.bindings(), api.runs()])
      .then(([bindings, runs]) => {
        if (revision === token) setState({ bindings, runs, loading: false })
      })
      .catch(() => {
        if (revision === token)
          setState({ loading: false, error: "Could not load GitHub bindings and runs. Try again." })
      })
  })
  const unbind = async (binding: AgentBinding) => {
    const api = agentsApi()
    const confirmation = state.confirm
    if (
      !api ||
      state.busy ||
      !binding.authorityId ||
      !confirmation ||
      confirmation.repositoryId !== binding.repositoryId ||
      confirmation.authorityId !== binding.authorityId
    )
      return
    const scope = {
      repositoryId: confirmation.repositoryId,
      authorityId: confirmation.authorityId,
      operationId: confirmation.operationId,
    }
    const token = ++revision
    setState({ busy: true, error: undefined })
    await api
      .unbind(scope)
      .then(() => {
        if (revision === token) setState("revision", (value) => value + 1)
      })
      .catch(() => {
        if (revision === token)
          setState(
            "error",
            "The disconnect result may be uncertain. Refresh your bindings before continuing. Vector does not resend automatically.",
          )
      })
    if (revision === token) setState("busy", false)
  }
  // `quiet` is for a lookup nobody asked for: its failure is not an error to show.
  const artifacts = async (rid: string, quiet?: boolean) => {
    const api = agentsApi()
    if (!api || !props.cwd || state.busy || props.status.options?.mode !== "codium") return
    const token = ++revision
    setState({
      busy: true,
      error: undefined,
      preview: undefined,
      approved: undefined,
      artifacts: undefined,
      selectedRun: rid,
      result: undefined,
    })
    await api
      .returnedArtifacts({ cwd: props.cwd, rid })
      .then((value) => {
        if (revision === token) setState("artifacts", value)
      })
      .catch(() => {
        if (revision === token && !quiet)
          setState("error", "Could not list returned results. They may have expired or access may have changed.")
      })
    if (revision === token) setState("busy", false)
  }
  const preview = async (artifactId: string, quiet?: boolean) => {
    const api = agentsApi()
    if (!api || !props.cwd || !state.selectedRun || state.busy) return
    const token = ++revision
    setState({ busy: true, error: undefined, preview: undefined, approved: undefined })
    await api
      .previewReturned({ cwd: props.cwd, rid: state.selectedRun, artifactId })
      .then((value) => {
        if (
          revision === token &&
          value.repositoryId === props.status.repositoryId &&
          value.rid === state.selectedRun &&
          value.currentPublicRepository === props.status.publicRepository
        )
          setState("preview", value)
      })
      .catch(() => {
        if (revision === token && !quiet)
          setState("error", "Could not preview returned Brain proposals. No proposals have been imported.")
      })
    if (revision === token) setState("busy", false)
  }
  const importProposals = async () => {
    const api = agentsApi()
    const value = state.preview
    if (
      !api ||
      !value ||
      state.busy ||
      state.approved !== value.sha256 ||
      value.repositoryId !== props.status.repositoryId ||
      value.currentPublicRepository !== props.status.publicRepository
    )
      return
    const token = ++revision
    setState({ busy: true, error: undefined })
    await api
      .importReturned({ previewId: value.id, approvedSha256: value.sha256 })
      .then((result) => {
        if (revision === token)
          setState({
            result: `${result.proposed} proposals queued for review; ${result.known} already known, ${result.refused} refused, ${result.over} over the limit. Nothing was applied automatically.`,
            preview: undefined,
            approved: undefined,
          })
      })
      .catch(() => {
        if (revision === token) setState("error", "Could not import proposals. Preview them again before retrying.")
      })
    if (revision === token) setState({ busy: false, approved: undefined })
  }
  return { state, setState, unbind, artifacts, preview, importProposals }
}
