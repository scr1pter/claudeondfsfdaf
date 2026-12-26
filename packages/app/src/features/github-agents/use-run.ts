// One run started from Settings: its prompt, the optional Brain approval and the dispatch, shared by today's dialog and
// the Signature one.
import { createEffect, createMemo, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { agentsApi, agentsView, brainApproval, type AgentsStatus, type BrainPreview } from "./agents-model"
import { useAgentsAuthority } from "./use-authority"

export function useAgentsRun(props: { cwd: string; status: AgentsStatus; onClose: () => void }) {
  const [state, setState] = createStore<{
    prompt: string
    includeBrain: boolean
    preview?: BrainPreview
    approved?: string
    busy: boolean
    error?: string
    runUrl?: string
    dispatched: boolean
    starting: boolean
  }>({ prompt: "", includeBrain: false, busy: false, dispatched: false, starting: false })
  const ready = createMemo(
    () =>
      agentsView(props.status).kind === "ready" &&
      props.status.canDispatch &&
      !!props.status.repositoryId &&
      !!props.status.authorityId,
  )
  const operationId = crypto.randomUUID()
  const brainAvailable = createMemo(
    () =>
      props.status.options?.mode === "codium" &&
      props.status.listed.agents &&
      props.status.listed.brain &&
      props.status.bound === "yours" &&
      !!props.status.repositoryId &&
      typeof props.status.publicRepository === "boolean",
  )
  const approved = createMemo(
    () =>
      brainApproval(state.preview, props.status.repositoryId, state.approved) &&
      state.preview?.publicRepository === props.status.publicRepository,
  )
  let revision = 0
  useAgentsAuthority(() => {
    revision += 1
    setState({
      prompt: "",
      includeBrain: false,
      preview: undefined,
      approved: undefined,
      error: undefined,
      busy: false,
      starting: false,
      dispatched: false,
      runUrl: undefined,
    })
    props.onClose()
  })
  const close = () => {
    if (!state.starting) props.onClose()
  }
  onCleanup(() => {
    revision += 1
  })
  createEffect(() => {
    props.cwd
    props.status.repositoryId
    props.status.authorityId
    ready()
    props.status.publicRepository
    brainAvailable()
    revision += 1
    setState({
      includeBrain: false,
      preview: undefined,
      approved: undefined,
      error: undefined,
      busy: false,
      dispatched: false,
      runUrl: undefined,
      starting: false,
    })
  })
  const preview = async () => {
    const api = agentsApi()
    if (!api || !brainAvailable() || !state.includeBrain || state.busy || !ready()) return
    const token = ++revision
    setState({ busy: true, error: undefined, approved: undefined, preview: undefined })
    await api
      .previewBrain(props.cwd)
      .then((value) => {
        if (revision !== token) return
        if (
          value.repositoryId !== props.status.repositoryId ||
          value.publicRepository !== props.status.publicRepository
        ) {
          setState("error", "Repository details changed. Check the repository again before approving Brain.")
          return
        }
        setState("preview", value)
      })
      .catch(() => {
        if (revision === token) setState("error", "Could not prepare Brain. Nothing has been uploaded.")
      })
    if (revision === token) setState("busy", false)
  }
  const run = async (event: SubmitEvent) => {
    event.preventDefault()
    const api = agentsApi()
    if (
      !api ||
      !ready() ||
      !state.prompt.trim() ||
      state.busy ||
      state.dispatched ||
      (state.includeBrain && (!brainAvailable() || !approved()))
    )
      return
    const token = ++revision
    setState({ busy: true, starting: true, error: undefined })
    await api
      .run({
        cwd: props.cwd,
        expectedRepositoryId: props.status.repositoryId!,
        authorityId: props.status.authorityId!,
        operationId,
        prompt: state.prompt.trim(),
        ...(state.includeBrain && state.preview
          ? { brain: { previewId: state.preview.id, approvedSha256: state.preview.sha256 } }
          : {}),
      })
      .then((value) => {
        if (revision === token)
          setState({ runUrl: value.runUrl, dispatched: true, approved: undefined, preview: undefined })
      })
      .catch(() => {
        if (revision === token)
          setState(
            "error",
            `The run result may be uncertain. Check GitHub Actions before continuing. Vector does not resend automatically.${state.includeBrain ? " Preview and approve Brain again for another run." : ""}`,
          )
      })
    if (revision === token) setState({ busy: false, starting: false, approved: undefined, preview: undefined })
  }
  const includeBrain = (included: boolean) => {
    revision += 1
    setState({ includeBrain: included, preview: undefined, approved: undefined, error: undefined })
  }
  return { state, setState, ready, brainAvailable, approved, close, includeBrain, preview, run }
}
