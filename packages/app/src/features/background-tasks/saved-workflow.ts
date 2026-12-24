// The /workflow form's state and requests, shared by today's dialog and the Signature one: the trusted saved workflows,
// the chosen one's inputs, the checked plan, and the start. What the person is told afterwards is the dialog's own.
import { createResource, createSignal } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  busyMessage,
  parseInputs,
  savedEntries,
  savedRequest,
  startRequest,
  validateRequest,
  workflowFailure,
  type Issue,
  type Plan,
  type Saved,
  type WorkflowClient,
} from "./workflow-model"

export type SavedWorkflowProps = {
  client: WorkflowClient
  sessionID: string
  /** Gives the engine the message box's mode before the run starts; false when it did not take it. */
  settle: () => Promise<boolean>
  /** A saved workflow to open the form for, from `/workflow <name>`. */
  name?: string
  busy: () => boolean
  compose: (text: string) => void
}

/**
 * The dialog these requests were made from. With it, an answer that comes after the person closed the dialog leaves
 * the next dialog and the message box alone. Today's dialogs pass none: they close whichever dialog is on top.
 */
export type OwnPanel = { isOpen: () => boolean; close: () => void }

// What was typed for a workflow that has not started, by session and workflow. Escape closes the form at once, and a
// workflow picked by mistake is left again: opened anew, the words are there. They live as long as the window.
const drafts = new Map<string, Record<string, string>>()

export function createSavedWorkflow(
  props: SavedWorkflowProps,
  tell: {
    started: (title: string) => void
    /** The session works, so the request went to the composer. */
    composed: () => void
    /** The start failed after its own panel was closed. Without a reason, the session was working. */
    missed?: (reason?: string) => void
  },
  panel?: OwnPanel,
) {
  const dialog = useDialog()
  const close = () => (panel ?? dialog).close()
  const [list, { refetch }] = createResource(async () => savedEntries(await savedRequest(props.client)))
  const [picked, setPicked] = createSignal<string | undefined>(props.name)
  // Throws while the list has failed: a view reads it only once `list.error` is ruled out.
  const selected = () => list()?.find((item) => item.name === picked())
  const draftOf = (name: string | undefined) => `${props.sessionID}\n${name}`
  const [values, setValues] = createStore<Record<string, string>>({ ...drafts.get(draftOf(picked())) })
  const [state, setState] = createStore<{
    checking: boolean
    starting: boolean
    plan?: Plan
    issues: readonly Issue[]
    warnings: readonly Issue[]
    error?: string
  }>({ checking: false, starting: false, issues: [], warnings: [] })

  // Raised by every change of the workflow or its values, so that the answer to an older check changes nothing.
  let revision = 0
  const reset = () => {
    revision += 1
    setState({ checking: false, plan: undefined, issues: [], warnings: [], error: undefined })
  }
  const pick = (item: Saved) => {
    setPicked(item.name)
    setValues(reconcile({ ...drafts.get(draftOf(item.name)) }))
    reset()
  }
  const back = () => {
    setPicked(undefined)
    reset()
  }
  const change = (name: string, value: string) => {
    setValues(name, value)
    drafts.set(draftOf(picked()), { ...values })
    // A plan checked for other values no longer describes what Run would start.
    reset()
  }

  const inputs = () => {
    const item = selected()
    return item ? parseInputs(item, values) : undefined
  }

  const check = async () => {
    const item = selected()
    const parsed = inputs()
    if (!item || !parsed || state.checking) return
    if (!parsed.ok) return setState({ issues: parsed.issues, plan: undefined })
    const asked = revision
    setState({ checking: true, error: undefined })
    const result = await validateRequest({ client: props.client, name: item.name, inputs: parsed.inputs }).catch(
      (error: unknown) => {
        if (asked !== revision) return undefined
        const failure = workflowFailure(error)
        setState({ error: failure.message, issues: failure.issues ?? [] })
        return undefined
      },
    )
    if (asked !== revision) return
    setState({
      checking: false,
      ...(result
        ? { plan: result.ok ? result.plan : undefined, issues: result.issues, warnings: result.warnings }
        : {}),
    })
  }

  const compose = (name: string, values: Record<string, unknown>) => {
    if (panel && !panel.isOpen()) return
    drafts.delete(draftOf(name))
    props.compose(busyMessage(name, values))
    close()
    tell.composed()
  }

  const run = async () => {
    const item = selected()
    const parsed = inputs()
    if (!item || !parsed?.ok || !state.plan || state.starting) return
    if (props.busy()) return compose(item.name, parsed.inputs as Record<string, unknown>)
    const sent = drafts.get(draftOf(item.name))
    setState({ starting: true, error: undefined })
    if (!(await props.settle())) return setState("starting", false)
    const result = await startRequest({
      client: props.client,
      sessionID: props.sessionID,
      name: item.name,
      inputs: parsed.inputs,
    })
    if (!result.ok && panel && !panel.isOpen())
      return tell.missed?.(result.kind === "busy" ? undefined : result.message)
    // A panel that closes on this answer stays at "Starting…" while it fades out.
    if (!panel || !(result.ok || result.kind === "busy")) setState("starting", false)
    if (result.ok) {
      // Words typed since then, in the form opened anew, are for another run.
      if (drafts.get(draftOf(item.name)) === sent) drafts.delete(draftOf(item.name))
      close()
      tell.started(result.title)
      return
    }
    if (result.kind === "busy") return compose(item.name, parsed.inputs as Record<string, unknown>)
    setState({ error: result.message, issues: result.issues ?? state.issues })
  }

  return { list, refetch, picked, selected, values, state, pick, back, change, check, run }
}
