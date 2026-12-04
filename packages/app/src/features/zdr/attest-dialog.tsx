import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { Show, createSignal } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { ADD, agreementEntry, agreementForm } from "@/components/settings-v2/zdr-model"
import { zdrChange } from "./use-zdr"
import "@/features/local/local.css"

// "Add your agreement with {provider}": what to check, who processes the data, the project where the provider needs
// one, and today's date. The agreement is the owner's own statement, which Vector cannot check, so adding it is the
// owner's confirm. The engine reads it again as the config file's are and refuses one it cannot read.

export function DialogZdrAgreement(props: {
  providerID: string
  name: string
  /** A server on your network, which the agreement names instead of the provider. */
  host?: string
  client: VectorClient
  onDone?: (status: ZdrStatus) => void
}) {
  const dialog = useDialog()
  const form = agreementForm(props.providerID, props.name, props.host)
  const [operator, setOperator] = createSignal(form.operator)
  const [project, setProject] = createSignal("")
  const [extendedCache, setExtendedCache] = createSignal(false)
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)

  const add = async () => {
    const read = agreementEntry(
      props.host ?? props.providerID,
      form,
      { operator: operator(), project: project(), extendedCache: extendedCache() },
      new Date(),
    )
    if ("problem" in read) return setError(read.problem)
    setPending(true)
    const outcome = await zdrChange(() =>
      props.client.zdr.attestations.add({ attestations: [read.entry], confirm: true }, { throwOnError: false }),
    )
    setPending(false)
    if ("error" in outcome) return setError(outcome.error)
    if ("confirm" in outcome) return setError("Zero data retention changed meanwhile. Open the dialog again.")
    props.onDone?.(outcome.status)
    dialog.close()
  }

  return (
    <DialogV2 fit class="vector-local-dialog" data-component="zdr-agreement-dialog">
      <DialogHeader>
        <DialogTitleGroup title={form.title} description={form.body} />
      </DialogHeader>
      <DialogBody class="vector-local-dialog__body">
        <p data-slot="local-muted">What to check:</p>
        <p data-slot="local-note">{form.check}</p>
        <label data-slot="local-field">
          <span>Who processes the data</span>
          <input
            type="text"
            value={operator()}
            onInput={(event) => {
              setError("")
              setOperator(event.currentTarget.value)
            }}
          />
        </label>
        <Show when={form.project}>
          {(field) => (
            <label data-slot="local-field">
              <span>{field().label}</span>
              <input
                type="text"
                value={project()}
                required={field().required}
                onInput={(event) => {
                  setError("")
                  setProject(event.currentTarget.value)
                }}
              />
            </label>
          )}
        </Show>
        <Show when={form.extendedCache}>
          <label data-slot="local-option">
            <input
              type="checkbox"
              checked={extendedCache()}
              onChange={(event) => setExtendedCache(event.currentTarget.checked)}
            />
            <span>My agreement also covers OpenAI's 24-hour prompt cache</span>
          </label>
        </Show>
        <Show when={error()}>
          <p data-slot="local-error" role="alert">
            {error()}
          </p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
          Cancel
        </ButtonV2>
        <ButtonV2 variant="contrast" disabled={pending()} data-action="zdr-agreement-add" onClick={() => void add()}>
          {ADD}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}

/** A yes-or-no question before a change that loosens zero data retention, such as turning it off or the web on. */
export function DialogZdrConfirm(props: {
  copy: { title: string; description?: string; confirm: string; cancel: string }
  onAnswer: (yes: boolean) => void
}) {
  return (
    <DialogV2 fit class="vector-local-dialog" data-component="zdr-confirm-dialog">
      <DialogHeader hideClose>
        <DialogTitleGroup title={props.copy.title} description={props.copy.description} />
      </DialogHeader>
      <DialogFooter>
        <ButtonV2 variant="ghost" data-action="zdr-confirm-cancel" onClick={() => props.onAnswer(false)}>
          {props.copy.cancel}
        </ButtonV2>
        <ButtonV2 variant="contrast" data-action="zdr-confirm-apply" onClick={() => props.onAnswer(true)}>
          {props.copy.confirm}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}

/** Asks with DialogZdrConfirm; closing the dialog any other way is a no. */
export function useZdrConfirm() {
  const dialog = useDialog()
  return (copy: { title: string; description?: string; confirm: string; cancel: string }) =>
    new Promise<boolean>((resolve) => {
      const answer = { given: false }
      void dialog.push(
        () => (
          <DialogZdrConfirm
            copy={copy}
            onAnswer={(yes) => {
              answer.given = true
              resolve(yes)
              dialog.close()
            }}
          />
        ),
        () => {
          if (!answer.given) resolve(false)
        },
      )
    })
}
