import { OPENROUTER_ACCOUNT_COPY, OPENROUTER_REMOTE_COPY } from "@vectordevai/core/free-model-choice"
import { usePlatform } from "@/context/platform"
import type { ProviderAuthAuthorization, ProviderAuthMethod } from "@vectordevai/sdk/v2/client"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { IconButton } from "@vectordevai/ui/icon-button"
import { List, type ListRef } from "@vectordevai/ui/list"
import { ProviderIcon } from "@vectordevai/ui/provider-icon"
import { Spinner } from "@vectordevai/ui/spinner"
import { TextField } from "@vectordevai/ui/text-field"
import { showToast } from "@/utils/toast"
import {
  type Accessor,
  createEffect,
  createMemo,
  createResource,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { Link } from "@/components/link"
import { useServerSDK } from "@/context/server-sdk"
import { ServerConnection } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { useProviders } from "@/hooks/use-providers"
import { providerEnabled, providerRuntimeEnabled } from "@vectordevai/schema/provider-policy"

type ConnectProviderProps = {
  provider: string
  directory?: Accessor<string | undefined>
  preferredMethod?: "oauth"
  /** May return a description that replaces the generic "connected" toast text. */
  onConnected?: () => void | string | Promise<void | string>
  /** Where Back leads from the first step; the provider list without it. */
  onBack?: () => void
}

/** The steps and requests of connecting one provider, without a look: this dialog and the Signature shell's draw it. */
export function createProviderConnection(
  props: ConnectProviderProps,
  /** `numbered`: an answer or a timer of a step that was left is ignored. Today's dialog does not ask for it. */
  options: { numbered?: boolean } = {},
) {
  const platform = usePlatform()
  const dialog = useDialog()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const providers = useProviders(props.directory)
  const remoteOpenRouter = () => props.provider === "openrouter" && !ServerConnection.local(serverSDK().server)

  const all = () => {
    if (props.onBack) return props.onBack()
    void import("./dialog-select-provider").then((x) => {
      dialog.show(() => <x.DialogSelectProvider directory={props.directory} />)
    })
  }

  const alive = { value: true }
  // Every way into a step or out of it counts one up, so an answer can tell whether its step is still the one shown.
  const attempt = { value: 0 }
  const timer = { current: undefined as ReturnType<typeof setTimeout> | undefined }

  onCleanup(() => {
    alive.value = false
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
  })

  const provider = createMemo(
    () =>
      providers.all().get(props.provider) ??
      serverSync().data.provider.all.get(props.provider) ?? {
        name: props.provider === "github-copilot" ? "GitHub Copilot" : props.provider,
        options: {},
      },
  )
  const fallback = createMemo<ProviderAuthMethod[]>(() =>
    providerEnabled(props.provider) ? [{ type: "api", label: language.t("provider.connect.method.apiKey") }] : [],
  )
  const enabled = createMemo(() => providerRuntimeEnabled(props.provider, provider()))
  const [auth, { refetch: refetchAuth }] = createResource(
    () => `${props.provider}:${enabled()}`,
    async () => {
      if (!enabled()) return []
      const cached = serverSync().data.provider_auth[props.provider]
      if (cached) return cached
      const res = await serverSDK().client.provider.auth()
      if (!alive.value) return fallback()
      serverSync().set("provider_auth", res.data ?? {})
      return res.data?.[props.provider] ?? fallback()
    },
  )
  const loading = createMemo(() => auth.loading && !serverSync().data.provider_auth[props.provider])
  const methods = createMemo(() => {
    if (!enabled()) return []
    // Read before the first answer, the resource takes the whole page behind the dialog out until it is there, and the
    // keyboard's place on it goes too. The Signature dialog waits on its own.
    if (options.numbered && auth.state === "pending")
      return serverSync().data.provider_auth[props.provider] ?? fallback()
    return auth.latest ?? serverSync().data.provider_auth[props.provider] ?? fallback()
  })
  const [store, setStore] = createStore({
    methodIndex: undefined as undefined | number,
    authorization: undefined as undefined | ProviderAuthAuthorization,
    promptInputs: undefined as undefined | Record<string, string>,
    state: "pending" as undefined | "pending" | "complete" | "error" | "prompt",
    error: undefined as string | undefined,
  })

  type Action =
    | { type: "method.select"; index: number }
    | { type: "method.reset" }
    | { type: "auth.prompt" }
    | { type: "auth.inputs"; inputs: Record<string, string> }
    | { type: "auth.pending" }
    | { type: "auth.complete"; authorization: ProviderAuthAuthorization }
    | { type: "auth.error"; error: string }

  function dispatch(action: Action) {
    setStore(
      produce((draft) => {
        if (action.type === "method.select") {
          draft.methodIndex = action.index
          draft.authorization = undefined
          draft.promptInputs = undefined
          draft.state = undefined
          draft.error = undefined
          return
        }
        if (action.type === "method.reset") {
          draft.methodIndex = undefined
          draft.authorization = undefined
          draft.promptInputs = undefined
          draft.state = undefined
          draft.error = undefined
          return
        }
        if (action.type === "auth.prompt") {
          draft.state = "prompt"
          draft.error = undefined
          return
        }
        if (action.type === "auth.inputs") {
          draft.promptInputs = action.inputs
          draft.state = undefined
          draft.error = undefined
          return
        }
        if (action.type === "auth.pending") {
          draft.state = "pending"
          draft.error = undefined
          return
        }
        if (action.type === "auth.complete") {
          draft.state = "complete"
          draft.authorization = action.authorization
          draft.error = undefined
          return
        }
        draft.state = "error"
        draft.error = action.error
      }),
    )
  }

  const method = createMemo(() => (store.methodIndex !== undefined ? methods().at(store.methodIndex!) : undefined))

  const methodLabel = (value?: { type?: string; label?: string }) => {
    if (!value) return ""
    if (value.type === "api") return language.t("provider.connect.method.apiKey")
    return value.label ?? ""
  }

  function formatError(value: unknown, fallback: string): string {
    if (value && typeof value === "object" && "data" in value) {
      const data = (value as { data?: { message?: unknown } }).data
      if (typeof data?.message === "string" && data.message) return data.message
    }
    if (value && typeof value === "object" && "error" in value) {
      const nested = formatError((value as { error?: unknown }).error, "")
      if (nested) return nested
    }
    if (value && typeof value === "object" && "message" in value) {
      const message = (value as { message?: unknown }).message
      if (typeof message === "string" && message) return message
    }
    if (value instanceof Error && value.message) return value.message
    if (typeof value === "string" && value) return value
    return fallback
  }

  /**
   * Where a save or a sign-in starts, for a look whose steps can be left while the engine still works: `current` is
   * whether that step is still shown, `top` whether its dialog is also still the one in front.
   */
  const mark = () => {
    const at = attempt.value
    const shown = dialog.active
    const current = () => alive.value && at === attempt.value
    return { current, top: () => current() && dialog.active === shown }
  }

  async function selectMethod(index: number, inputs?: Record<string, string>) {
    attempt.value += 1
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      timer.current = undefined
    }

    const method = methods()[index]
    if (!method) return
    dispatch({ type: "method.select", index })

    if (method.type === "api" && method.prompts?.length) {
      if (!inputs) {
        dispatch({ type: "auth.prompt" })
        return
      }
      dispatch({ type: "auth.inputs", inputs })
      return
    }

    if (method.type === "oauth") {
      if (remoteOpenRouter()) {
        dispatch({ type: "auth.error", error: OPENROUTER_REMOTE_COPY })
        return
      }
      if (method.prompts?.length && !inputs) {
        dispatch({ type: "auth.prompt" })
        return
      }
      dispatch({ type: "auth.pending" })
      const from = mark()
      const left = () => !alive.value || (options.numbered === true && !from.current())
      const start = Date.now()
      await serverSDK()
        .client.provider.oauth.authorize(
          {
            providerID: props.provider,
            method: index,
            inputs,
          },
          { throwOnError: true },
        )
        .then((x) => {
          const authorization = x.data
          // A method list read before the engine's options changed can name a method that starts no sign-in.
          if (!authorization) throw new Error(language.t("common.requestFailed"))
          if (left()) return
          const elapsed = Date.now() - start
          const delay = 1000 - elapsed

          if (delay > 0) {
            if (timer.current !== undefined) clearTimeout(timer.current)
            timer.current = setTimeout(() => {
              timer.current = undefined
              if (left()) return
              dispatch({ type: "auth.complete", authorization })
            }, delay)
            return
          }
          dispatch({ type: "auth.complete", authorization })
        })
        .catch((e) => {
          if (left()) return
          // Sign-in options can change while the app runs (the owner's ChatGPT switch), so read them again
          // instead of offering the same stale choice.
          serverSync().set("provider_auth", {})
          void refetchAuth()
          dispatch({ type: "auth.error", error: formatError(e, language.t("common.requestFailed")) })
        })
    }
  }

  let auto = false
  createEffect(() => {
    if (auto) return
    if (loading()) return
    const preferred = props.preferredMethod
      ? methods().findIndex((method) => method.type === (remoteOpenRouter() ? "api" : props.preferredMethod))
      : -1
    if (methods().length === 1 || preferred >= 0) {
      auto = true
      void selectMethod(preferred >= 0 ? preferred : 0)
    }
  })

  async function complete(from?: ReturnType<typeof mark>) {
    await serverSDK().client.global.dispose()
    await serverSync().refreshProviders()
    if (!from || from.top()) dialog.close()
    const description = await props.onConnected?.()
    showToast({
      variant: "success",
      icon: "circle-check",
      title: language.t("provider.connect.toast.connected.title", { provider: provider().name }),
      description:
        description || language.t("provider.connect.toast.connected.description", { provider: provider().name }),
    })
  }

  const saveKey = (key: string) =>
    serverSDK().client.auth.set({
      providerID: props.provider,
      auth: {
        type: "api",
        key,
        ...(store.promptInputs ? { metadata: store.promptInputs } : {}),
      },
    })

  /** Ends a browser sign-in: with the code the person pasted, or once the browser has answered. */
  const finishSignIn = (code?: string) =>
    serverSDK()
      .client.provider.oauth.callback({
        providerID: props.provider,
        method: store.methodIndex,
        ...(code === undefined ? {} : { code }),
      })
      .then((value) => (value.error ? { ok: false as const, error: value.error } : { ok: true as const }))
      .catch((error) => ({ ok: false as const, error }))

  const waitForSignIn = (step?: { from: ReturnType<typeof mark>; finish: () => void }) => {
    if (props.provider === "openrouter" && store.authorization)
      void Promise.resolve(platform.openLink(store.authorization.url)).catch(() => {})
    void (async () => {
      const result = await finishSignIn()

      // A sign-in that ended well after its step was left has still connected the provider, so that much is finished.
      if (step && result.ok) return step.finish()
      if (!alive.value || (step && !step.from.current())) return

      if (!result.ok) {
        const message = formatError(result.error, language.t("common.requestFailed"))
        dispatch({ type: "auth.error", error: message })
        return
      }

      await complete()
    })()
  }

  const confirmationCode = createMemo(() => {
    const instructions = store.authorization?.instructions
    if (instructions?.includes(":")) {
      return instructions.split(":").pop()?.trim()
    }
    return instructions
  })

  function goBack() {
    attempt.value += 1
    if (methods().length === 1) {
      all()
      return
    }
    if (store.authorization) {
      dispatch({ type: "method.reset" })
      return
    }
    if (store.methodIndex !== undefined) {
      dispatch({ type: "method.reset" })
      return
    }
    all()
  }

  return {
    provider,
    loading,
    methods,
    method,
    methodLabel,
    store,
    remoteOpenRouter,
    dispatch,
    selectMethod,
    saveKey,
    finishSignIn,
    waitForSignIn,
    confirmationCode,
    mark,
    complete,
    formatError,
    goBack,
  }
}

export function DialogConnectProvider(props: ConnectProviderProps) {
  const language = useLanguage()
  const {
    provider,
    loading,
    methods,
    method,
    methodLabel,
    store,
    remoteOpenRouter,
    dispatch,
    selectMethod,
    saveKey,
    finishSignIn,
    waitForSignIn,
    confirmationCode,
    complete,
    formatError,
    goBack,
  } = createProviderConnection(props)

  function AuthPromptsView() {
    const [formStore, setFormStore] = createStore({
      value: {} as Record<string, string>,
      index: 0,
    })

    const prompts = createMemo<NonNullable<ProviderAuthMethod["prompts"]>>(() => {
      const value = method()
      return value?.prompts ?? []
    })
    const matches = (prompt: NonNullable<ReturnType<typeof prompts>[number]>, value: Record<string, string>) => {
      if (!prompt.when) return true
      const actual = value[prompt.when.key]
      if (actual === undefined) return false
      return prompt.when.op === "eq" ? actual === prompt.when.value : actual !== prompt.when.value
    }
    const current = createMemo(() => {
      const all = prompts()
      const index = all.findIndex((prompt, index) => index >= formStore.index && matches(prompt, formStore.value))
      if (index === -1) return
      return {
        index,
        prompt: all[index],
      }
    })
    const valid = createMemo(() => {
      const item = current()
      if (!item || item.prompt.type !== "text") return false
      const value = formStore.value[item.prompt.key] ?? ""
      return value.trim().length > 0
    })

    async function next(index: number, value: Record<string, string>) {
      if (store.methodIndex === undefined) return
      const next = prompts().findIndex((prompt, i) => i > index && matches(prompt, value))
      if (next !== -1) {
        setFormStore("index", next)
        return
      }
      if (method()?.type === "api") {
        dispatch({ type: "auth.inputs", inputs: value })
        return
      }
      await selectMethod(store.methodIndex, value)
    }

    async function handleSubmit(e: SubmitEvent) {
      e.preventDefault()
      const item = current()
      if (!item || item.prompt.type !== "text") return
      if (!valid()) return
      await next(item.index, formStore.value)
    }

    const item = () => current()
    const text = createMemo(() => {
      const prompt = item()?.prompt
      if (!prompt || prompt.type !== "text") return
      return prompt
    })
    const select = createMemo(() => {
      const prompt = item()?.prompt
      if (!prompt || prompt.type !== "select") return
      return prompt
    })

    return (
      <form onSubmit={handleSubmit} class="flex flex-col items-start gap-4">
        <Switch>
          <Match when={item()?.prompt.type === "text"}>
            <TextField
              type="text"
              label={text()?.message ?? ""}
              placeholder={text()?.placeholder}
              value={text() ? (formStore.value[text()!.key] ?? "") : ""}
              onChange={(value) => {
                const prompt = text()
                if (!prompt) return
                setFormStore("value", prompt.key, value)
              }}
            />
            <Button class="w-auto" type="submit" size="large" variant="primary" disabled={!valid()}>
              {language.t("common.continue")}
            </Button>
          </Match>
          <Match when={item()?.prompt.type === "select"}>
            <div class="w-full flex flex-col gap-1.5">
              <div class="text-14-regular text-text-base">{select()?.message}</div>
              <div>
                <List
                  class="px-3"
                  items={select()?.options ?? []}
                  key={(x) => x.value}
                  current={select()?.options.find((x) => x.value === formStore.value[select()!.key])}
                  onSelect={(value) => {
                    if (!value) return
                    const prompt = select()
                    if (!prompt) return
                    const nextValue = {
                      ...formStore.value,
                      [prompt.key]: value.value,
                    }
                    setFormStore("value", prompt.key, value.value)
                    void next(item()!.index, nextValue)
                  }}
                >
                  {(option) => (
                    <div class="w-full flex items-center gap-x-2">
                      <div class="w-4 h-2 rounded-[1px] bg-input-base shadow-xs-border-base flex items-center justify-center">
                        <div class="w-2.5 h-0.5 ml-0 bg-icon-strong-base hidden" data-slot="list-item-extra-icon" />
                      </div>
                      <span>{option.label}</span>
                      <span class="text-14-regular text-text-weak">{option.hint}</span>
                    </div>
                  )}
                </List>
              </div>
            </div>
          </Match>
        </Switch>
      </form>
    )
  }

  let listRef: ListRef | undefined
  function handleKey(e: KeyboardEvent) {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      return
    }
    if (e.key === "Escape") return
    listRef?.onKeyDown(e)
  }

  function MethodSelection() {
    return (
      <>
        <div class="text-14-regular text-text-base">
          {language.t("provider.connect.selectMethod", { provider: provider().name })}
        </div>
        <div>
          <List
            class="px-3"
            ref={(ref) => {
              listRef = ref
            }}
            items={methods}
            key={(m) => m?.label}
            onSelect={async (selected, index) => {
              if (!selected) return
              void selectMethod(index)
            }}
          >
            {(i) => (
              <div class="w-full flex items-center gap-x-2">
                <div class="w-4 h-2 rounded-[1px] bg-input-base shadow-xs-border-base flex items-center justify-center">
                  <div class="w-2.5 h-0.5 ml-0 bg-icon-strong-base hidden" data-slot="list-item-extra-icon" />
                </div>
                <span>{methodLabel(i)}</span>
              </div>
            )}
          </List>
        </div>
      </>
    )
  }

  function ApiAuthView() {
    const [formStore, setFormStore] = createStore({
      value: "",
      error: undefined as string | undefined,
    })

    async function handleSubmit(e: SubmitEvent) {
      e.preventDefault()

      const form = e.currentTarget as HTMLFormElement
      const formData = new FormData(form)
      const apiKey = formData.get("apiKey") as string

      if (!apiKey?.trim()) {
        setFormStore("error", language.t("provider.connect.apiKey.required"))
        return
      }

      setFormStore("error", undefined)
      await saveKey(apiKey)
      await complete()
    }

    return (
      <div class="flex flex-col gap-6">
        <div class="text-14-regular text-text-base">
          {language.t("provider.connect.apiKey.description", { provider: provider().name })}
        </div>
        <form onSubmit={handleSubmit} class="flex flex-col items-start gap-4">
          <TextField
            autofocus
            type="text"
            label={language.t("provider.connect.apiKey.label", { provider: provider().name })}
            placeholder={language.t("provider.connect.apiKey.placeholder")}
            name="apiKey"
            value={formStore.value}
            onChange={(v) => setFormStore("value", v)}
            validationState={formStore.error ? "invalid" : undefined}
            error={formStore.error}
          />
          <Button class="w-auto" type="submit" size="large" variant="primary">
            {language.t("common.continue")}
          </Button>
        </form>
      </div>
    )
  }

  function OAuthCodeView() {
    const [formStore, setFormStore] = createStore({
      value: "",
      error: undefined as string | undefined,
    })

    async function handleSubmit(e: SubmitEvent) {
      e.preventDefault()

      const form = e.currentTarget as HTMLFormElement
      const formData = new FormData(form)
      const code = formData.get("code") as string

      if (!code?.trim()) {
        setFormStore("error", language.t("provider.connect.oauth.code.required"))
        return
      }

      setFormStore("error", undefined)
      const result = await finishSignIn(code)
      if (result.ok) {
        await complete()
        return
      }
      setFormStore("error", formatError(result.error, language.t("provider.connect.oauth.code.invalid")))
    }

    return (
      <div class="flex flex-col gap-6">
        <div class="text-14-regular text-text-base">
          {language.t("provider.connect.oauth.code.visit.prefix")}
          <Link href={store.authorization!.url}>{language.t("provider.connect.oauth.code.visit.link")}</Link>
          {language.t("provider.connect.oauth.code.visit.suffix", { provider: provider().name })}
        </div>
        <form onSubmit={handleSubmit} class="flex flex-col items-start gap-4">
          <TextField
            autofocus
            type="text"
            label={language.t("provider.connect.oauth.code.label", { method: method()?.label ?? "" })}
            placeholder={language.t("provider.connect.oauth.code.placeholder")}
            name="code"
            value={formStore.value}
            onChange={(v) => setFormStore("value", v)}
            validationState={formStore.error ? "invalid" : undefined}
            error={formStore.error}
          />
          <Button class="w-auto" type="submit" size="large" variant="primary">
            {language.t("common.continue")}
          </Button>
        </form>
      </div>
    )
  }

  function OAuthAutoView() {
    onMount(waitForSignIn)

    return (
      <div class="flex flex-col gap-6">
        {/* OpenRouter opens the browser itself and shows no confirmation code to copy. */}
        <Show
          when={props.provider !== "openrouter"}
          fallback={
            <>
              <div class="text-14-regular text-text-base">
                {language.t("provider.connect.oauth.browser.prefix", { provider: provider().name })}
                <Link href={store.authorization!.url}>{language.t("provider.connect.oauth.browser.link")}</Link>
                {language.t("provider.connect.oauth.browser.suffix")}
              </div>
              <div class="text-14-regular text-text-base">{OPENROUTER_ACCOUNT_COPY}</div>
            </>
          }
        >
          <div class="text-14-regular text-text-base">
            {language.t("provider.connect.oauth.auto.visit.prefix")}
            <Link href={store.authorization!.url}>{language.t("provider.connect.oauth.auto.visit.link")}</Link>
            {language.t("provider.connect.oauth.auto.visit.suffix", { provider: provider().name })}
          </div>
          <TextField
            label={language.t("provider.connect.oauth.auto.confirmationCode")}
            class="font-mono"
            value={confirmationCode()}
            readOnly
            copyable
          />
        </Show>
        <div class="text-14-regular text-text-base flex items-center gap-4">
          <Spinner />
          <span>{language.t("provider.connect.status.waiting")}</span>
        </div>
      </div>
    )
  }

  return (
    <Dialog
      title={<IconButton icon="arrow-left" variant="ghost" onClick={goBack} aria-label={language.t("common.goBack")} />}
    >
      <div class="flex flex-col gap-6 px-2.5 pb-3">
        <div class="px-2.5 flex gap-4 items-center">
          <ProviderIcon id={props.provider} class="size-5 shrink-0 icon-strong-base" />
          <div class="text-16-medium text-text-strong">
            <Switch>
              <Match when={props.provider === "anthropic" && method()?.label?.toLowerCase().includes("max")}>
                {language.t("provider.connect.title.anthropicProMax")}
              </Match>
              <Match when={true}>{language.t("provider.connect.title", { provider: provider().name })}</Match>
            </Switch>
          </div>
        </div>
        <div class="px-2.5 pb-10 flex flex-col gap-6">
          <Show when={remoteOpenRouter()}>
            <p role="note" class="text-14-regular text-text-base">
              {OPENROUTER_REMOTE_COPY}
            </p>
          </Show>
          <div
            class="outline-none"
            onKeyDown={handleKey}
            tabIndex={0}
            autofocus={store.methodIndex === undefined ? true : undefined}
          >
            <Switch>
              <Match when={loading()}>
                <div class="text-14-regular text-text-base">
                  <div class="flex items-center gap-x-2">
                    <Spinner />
                    <span>{language.t("provider.connect.status.inProgress")}</span>
                  </div>
                </div>
              </Match>
              <Match when={methods().length === 0}>
                <div role="status" class="text-14-regular text-text-base">
                  {language.t("provider.connect.unavailable", { provider: provider().name })}
                </div>
              </Match>
              <Match when={store.methodIndex === undefined}>
                <MethodSelection />
              </Match>
              <Match when={store.state === "pending"}>
                <div class="text-14-regular text-text-base">
                  <div class="flex items-center gap-x-2">
                    <Spinner />
                    <span>{language.t("provider.connect.status.inProgress")}</span>
                  </div>
                </div>
              </Match>
              <Match when={store.state === "prompt"}>
                <AuthPromptsView />
              </Match>
              <Match when={store.state === "error"}>
                <div class="text-14-regular text-text-base">
                  <div class="flex items-center gap-x-2">
                    <Icon name="circle-ban-sign" class="text-icon-critical-base" />
                    <span>{language.t("provider.connect.status.failed", { error: store.error ?? "" })}</span>
                  </div>
                </div>
              </Match>
              <Match when={method()?.type === "api"}>
                <ApiAuthView />
              </Match>
              <Match when={method()?.type === "oauth"}>
                <Switch>
                  <Match when={store.authorization?.method === "code"}>
                    <OAuthCodeView />
                  </Match>
                  <Match when={store.authorization?.method === "auto"}>
                    <OAuthAutoView />
                  </Match>
                </Switch>
              </Match>
            </Switch>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
