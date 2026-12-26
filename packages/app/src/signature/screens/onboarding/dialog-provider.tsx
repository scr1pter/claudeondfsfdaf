// Connecting one provider (Onboarding step=connect-method, connect-key, connect-oauth). The steps and requests are
// today's (components/dialog-connect-provider.tsx); this draws them. A typed key goes from its field to the request that
// saves it and nowhere else: not into an error, a toast or a store. When the save fails the field is emptied, so the key
// is never shown again and has to be typed again.
import { OPENROUTER_ACCOUNT_COPY, OPENROUTER_REMOTE_COPY } from "@vectordevai/core/free-model-choice"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { Dialog } from "@kobalte/core/dialog"
import { createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { createProviderConnection } from "@/components/dialog-connect-provider"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { Field, focusSoon, Panel, StepHeader, TextLink, Waiting } from "./dialog-parts"
import { nextPrompt } from "./onboarding-model"

type Connection = ReturnType<typeof createProviderConnection>
type Mark = ReturnType<Connection["mark"]>
type StepProps = { connection: Connection; name: string; onConnected: (from: Mark) => void }

export function DialogProviderSteps(props: {
  provider: string
  directory?: Accessor<string | undefined>
  onBack?: () => void
}) {
  const language = useLanguage()
  const connection = createProviderConnection(props, { numbered: true })
  // Connected, but the providers could not be read again afterwards; "busy" while that is tried once more.
  const [unread, setUnread] = createSignal<"failed" | "busy">()
  const name = () => connection.provider().name
  const title = () =>
    props.provider === "anthropic" && connection.method()?.label?.toLowerCase().includes("max")
      ? language.t("provider.connect.title.anthropicProMax")
      : language.t("provider.connect.title", { provider: name() })
  const finish = (from: Mark) =>
    void connection.complete(from).catch(() => {
      if (from.current()) return setUnread("failed")
      showToast({
        variant: "error",
        title: title(),
        description: language.t("vxs.onboarding.connect.unread", { provider: name() }),
      })
    })
  const step = createMemo(() => {
    if (unread()) return "unread"
    if (connection.loading()) return "loading"
    if (!connection.methods().length) return "unavailable"
    if (connection.store.methodIndex === undefined) return "method"
    if (connection.store.state === "pending") return "loading"
    if (connection.store.state === "prompt") return "prompt"
    if (connection.store.state === "error") return "error"
    if (connection.method()?.type === "api") return "key"
    if (connection.store.authorization?.method === "code") return "code"
    return "browser"
  })

  return (
    <Panel name={step()}>
      <StepHeader
        title={title()}
        onBack={() => {
          setUnread(undefined)
          connection.goBack()
        }}
      />
      <Show when={connection.remoteOpenRouter() && step() !== "error"}>
        <p role="note" data-slot="note">
          {OPENROUTER_REMOTE_COPY}
        </p>
      </Show>
      <Switch>
        <Match when={step() === "loading"}>
          <VxsDialogBody>
            <Waiting>{language.t("provider.connect.status.inProgress")}</Waiting>
          </VxsDialogBody>
        </Match>
        <Match when={step() === "unavailable"}>
          <VxsDialogBody>
            <p role="status" data-slot="text">
              {language.t("provider.connect.unavailable", { provider: name() })}
            </p>
          </VxsDialogBody>
        </Match>
        <Match when={step() === "method"}>
          <Methods connection={connection} name={name()} />
        </Match>
        <Match when={step() === "prompt"}>
          <Prompts connection={connection} />
        </Match>
        <Match when={step() === "error"}>
          <VxsDialogBody>
            <p role="alert" data-slot="error">
              {language.t("provider.connect.status.failed", { error: connection.store.error ?? "" })}
            </p>
          </VxsDialogBody>
          <VxsDialogFooter>
            <VxsButton
              kind="primary"
              ref={focusSoon}
              onClick={() => {
                const index = connection.store.methodIndex
                if (index !== undefined) void connection.selectMethod(index)
              }}
            >
              {language.t("vxs.onboarding.retry")}
            </VxsButton>
          </VxsDialogFooter>
        </Match>
        <Match when={step() === "unread"}>
          <VxsDialogBody>
            <Show
              when={unread() === "failed"}
              fallback={<Waiting>{language.t("provider.connect.status.inProgress")}</Waiting>}
            >
              <p role="alert" data-slot="error">
                {language.t("vxs.onboarding.connect.unread", { provider: name() })}
              </p>
            </Show>
          </VxsDialogBody>
          <VxsDialogFooter>
            <VxsButton
              kind="primary"
              ref={focusSoon}
              aria-disabled={unread() === "busy"}
              onClick={() => {
                if (unread() === "busy") return
                setUnread("busy")
                finish(connection.mark())
              }}
            >
              {language.t("vxs.onboarding.retry")}
            </VxsButton>
          </VxsDialogFooter>
        </Match>
        <Match when={step() === "key"}>
          <Key connection={connection} name={name()} onConnected={finish} />
        </Match>
        <Match when={step() === "code"}>
          <Code connection={connection} name={name()} onConnected={finish} />
        </Match>
        <Match when={step() === "browser" && connection.store.authorization}>
          <Browser connection={connection} name={name()} provider={props.provider} onConnected={finish} />
        </Match>
      </Switch>
    </Panel>
  )
}

function Methods(props: { connection: Connection; name: string }) {
  const language = useLanguage()
  return (
    <VxsDialogBody>
      <Dialog.Description data-slot="text">
        {language.t("provider.connect.selectMethod", { provider: props.name })}
      </Dialog.Description>
      <div role="group" aria-label={language.t("vxs.onboarding.method.group")} data-slot="choices">
        <For each={props.connection.methods()}>
          {(method, index) => (
            <button
              type="button"
              data-slot="choice"
              ref={(element) => index() === 0 && focusSoon(element)}
              onClick={() => void props.connection.selectMethod(index())}
            >
              {props.connection.methodLabel(method)}
            </button>
          )}
        </For>
      </div>
    </VxsDialogBody>
  )
}

function Prompts(props: { connection: Connection }) {
  const language = useLanguage()
  const [form, setForm] = createStore({ answers: {} as Record<string, string>, at: 0 })
  const prompts = () => props.connection.method()?.prompts ?? []
  const current = createMemo(() => nextPrompt(prompts(), form.answers, form.at))
  const text = () => {
    const prompt = current()?.prompt
    return prompt?.type === "text" ? prompt : undefined
  }
  const select = () => {
    const prompt = current()?.prompt
    return prompt?.type === "select" ? prompt : undefined
  }
  const answer = (value: string) => {
    const item = current()
    if (!item || !value.trim()) return
    const answers = { ...form.answers, [item.prompt.key]: value }
    setForm("answers", answers)
    if (nextPrompt(prompts(), answers, item.index + 1)) return setForm("at", item.index + 1)
    const index = props.connection.store.methodIndex
    if (index !== undefined) void props.connection.selectMethod(index, answers)
  }
  return (
    <Switch>
      <Match when={text()} keyed>
        {(prompt) => (
          <form
            data-slot="form"
            onSubmit={(event) => {
              event.preventDefault()
              answer(form.answers[prompt.key] ?? "")
            }}
          >
            <VxsDialogBody>
              <Field
                ref={focusSoon}
                label={prompt.message}
                placeholder={prompt.placeholder}
                value={form.answers[prompt.key] ?? ""}
                onValue={(value) => setForm("answers", prompt.key, value)}
              />
            </VxsDialogBody>
            <VxsDialogFooter>
              <VxsButton kind="primary" type="submit" disabled={!form.answers[prompt.key]?.trim()}>
                {language.t("common.continue")}
              </VxsButton>
            </VxsDialogFooter>
          </form>
        )}
      </Match>
      <Match when={select()} keyed>
        {(prompt) => (
          <VxsDialogBody>
            <p data-slot="text">{prompt.message}</p>
            <div role="group" aria-label={prompt.message} data-slot="choices">
              <For each={prompt.options}>
                {(option, index) => (
                  <button
                    type="button"
                    data-slot="choice"
                    ref={(element) => index() === 0 && focusSoon(element)}
                    onClick={() => answer(option.value)}
                  >
                    {option.label}
                    <Show when={option.hint}>
                      <span data-slot="hint">{option.hint}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </VxsDialogBody>
        )}
      </Match>
    </Switch>
  )
}

function Key(props: StepProps) {
  const language = useLanguage()
  const [form, setForm] = createStore({ error: undefined as string | undefined, saving: false })
  const field = { current: undefined as HTMLInputElement | undefined }
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (form.saving) return
    const key = field.current?.value ?? ""
    if (!key.trim()) {
      setForm("error", language.t("provider.connect.apiKey.required"))
      field.current?.focus()
      return
    }
    setForm({ error: undefined, saving: true })
    const from = props.connection.mark()
    // What the engine answers is left out: it could repeat the key.
    void props.connection.saveKey(key).then(
      () => props.onConnected(from),
      () => {
        const words = language.t("vxs.onboarding.key.failed")
        if (!from.current())
          return void showToast({
            variant: "error",
            title: language.t("provider.connect.title", { provider: props.name }),
            description: words,
          })
        setForm({ error: words, saving: false })
        if (!field.current) return
        field.current.value = ""
        field.current.focus()
      },
    )
  }
  return (
    <form data-slot="form" onSubmit={submit}>
      <VxsDialogBody>
        <Dialog.Description data-slot="text">
          {language.t("provider.connect.apiKey.description", { provider: props.name })}
        </Dialog.Description>
        <Field
          ref={(element) => {
            field.current = element
            focusSoon(element)
          }}
          label={language.t("provider.connect.apiKey.label", { provider: props.name })}
          placeholder={language.t("provider.connect.apiKey.placeholder")}
          error={form.error}
          onValue={() => setForm("error", undefined)}
        />
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="primary" type="submit" disabled={form.saving}>
          {language.t(form.saving ? "common.saving" : "common.continue")}
        </VxsButton>
      </VxsDialogFooter>
    </form>
  )
}

/** The browser shows a code and the person brings it here. */
function Code(props: StepProps) {
  const language = useLanguage()
  const [form, setForm] = createStore({ value: "", error: undefined as string | undefined, sending: false })
  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    if (form.sending) return
    if (!form.value.trim()) return setForm("error", language.t("provider.connect.oauth.code.required"))
    setForm({ error: undefined, sending: true })
    const from = props.connection.mark()
    const result = await props.connection.finishSignIn(form.value)
    if (result.ok) return props.onConnected(from)
    setForm({
      error: props.connection.formatError(result.error, language.t("provider.connect.oauth.code.invalid")),
      sending: false,
    })
  }
  return (
    <form data-slot="form" onSubmit={(event) => void submit(event)}>
      <VxsDialogBody>
        <Dialog.Description data-slot="text">
          {language.t("provider.connect.oauth.code.visit.prefix")}
          <TextLink href={props.connection.store.authorization!.url}>
            {language.t("provider.connect.oauth.code.visit.link")}
          </TextLink>
          {language.t("provider.connect.oauth.code.visit.suffix", { provider: props.name })}
        </Dialog.Description>
        <Field
          ref={focusSoon}
          label={language.t("provider.connect.oauth.code.label", { method: props.connection.method()?.label ?? "" })}
          placeholder={language.t("provider.connect.oauth.code.placeholder")}
          value={form.value}
          error={form.error}
          onValue={(value) => setForm({ value, error: undefined })}
        />
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="primary" type="submit" disabled={form.sending}>
          {language.t("common.continue")}
        </VxsButton>
      </VxsDialogFooter>
    </form>
  )
}

/** Vector shows a code, the person enters it in the browser, and the engine waits for the answer. */
function Browser(props: StepProps & { provider: string }) {
  const language = useLanguage()
  const url = () => props.connection.store.authorization!.url
  onMount(() => {
    const from = props.connection.mark()
    props.connection.waitForSignIn({ from, finish: () => props.onConnected(from) })
  })
  return (
    <VxsDialogBody>
      {/* OpenRouter opens the browser itself and has no code to copy. */}
      <Show
        when={props.provider !== "openrouter"}
        fallback={
          <>
            <Dialog.Description data-slot="text">
              {language.t("provider.connect.oauth.browser.prefix", { provider: props.name })}
              <TextLink href={url()}>{language.t("provider.connect.oauth.browser.link")}</TextLink>
              {language.t("provider.connect.oauth.browser.suffix")}
            </Dialog.Description>
            <p data-slot="text">{OPENROUTER_ACCOUNT_COPY}</p>
          </>
        }
      >
        <Dialog.Description data-slot="text">
          {language.t("provider.connect.oauth.auto.visit.prefix")}
          <TextLink href={url()}>{language.t("provider.connect.oauth.auto.visit.link")}</TextLink>
          {language.t("provider.connect.oauth.auto.visit.suffix", { provider: props.name })}
        </Dialog.Description>
        <Field
          readOnly
          data-code
          label={language.t("provider.connect.oauth.auto.confirmationCode")}
          value={props.connection.confirmationCode() ?? ""}
          after={<CopyCode code={props.connection.confirmationCode() ?? ""} />}
        />
      </Show>
      <Waiting>{language.t("provider.connect.status.waiting")}</Waiting>
    </VxsDialogBody>
  )
}

function CopyCode(props: { code: string }) {
  const language = useLanguage()
  const [copied, setCopied] = createSignal(false)
  const timer = { current: undefined as ReturnType<typeof setTimeout> | undefined }
  onCleanup(() => clearTimeout(timer.current))
  return (
    <VxsButton
      size={24}
      aria-label={language.t("vxs.onboarding.code.copy")}
      onClick={() =>
        void navigator.clipboard
          .writeText(props.code)
          .then(() => {
            setCopied(true)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopied(false), 2000)
          })
          .catch(() => undefined)
      }
    >
      {language.t(copied() ? "vxs.onboarding.copied" : "vxs.onboarding.copy")}
    </VxsButton>
  )
}
