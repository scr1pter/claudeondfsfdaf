import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import type { PreviewReport } from "@vectordevai/core/preview-report"
import { useLanguage } from "@/context/language"
import type { ImageAttachmentPart } from "@/context/prompt"
import { isPreviewAttachment, previewReference } from "./preview-inspect-model"
import "./preview-inspect.css"

/** What a message carries from Preview, each a removable reference that opens what will be sent. */
export function PreviewChips(props: { attachments: ImageAttachmentPart[]; onRemove: (id: string) => void }) {
  const attachments = createMemo(() => props.attachments.filter(isPreviewAttachment))
  return (
    <Show when={attachments().length > 0}>
      <div data-component="preview-chips">
        <For each={attachments()}>
          {(attachment) => (
            <Show when={previewReference(attachment)}>
              {(reference) => (
                <Chip attachment={attachment} reference={reference()} onRemove={() => props.onRemove(attachment.id)} />
              )}
            </Show>
          )}
        </For>
      </div>
    </Show>
  )
}

function Chip(props: { attachment: ImageAttachmentPart; reference: PreviewReport.Reference; onRemove: () => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const element = () => props.reference.kind === "element"
  const field = (name: string) => props.reference.fields.find((item) => item.name === name)?.value
  const label = () => (element() ? field("Element") : undefined) ?? props.attachment.filename
  // "BuyButton in Card in App (React)": the nearest component's own name.
  const component = () =>
    field("Component")
      ?.replace(/ \([^()]*\)$/, "")
      .split(" in ")[0]
  const named = (key: "open" | "remove") =>
    element()
      ? language.t(`preview.element.${key}`, { label: label() })
      : language.t(`preview.errors.${key}`, { count: label() })
  return (
    <div data-slot="preview-chip">
      <button
        type="button"
        data-action="prompt-preview"
        aria-haspopup="dialog"
        aria-label={named("open")}
        onClick={() =>
          // Pushed, so closing it gives the keyboard back to this button.
          dialog.push(() => (
            <DialogPreviewReference
              attachment={props.attachment}
              reference={props.reference}
              onRemove={props.onRemove}
            />
          ))
        }
      >
        <Show
          when={props.attachment.shot}
          fallback={<Icon name={element() ? "window-cursor" : "warning"} size="small" />}
        >
          {(shot) => <img src={shot().dataUrl} alt="" draggable={false} />}
        </Show>
        <span data-slot="preview-chip-label">{label()}</span>
        <Show when={component()}>{(name) => <span data-slot="preview-chip-detail">{name()}</span>}</Show>
      </button>
      <button
        type="button"
        data-action="prompt-preview-remove"
        aria-label={named("remove")}
        onClick={() => props.onRemove()}
      >
        <Icon name="close-small" size="small" />
      </button>
    </div>
  )
}

function DialogPreviewReference(props: {
  attachment: ImageAttachmentPart
  reference: PreviewReport.Reference
  onRemove: () => void
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const element = () => props.reference.kind === "element"
  const [removing, setRemoving] = createSignal(false)
  // Once the dialog is gone: removing moves the keyboard to the message's text, and an open dialog would keep it.
  onCleanup(() => {
    if (removing()) props.onRemove()
  })
  return (
    <DialogV2 fit class="vector-preview-reference-dialog">
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitleGroup
          title={language.t(element() ? "preview.element.title" : "preview.errors.title")}
          description={language.t(
            !element()
              ? "preview.errors.description"
              : props.attachment.shot
                ? "preview.element.descriptionShot"
                : "preview.element.description",
          )}
        />
      </DialogHeader>
      <DialogBody class="vector-preview-reference-dialog__body">
        <Show when={props.attachment.shot}>
          {(shot) => <img src={shot().dataUrl} alt={language.t("preview.element.shot")} draggable={false} />}
        </Show>
        <dl>
          <For each={props.reference.fields}>
            {(field) => (
              <div data-long={field.value.includes("\n") || field.value.length > 90 || undefined}>
                <dt>{field.name}</dt>
                <dd>
                  {/* Focusable when it can scroll, so the keyboard can scroll it. */}
                  <pre tabIndex={field.value.split("\n").length > 12 ? 0 : undefined}>{field.value}</pre>
                </dd>
              </div>
            )}
          </For>
        </dl>
        <Show when={props.reference.note}>{(note) => <p data-slot="preview-reference-note">{note()}</p>}</Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2
          variant="ghost"
          onClick={() => {
            setRemoving(true)
            dialog.close()
          }}
        >
          {language.t("terminal.failure.removeFromMessage")}
        </ButtonV2>
        <ButtonV2 variant="contrast" autofocus onClick={() => dialog.close()}>
          {language.t("common.close")}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
