import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { createSignal, onMount, Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { SIZE_HINT, SIZE_INVALID, parseSize, refusal, sizePatch, sizeTooSmall } from "./local-model"
import "./local.css"

// A model on a model server with no context size gets no message (session/overflow.ts). The composer says so here, in
// place of the engine's refusal in the conversation, and its button asks for the size in one field.

export function ContextSizeNote(props: { model: string; onSet: () => void }) {
  return (
    <div
      data-component="context-size-note"
      class="flex flex-col items-start gap-1.5 px-3 pt-2 text-12-regular"
      role="alert"
    >
      <span>{props.model} has no context size, so Vector cannot send it a message.</span>
      <ButtonV2 size="small" variant="outline" data-action="context-size-set" onClick={() => props.onSet()}>
        Set context size
      </ButtonV2>
    </div>
  )
}

export function DialogContextSize(props: {
  client: VectorClient
  model: { readonly providerID: string; readonly modelID: string; readonly name: string }
}) {
  const dialog = useDialog()
  const key = () => `${props.model.providerID}/${props.model.modelID}`
  const [typed, setTyped] = createSignal("")
  // What the agent needs on this model and the reply limit it has, as the engine says them.
  const [measured, setMeasured] = createSignal<{ tokens: number; output: number }>()
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)

  onMount(() => {
    void props.client.local
      .requirement({ model: key() }, { throwOnError: false })
      .then(
        (result) =>
          result.data && setMeasured({ tokens: Number(result.data.tokens), output: Number(result.data.output) }),
      )
      .catch(() => undefined)
  })

  const problem = () => {
    const size = parseSize(typed())
    if (!size) return typed().trim() ? SIZE_INVALID : undefined
    const least = measured()?.tokens
    return least && size < least ? sizeTooSmall(props.model.name, size, least, { typed: true }) : undefined
  }

  const save = async () => {
    const size = parseSize(typed())
    if (!size || problem() || pending()) return
    setPending(true)
    const saved = await props.client.global.config
      .update({ config: sizePatch({ [key()]: size }, { [key()]: measured()?.output ?? 0 }) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setPending(false)
    if (!saved.error) return dialog.close()
    const refused = refusal(saved.error)
    setError(`Vector could not save the context size${refused.type === "confirm" ? "." : `: ${refused.message}`}`)
  }

  return (
    <DialogV2 fit class="vector-local-dialog vector-local-context-size">
      <DialogHeader>
        <DialogTitleGroup title={`Context size of ${props.model.name}`} description={SIZE_HINT} />
      </DialogHeader>
      <DialogBody class="vector-local-dialog__body">
        <input
          type="text"
          inputmode="numeric"
          data-slot="local-input"
          aria-label={`Context size of ${props.model.name} (tokens)`}
          placeholder="32768"
          autofocus
          value={typed()}
          onInput={(event) => {
            setError("")
            setTyped(event.currentTarget.value)
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void save()
          }}
        />
        <Show when={problem() ?? error()}>
          {(text) => (
            <p data-slot="local-error" role="alert">
              {text()}
            </p>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
          Cancel
        </ButtonV2>
        <ButtonV2
          variant="contrast"
          data-action="context-size-save"
          disabled={pending() || !parseSize(typed()) || !!problem()}
          onClick={() => void save()}
        >
          Save
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
