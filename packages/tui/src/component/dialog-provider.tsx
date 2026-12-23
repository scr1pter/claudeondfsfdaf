import open from "open"
import { createMemo, createSignal, onMount, Show } from "solid-js"
import { useSync } from "../context/sync"
import { filter, map, pipe, sortBy } from "remeda"
import { DialogSelect } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useSDK } from "../context/sdk"
import { DialogPrompt } from "../ui/dialog-prompt"
import { Link } from "../ui/link"
import { useTheme } from "../context/theme"
import { TextAttributes } from "@opentui/core"
import type { ProviderAuthAuthorization, ProviderAuthMethod } from "@vectordevai/sdk/v2"
import { DialogModel } from "./dialog-model"
import { useToast } from "../ui/toast"
import { useConnected } from "./use-connected"
import { useBindings } from "../keymap"
import { useClipboard } from "../context/clipboard"
import { isHiddenProvider, offInLocal } from "../util/model"
import {
  COPILOT_SIGN_IN,
  providerAllowed,
  providerEnabled,
  providerRuntimeEnabled,
} from "@vectordevai/schema/provider-policy"
import { saveCustomProviderCredential } from "./custom-provider-credential"
import { DialogLocalServers } from "./dialog-local"
import { OPENROUTER_REMOTE_COPY } from "@vectordevai/core/free-model-choice"

const PROVIDER_PRIORITY: Record<string, number> = {
  openai: 2,
  ...(COPILOT_SIGN_IN ? { "github-copilot": 3 } : {}),
  anthropic: 4,
  google: 5,
}

const CUSTOM_PROVIDER_OPTION_VALUE = "__vector_custom_provider__"
const LOCAL_SERVERS_OPTION_VALUE = "__vector_local_servers__"
const CUSTOM_PROVIDER_ID = /^[a-z0-9][a-z0-9-_]*$/

type ProviderOptionBase = {
  title: string
  value: string
  description?: string
  category: string
}

type ProviderOption =
  | (ProviderOptionBase & {
      type: "provider"
      providerID: string
    })
  | (ProviderOptionBase & {
      type: "custom"
    })
  | (ProviderOptionBase & {
      type: "local"
    })

export function providerOptions(
  list: { id: string; name: string; source?: string; options?: { vectorOAuthPlugin?: unknown } }[],
): ProviderOption[] {
  return [
    ...pipe(
      list,
      filter((provider) => provider.id !== "vector" && !isHiddenProvider(provider.id, provider)),
      sortBy(
        (x) => PROVIDER_PRIORITY[x.id] ?? 99,
        (x) => x.name.toLowerCase(),
        (x) => x.id,
      ),
      map((provider) => ({
        type: "provider" as const,
        title: provider.name,
        value: provider.id,
        providerID: provider.id,
        description: {
          anthropic: "(API key)",
          openai: "(API key)",
        }[provider.id],
        category: provider.id in PROVIDER_PRIORITY ? "Popular" : "Providers",
      })),
    ),
    {
      type: "local",
      title: "Models on this computer (Vector Local)",
      value: LOCAL_SERVERS_OPTION_VALUE,
      description: "Ollama, LM Studio, vLLM, llama.cpp or SGLang running here",
      category: "Providers",
    },
    {
      type: "custom",
      title: "Other",
      value: CUSTOM_PROVIDER_OPTION_VALUE,
      description: "New custom provider credential",
      category: "Providers",
    },
  ]
}

export function normalizeCustomProviderID(value: string, existing: readonly string[] = []) {
  const providerID = value.trim().replace(/^@ai-sdk\//, "")
  if (
    !CUSTOM_PROVIDER_ID.test(providerID) ||
    !providerEnabled(providerID) ||
    providerAllowed(providerID) ||
    existing.includes(providerID)
  )
    return
  return providerID
}

export function createDialogProviderOptions(input?: {
  preferredMethod?: "oauth"
  onConnected?: () => void | Promise<void>
}) {
  const sync = useSync()
  const dialog = useDialog()
  const sdk = useSDK()
  const toast = useToast()
  const { theme } = useTheme()
  const onboarded = useConnected()

  async function promptCustomProviderID(): Promise<string | undefined> {
    const value = await DialogPrompt.show(dialog, "Other", {
      placeholder: "A unique provider ID, such as myprovider",
      description: () => (
        <text fg={theme.textMuted}>
          Use a new provider ID. This stores a credential; configure its endpoint and models in vector.json.
        </text>
      ),
    })
    if (value === null) return

    const providerID = normalizeCustomProviderID(value, [
      ...sync.data.provider_next.all.map((provider) => provider.id),
      ...sync.data.provider_next.connected,
      ...Object.keys(sync.data.config.provider ?? {}),
      ...(sync.data.config.disabled_providers ?? []),
    ])
    if (providerID) return providerID

    toast.show({
      variant: "error",
      message: "Choose an unused provider ID with lowercase letters, numbers, hyphens, or underscores.",
    })
    return promptCustomProviderID()
  }

  const options = createMemo(() => {
    return pipe(
      providerOptions(sync.data.provider_next.all),
      map((provider) => {
        if (provider.type === "local")
          return {
            title: provider.title,
            value: provider.value,
            description: provider.description,
            category: provider.category,
            onSelect() {
              dialog.replace(() => <DialogLocalServers />)
            },
          }
        if (provider.type === "custom") {
          return {
            title: provider.title,
            value: provider.value,
            description: provider.description,
            category: provider.category,
            async onSelect() {
              const providerID = await promptCustomProviderID()
              if (!providerID) return
              return dialog.replace(() => <ApiMethod providerID={providerID} title="API key" custom />)
            },
          }
        }

        const providerID = provider.providerID
        const connected = sync.data.provider_next.connected.includes(providerID)

        return {
          title: provider.title,
          value: provider.value,
          description: provider.description,
          category: provider.category,
          gutter: connected && onboarded() ? () => <text fg={theme.success}>✓</text> : undefined,
          async onSelect() {
            const remoteOpenRouter =
              providerID === "openrouter" &&
              !["localhost", "127.0.0.1", "[::1]", "vector.internal"].includes(new URL(sdk.url).hostname)
            const methods = providerRuntimeEnabled(
              providerID,
              sync.data.provider_next.all.find((item) => item.id === providerID),
            )
              ? (sync.data.provider_auth[providerID] ??
                (providerEnabled(providerID) ? [{ type: "api" as const, label: "API key" }] : []))
              : []
            if (methods.length === 0) {
              toast.show({
                variant: "info",
                message: `${provider.title} sign-in is currently paused in Vector. Choose another provider.`,
              })
              return
            }
            const preferred = input?.preferredMethod
              ? methods.findIndex((method) => method.type === (remoteOpenRouter ? "api" : input.preferredMethod))
              : -1
            if (remoteOpenRouter) toast.show({ variant: "info", message: OPENROUTER_REMOTE_COPY })
            let index: number | null = preferred >= 0 ? preferred : 0
            if (methods.length > 1 && preferred < 0) {
              index = await new Promise<number | null>((resolve) => {
                dialog.replace(
                  () => (
                    <DialogSelect
                      title="Select auth method"
                      options={methods.map((x, index) => ({
                        title: x.label,
                        value: index,
                      }))}
                      onSelect={(option) => resolve(option.value)}
                    />
                  ),
                  () => resolve(null),
                )
              })
            }
            if (index == null) return
            const method = methods[index]
            if (!method) return
            if (method.type === "oauth") {
              if (remoteOpenRouter) return
              let inputs: Record<string, string> | undefined
              if (method.prompts?.length) {
                const value = await PromptsMethod({
                  dialog,
                  prompts: method.prompts,
                })
                if (!value) return
                inputs = value
              }

              const result = await sdk.client.provider.oauth.authorize({
                providerID,
                method: index,
                inputs,
              })
              if (result.error) {
                toast.show({
                  variant: "error",
                  message: JSON.stringify(result.error),
                })
                dialog.clear()
                return
              }
              if (result.data?.method === "code") {
                dialog.replace(() => (
                  <CodeMethod
                    providerID={providerID}
                    title={method.label}
                    index={index}
                    authorization={result.data!}
                    onConnected={input?.onConnected}
                  />
                ))
              }
              if (result.data?.method === "auto") {
                if (input?.preferredMethod === "oauth") void open(result.data.url).catch(() => {})
                dialog.replace(() => (
                  <AutoMethod
                    providerID={providerID}
                    title={method.label}
                    index={index}
                    authorization={result.data!}
                    onConnected={input?.onConnected}
                  />
                ))
              }
            }
            if (method.type === "api") {
              let metadata: Record<string, string> | undefined
              if (method.prompts?.length) {
                const value = await PromptsMethod({ dialog, prompts: method.prompts })
                if (!value) return
                metadata = value
              }
              return dialog.replace(() => (
                <ApiMethod
                  providerID={providerID}
                  title={method.label}
                  metadata={metadata}
                  onConnected={input?.onConnected}
                />
              ))
            }
          },
        }
      }),
    )
  })
  return options
}

export function DialogProvider() {
  const options = createDialogProviderOptions()
  const sync = useSync()
  const { theme } = useTheme()
  // A provider Vector Local keeps off stays off however it is connected, so say which and why under the list.
  const off = createMemo(() => offInLocal(sync.data.provider_next.unavailable))
  return (
    <DialogSelect
      title="Connect a provider"
      options={options()}
      footer={
        off().length > 0 ? (
          <box paddingBottom={1}>
            <text fg={theme.textMuted}>{off().join("\n")}</text>
          </box>
        ) : undefined
      }
    />
  )
}

interface AutoMethodProps {
  onConnected?: () => void | Promise<void>
  index: number
  providerID: string
  title: string
  authorization: ProviderAuthAuthorization
}
function AutoMethod(props: AutoMethodProps) {
  const { theme } = useTheme()
  const sdk = useSDK()
  const dialog = useDialog()
  const sync = useSync()
  const toast = useToast()
  const clipboard = useClipboard()

  useBindings(() => ({
    bindings: [
      {
        key: "c",
        desc: "Copy provider code",
        group: "Dialog",
        cmd: () => {
          const code =
            props.authorization.instructions.match(/[A-Z0-9]{4}-[A-Z0-9]{4,5}/)?.[0] ?? props.authorization.url
          clipboard
            .write?.(code)
            .then(() => toast.show({ message: "Copied to clipboard", variant: "info" }))
            .catch(toast.error)
        },
      },
    ],
  }))

  onMount(async () => {
    const result = await sdk.client.provider.oauth.callback({
      providerID: props.providerID,
      method: props.index,
    })
    if (result.error) {
      toast.show({
        variant: "error",
        message:
          "name" in result.error && result.error.name === "ProviderAuthOauthCallbackFailed"
            ? "OAuth authorization failed. Try /connect again."
            : JSON.stringify(result.error),
      })
      dialog.clear()
      return
    }
    await sdk.client.instance.dispose()
    await sync.bootstrap()
    if (props.onConnected) {
      dialog.clear()
      await props.onConnected()
      return
    }
    dialog.replace(() => <DialogModel providerID={props.providerID} />)
  })

  return (
    <box paddingLeft={2} paddingRight={2} gap={1} paddingBottom={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text attributes={TextAttributes.BOLD} fg={theme.text}>
          {props.title}
        </text>
        <text fg={theme.textMuted} onMouseUp={() => dialog.clear()}>
          esc
        </text>
      </box>
      <box gap={1}>
        <Link href={props.authorization.url} fg={theme.primary} />
        <text fg={theme.textMuted}>{props.authorization.instructions}</text>
      </box>
      <text fg={theme.textMuted}>Waiting for authorization...</text>
      <text fg={theme.text}>
        c <span style={{ fg: theme.textMuted }}>copy</span>
      </text>
    </box>
  )
}

interface CodeMethodProps {
  onConnected?: () => void | Promise<void>
  index: number
  title: string
  providerID: string
  authorization: ProviderAuthAuthorization
}
function CodeMethod(props: CodeMethodProps) {
  const { theme } = useTheme()
  const sdk = useSDK()
  const sync = useSync()
  const dialog = useDialog()
  const [error, setError] = createSignal(false)

  return (
    <DialogPrompt
      title={props.title}
      placeholder="Authorization code"
      onConfirm={async (value) => {
        const { error } = await sdk.client.provider.oauth.callback({
          providerID: props.providerID,
          method: props.index,
          code: value,
        })
        if (!error) {
          await sdk.client.instance.dispose()
          await sync.bootstrap()
          if (props.onConnected) {
            dialog.clear()
            await props.onConnected()
            return
          }
          dialog.replace(() => <DialogModel providerID={props.providerID} />)
          return
        }
        setError(true)
      }}
      description={() => (
        <box gap={1}>
          <text fg={theme.textMuted}>{props.authorization.instructions}</text>
          <Link href={props.authorization.url} fg={theme.primary} />
          <Show when={error()}>
            <text fg={theme.error}>Invalid code</text>
          </Show>
        </box>
      )}
    />
  )
}

interface ApiMethodProps {
  onConnected?: () => void | Promise<void>
  providerID: string
  title: string
  metadata?: Record<string, string>
  custom?: boolean
}
function ApiMethod(props: ApiMethodProps) {
  const dialog = useDialog()
  const sdk = useSDK()
  const sync = useSync()
  const toast = useToast()
  const { theme } = useTheme()

  return (
    <DialogPrompt
      title={props.title}
      placeholder="API key"
      onConfirm={async (value) => {
        if (!value) return
        const save = props.custom
          ? saveCustomProviderCredential(sdk.client, props.providerID, value)
          : sdk.client.auth.set(
              {
                providerID: props.providerID,
                auth: { type: "api", key: value, ...(props.metadata ? { metadata: props.metadata } : {}) },
              },
              { throwOnError: true },
            )
        const saved = await save
          .then(() => true)
          .catch((error: unknown) => {
            toast.error(error)
            return false
          })
        if (!saved) return
        await sdk.client.instance.dispose()
        await sync.bootstrap()
        if (props.custom && !sync.data.provider_next.all.some((provider) => provider.id === props.providerID)) {
          toast.show({
            variant: "info",
            message: `Saved credential for ${props.providerID}. Configure it in vector.json to use it.`,
          })
          dialog.clear()
          return
        }
        if (props.onConnected) {
          dialog.clear()
          await props.onConnected()
          return
        }
        dialog.replace(() => <DialogModel providerID={props.providerID} />)
      }}
    />
  )
}

interface PromptsMethodProps {
  dialog: ReturnType<typeof useDialog>
  prompts: NonNullable<ProviderAuthMethod["prompts"]>[number][]
}
async function PromptsMethod(props: PromptsMethodProps) {
  const inputs: Record<string, string> = {}
  for (const prompt of props.prompts) {
    if (prompt.when) {
      const value = inputs[prompt.when.key]
      if (value === undefined) continue
      const matches = prompt.when.op === "eq" ? value === prompt.when.value : value !== prompt.when.value
      if (!matches) continue
    }

    if (prompt.type === "select") {
      const value = await new Promise<string | null>((resolve) => {
        props.dialog.replace(
          () => (
            <DialogSelect
              title={prompt.message}
              options={prompt.options.map((x) => ({
                title: x.label,
                value: x.value,
                description: x.hint,
              }))}
              onSelect={(option) => resolve(option.value)}
            />
          ),
          () => resolve(null),
        )
      })
      if (value === null) return null
      inputs[prompt.key] = value
      continue
    }

    const value = await new Promise<string | null>((resolve) => {
      props.dialog.replace(
        () => (
          <DialogPrompt title={prompt.message} placeholder={prompt.placeholder} onConfirm={(value) => resolve(value)} />
        ),
        () => resolve(null),
      )
    })
    if (value === null) return null
    inputs[prompt.key] = value
  }
  return inputs
}
