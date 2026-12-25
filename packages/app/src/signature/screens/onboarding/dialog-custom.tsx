// Custom provider (Onboarding step=connect-custom). The form, its checks and its requests are today's
// (components/dialog-custom-provider.tsx); this draws them.
import { Dialog } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createSignal, createUniqueId, For, Show, type Accessor } from "solid-js"
import { createCustomProvider } from "@/components/dialog-custom-provider"
import { COPY, type FormState, identity, PRESETS } from "@/components/dialog-custom-provider-form"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { Field, Panel, StepHeader, TextLink } from "./dialog-parts"
import { BinGlyph, LinkGlyph, PlusGlyph, TickGlyph } from "./glyphs"

/**
 * What was filled in for a provider that is not saved, by the computer it is for: one Escape or a press beside the dialog
 * closes it, and opened again it is all there. Never the key, nor what a header says, which can be one. It lives as long
 * as the window.
 */
const drafts = new Map<string, Draft>()
type Draft = Pick<FormState, "kind" | "providerID" | "name" | "baseURL" | "concurrency"> & {
  models: Pick<FormState["models"][number], "id" | "name" | "context" | "output" | "tools" | "vision">[]
  headers: string[]
}

function keepFilledIn(custom: ReturnType<typeof createCustomProvider>) {
  const key = custom.place()
  const filled = (): Draft => ({
    kind: custom.form.kind,
    providerID: custom.form.providerID,
    name: custom.form.name,
    baseURL: custom.form.baseURL,
    concurrency: custom.form.concurrency,
    models: custom.form.models.map((row) => ({
      id: row.id,
      name: row.name,
      context: row.context,
      output: row.output,
      tools: row.tools,
      vision: row.vision,
    })),
    headers: custom.form.headers.map((row) => row.key),
  })
  const opened = JSON.stringify(filled())
  const left = drafts.get(key)
  if (left) {
    const preset = PRESETS.find((item) => item.kind === left.kind)
    if (preset) custom.pickPreset(preset)
    for (const field of ["providerID", "name", "baseURL", "concurrency"] as const)
      custom.setField(field, left[field] ?? "")
    left.models.forEach((row, index) => {
      if (index > 0) custom.addModel()
      for (const field of ["id", "name", "context", "output"] as const) custom.setModel(index, field, row[field] ?? "")
      for (const field of ["tools", "vision"] as const)
        if (row[field] !== undefined) custom.setModelFlag(index, field, row[field])
    })
    left.headers.forEach((name, index) => {
      if (index > 0) custom.addHeader()
      custom.setHeader(index, "key", name)
    })
  }
  createEffect(() => {
    const now = filled()
    // On its way it is no draft: the dialog can be closed before the answer.
    if (custom.saveMutation.isPending || custom.saveMutation.isSuccess || JSON.stringify(now) === opened)
      return void drafts.delete(key)
    drafts.set(key, now)
  })
}

export function DialogCustomModel(props: { directory?: Accessor<string | undefined>; onBack: () => void }) {
  const language = useLanguage()
  const [failed, setFailed] = createSignal<string>()
  const fields = { key: undefined as HTMLElement | undefined, headers: undefined as HTMLElement | undefined }
  const custom = createCustomProvider(props, {
    onFailure: (failure) => {
      const words = failure.exists
        ? `${language.t("provider.custom.error.providerID.exists")}.`
        : language.t("vxs.onboarding.custom.failed")
      if (failure.left)
        return void showToast({ variant: "error", title: language.t("provider.custom.title"), description: words })
      // A typed key is never shown again, and a header's value can be one: both have to be typed again.
      const key = custom.form.apiKey.trim() !== ""
      const header = custom.form.headers.findIndex((item) => item.value.trim() !== "")
      custom.setField("apiKey", "")
      custom.form.headers.forEach((_, index) => custom.setHeader(index, "value", ""))
      const again = key ? (header < 0 ? "key" : "both") : header < 0 ? undefined : "headers"
      setFailed(
        again
          ? `${words} ${language.t(`vxs.onboarding.custom.again.${again}`)}`
          : failure.exists
            ? words
            : `${words} ${language.t("vxs.onboarding.custom.again")}`,
      )
      if (key) return fields.key?.focus()
      if (header >= 0) fields.headers?.querySelectorAll<HTMLElement>("[data-secret]")[header]?.focus()
    },
  })
  keepFilledIn(custom)
  const id = createUniqueId()
  const looking = () => custom.search.status === "looking"
  return (
    <Panel name="custom">
      <StepHeader title={language.t("provider.custom.title")} mark={<LinkGlyph />} onBack={custom.goBack} />
      <form
        data-slot="form"
        onSubmit={(event) => {
          setFailed(undefined)
          custom.save(event)
        }}
      >
        <VxsDialogBody>
          <Dialog.Description data-slot="text">
            {language.t("provider.custom.description.prefix")}
            <TextLink href="https://vectordev.ai/docs/models">
              {language.t("provider.custom.description.link")}
            </TextLink>
            {language.t("provider.custom.description.suffix")}
          </Dialog.Description>

          <div role="group" aria-labelledby={`${id}-server`} data-slot="group">
            <div id={`${id}-server`} data-slot="legend">
              {language.t("vxs.onboarding.custom.server")}
            </div>
            <div data-slot="pills">
              <For each={PRESETS}>
                {(preset) => (
                  <VxsButton
                    size={24}
                    aria-pressed={custom.form.kind === preset.kind}
                    onClick={() => custom.pickPreset(preset)}
                  >
                    {preset.label}
                  </VxsButton>
                )}
              </For>
            </div>
            <VxsButton
              size={24}
              data-slot="find"
              aria-disabled={looking() || undefined}
              onClick={() => void custom.find()}
            >
              {language.t(looking() ? "vxs.onboarding.custom.finding" : "vxs.onboarding.custom.find", {
                place: custom.place(),
              })}
            </VxsButton>
            <Show when={custom.search.servers.length > 1}>
              <div data-slot="pills" data-found>
                <For each={custom.search.servers}>
                  {(server) => (
                    <VxsButton
                      size={24}
                      aria-pressed={custom.form.server?.origin === server.origin}
                      onClick={() => custom.chooseServer(server)}
                    >
                      {`${identity(server)} · ${server.origin}`}
                    </VxsButton>
                  )}
                </For>
              </div>
            </Show>
            <Show when={custom.search.message}>
              <p role="status" data-slot="help">
                {custom.search.message}
              </p>
            </Show>
          </div>

          <Field
            autofocus
            label={language.t("provider.custom.field.providerID.label")}
            placeholder={language.t("provider.custom.field.providerID.placeholder")}
            help={language.t("provider.custom.field.providerID.description")}
            value={custom.form.providerID}
            error={custom.form.err.providerID}
            onValue={(value) => custom.setField("providerID", value)}
          />
          <Field
            label={language.t("provider.custom.field.name.label")}
            placeholder={language.t("provider.custom.field.name.placeholder")}
            value={custom.form.name}
            error={custom.form.err.name}
            onValue={(value) => custom.setField("name", value)}
          />
          <Field
            label={language.t("provider.custom.field.baseURL.label")}
            placeholder={language.t("provider.custom.field.baseURL.placeholder")}
            value={custom.form.baseURL}
            error={custom.form.err.baseURL}
            onValue={(value) => custom.setField("baseURL", value)}
            after={
              <VxsButton
                kind="ghost"
                data-slot="identify"
                disabled={!custom.form.baseURL.trim()}
                aria-disabled={looking() || undefined}
                onClick={() => void custom.identifyTyped()}
              >
                {language.t("vxs.onboarding.custom.identify")}
              </VxsButton>
            }
          />
          <Show when={custom.label().identity}>{(text) => <p data-slot="help">{text()}</p>}</Show>
          <Show when={custom.label().notEncrypted}>
            <p data-slot="help" data-strong>
              {COPY.notEncrypted}
            </p>
          </Show>
          <Show when={custom.label().sharedMachine}>
            <p data-slot="help">{COPY.sharedMachine}</p>
          </Show>
          <Show when={custom.label().forwarding}>
            <p data-slot="help">{COPY.forwarding}</p>
          </Show>
          <Show when={custom.label().changedAddress}>
            <p data-slot="help">{COPY.changedAddress}</p>
          </Show>
          <Field
            ref={(element) => (fields.key = element)}
            label={language.t("provider.custom.field.apiKey.label")}
            placeholder={language.t("provider.custom.field.apiKey.placeholder")}
            help={language.t("provider.custom.field.apiKey.description")}
            value={custom.form.apiKey}
            onValue={(value) => custom.setField("apiKey", value)}
          />
          <Show when={custom.form.kind}>
            <Field
              label={language.t("vxs.onboarding.custom.concurrency")}
              placeholder={COPY.concurrencyEmpty(custom.label().hosted)}
              help={language.t("vxs.onboarding.custom.concurrency.help")}
              value={custom.form.concurrency ?? ""}
              error={custom.form.err.concurrency}
              onValue={(value) => custom.setField("concurrency", value)}
            />
          </Show>

          <div role="group" aria-labelledby={`${id}-models`} data-slot="group">
            <div id={`${id}-models`} data-slot="legend">
              {language.t("provider.custom.models.label")}
            </div>
            <Show when={custom.search.skipped > 0}>
              <p data-slot="help">{COPY.cloudModels(custom.search.skipped)}</p>
            </Show>
            <For each={custom.form.models}>
              {(model, index) => (
                <div data-slot="model" data-row={model.row}>
                  <div data-slot="pair">
                    <Field
                      quiet
                      label={language.t("provider.custom.models.id.label")}
                      placeholder={language.t("provider.custom.models.id.placeholder")}
                      value={model.id}
                      error={model.err.id}
                      onValue={(value) => custom.setModel(index(), "id", value)}
                    />
                    <Field
                      quiet
                      label={language.t("provider.custom.models.name.label")}
                      placeholder={language.t("provider.custom.models.name.placeholder")}
                      value={model.name}
                      error={model.err.name}
                      onValue={(value) => custom.setModel(index(), "name", value)}
                    />
                    <Remove
                      label={language.t("provider.custom.models.remove")}
                      disabled={custom.form.models.length <= 1}
                      onRemove={() => custom.removeModel(index())}
                    />
                  </div>
                  <div data-slot="pair" data-inner>
                    <Field
                      label={language.t("vxs.onboarding.custom.context")}
                      placeholder={language.t("vxs.onboarding.custom.context.empty")}
                      value={model.context ?? ""}
                      error={model.err.context}
                      onValue={(value) => custom.setModel(index(), "context", value)}
                    />
                    <Field
                      label={language.t("vxs.onboarding.custom.output")}
                      placeholder={language.t("vxs.onboarding.custom.output.empty")}
                      value={model.output ?? ""}
                      error={model.err.output}
                      onValue={(value) => custom.setModel(index(), "output", value)}
                    />
                  </div>
                  <div data-slot="checks">
                    <Check
                      label={language.t("vxs.onboarding.custom.tools")}
                      checked={model.tools !== false}
                      onChange={(value) => custom.setModelFlag(index(), "tools", value)}
                    />
                    <Check
                      label={language.t("vxs.onboarding.custom.vision")}
                      checked={model.vision === true}
                      onChange={(value) => custom.setModelFlag(index(), "vision", value)}
                    />
                  </div>
                  <Show when={custom.label().hosted && model.id.trim() && !model.context?.trim()}>
                    <p data-slot="help">{COPY.unknownContext}</p>
                  </Show>
                </div>
              )}
            </For>
            <Add label={language.t("provider.custom.models.add")} onAdd={custom.addModel} />
          </div>

          <div
            role="group"
            aria-labelledby={`${id}-headers`}
            data-slot="group"
            ref={(element) => (fields.headers = element)}
          >
            <div id={`${id}-headers`} data-slot="legend">
              {language.t("provider.custom.headers.label")}
            </div>
            <For each={custom.form.headers}>
              {(header, index) => (
                <div data-slot="pair" data-row={header.row}>
                  <Field
                    quiet
                    label={language.t("provider.custom.headers.key.label")}
                    placeholder={language.t("provider.custom.headers.key.placeholder")}
                    value={header.key}
                    error={header.err.key}
                    onValue={(value) => custom.setHeader(index(), "key", value)}
                  />
                  <Field
                    quiet
                    data-secret
                    label={language.t("provider.custom.headers.value.label")}
                    placeholder={language.t("provider.custom.headers.value.placeholder")}
                    value={header.value}
                    error={header.err.value}
                    onValue={(value) => custom.setHeader(index(), "value", value)}
                  />
                  <Remove
                    label={language.t("provider.custom.headers.remove")}
                    disabled={custom.form.headers.length <= 1}
                    onRemove={() => custom.removeHeader(index())}
                  />
                </div>
              )}
            </For>
            <Add label={language.t("provider.custom.headers.add")} onAdd={custom.addHeader} />
          </div>
        </VxsDialogBody>
        <VxsDialogFooter>
          <Show when={failed()}>
            <p role="alert" data-slot="error">
              {failed()}
            </p>
          </Show>
          <VxsButton kind="primary" type="submit" aria-disabled={custom.saveMutation.isPending || undefined}>
            {language.t(custom.saveMutation.isPending ? "common.saving" : "common.submit")}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </Panel>
  )
}

const Remove = (props: { label: string; disabled: boolean; onRemove: () => void }) => (
  <button
    type="button"
    data-slot="remove"
    data-remove-row
    aria-label={props.label}
    title={props.label}
    disabled={props.disabled}
    onClick={() => props.onRemove()}
  >
    <BinGlyph />
  </button>
)

const Add = (props: { label: string; onAdd: () => void }) => (
  <VxsButton kind="ghost" size={24} data-slot="add" onClick={() => props.onAdd()}>
    <PlusGlyph />
    {props.label}
  </VxsButton>
)

function Check(props: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  const id = createUniqueId()
  return (
    <div data-slot="check">
      <button
        type="button"
        role="checkbox"
        aria-checked={props.checked}
        aria-labelledby={id}
        onClick={() => props.onChange(!props.checked)}
      >
        <span aria-hidden="true">
          <Show when={props.checked}>
            <TickGlyph />
          </Show>
        </span>
      </button>
      <span id={id} onClick={() => props.onChange(!props.checked)}>
        {props.label}
      </span>
    </div>
  )
}
