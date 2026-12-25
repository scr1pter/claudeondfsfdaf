// The message box of an installed agent's session (AgentDashboard view=agent): the chat's box and chips, with only what
// such an agent has. No mode, effort or speed, and no Codium ring: it runs on the user's own account with its maker.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { getFilename } from "@vectordevai/core/util/path"
import { createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { pickAttachmentFiles } from "@/components/prompt-input/files"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { externalRuntimeModelName, externalRuntimeModelState } from "@/features/agents/external-runtime-models"
import type { ExternalRuntime } from "@/features/agents/external-runtimes"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { dictationAvailable, startDictation, type DictationHandle } from "@/services/dictation"
import { showToast } from "@/utils/toast"
import { homePath } from "../../../composer/home-path"
import { RevealRow } from "../../../composer/where-chips"
import { HostChip } from "../../../composer/where-chips"
import { CustomModelDialog } from "./custom-model"
import type { AgentRecord, InstalledAgentHost } from "./host"
import { hasContext } from "./model"

const MODEL_CHIP = '[data-action="external-agent-model"]'

export function AgentComposer(props: {
  record: AgentRecord
  host: InstalledAgentHost
  name: string
  /** Opens what Vector gave the agent. */
  onContext: () => void
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const command = useCommand()
  const sdk = useSDK()
  const [field, setField] = createSignal<HTMLTextAreaElement>()
  const value = () => props.host.draft(props.record.id)
  const running = () => props.host.running(props.record)
  const canSend = () => Boolean(value().trim()) && !running() && !props.host.sending()
  const send = () => {
    if (canSend()) props.host.send(props.record.id)
  }
  // Read at the moment it is needed: a file or a transcript can arrive after more was typed.
  const append = (text: string, joint: string) => {
    const draft = value().trimEnd()
    props.host.setDraft(props.record.id, draft ? `${draft}${joint}${text}` : text)
    requestAnimationFrame(() => {
      const box = field()
      box?.focus()
      box?.setSelectionRange(box.value.length, box.value.length)
    })
  }

  // Every agent can read its own folder. Whether it may read outside it is up to its own sandbox or permissions, and a
  // run without a screen can't ask, so only a file that is in the folder with the same content is named.
  const inCopy = async (file: File, path: string) => {
    const own = relativeTo(props.record.isolatedPath, path)
    if (own !== path) return own
    const relative = relativeTo(props.record.sourcePath, path)
    if (relative === path) return undefined
    const copy = await sdk()
      .client.file.read({ path: relative })
      .then(
        (answer) => answer.data,
        () => undefined,
      )
    // A missing file reads as an empty one.
    if (!copy?.content) return undefined
    return (await sameContent(file, copy)) ? relative : undefined
  }

  const attach = () => {
    const pathOf = platform.getPathForFile
    if (!platform.openAttachmentPickerDialog || !pathOf)
      return void showToast({
        title: language.t("vxs.agentSession.attach.unavailable"),
        description: language.t("vxs.agentSession.attach.unavailable.detail", { name: props.name }),
      })
    pickAttachmentFiles({
      picker: platform.openAttachmentPickerDialog,
      directory: () => props.record.sourcePath,
      fallback: () => {},
      onFile: async (file) => {
        const path = pathOf(file)
        const named = path && (await inCopy(file, path))
        if (named) return append(named, "\n")
        showToast({
          title: language.t("vxs.agentSession.attach.missing", { file: file.name }),
          description: language.t("vxs.agentSession.attach.missing.detail", { name: props.name }),
        })
      },
      onError: (error) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        }),
    })
  }

  command.register("vector-signature-agent-composer", () => [
    {
      id: "file.attach",
      title: language.t("vxs.agentSession.attach"),
      category: language.t("command.category.file"),
      keybind: "mod+u",
      onSelect: attach,
    },
  ])

  return (
    <form
      data-vxs-agent="composer"
      data-agent-chat-composer
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <div data-vxs-composer="box">
        <VxsTooltip label={language.t("vxs.agentSession.attach")} keys={command.keybind("file.attach")} placement="top">
          <VxsIconButton
            data-action="prompt-attach"
            label={language.t("vxs.agentSession.attach")}
            name="plus"
            size={28}
            onClick={attach}
          />
        </VxsTooltip>
        <textarea
          ref={setField}
          data-slot="editor"
          rows={1}
          aria-label={language.t("vxs.agentSession.input", { name: props.name })}
          placeholder={language.t("vxs.agentSession.input.placeholder")}
          value={value()}
          onInput={(event) => props.host.setDraft(props.record.id, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
            event.preventDefault()
            send()
          }}
        />
        <div data-slot="end">
          <Show when={dictationAvailable()}>
            <Mic onText={(text) => append(text, " ")} />
          </Show>
          <Show
            when={running()}
            fallback={
              <VxsTooltip label={language.t("vxs.agentSession.send")} keys="↵" placement="top">
                <button
                  type="submit"
                  data-component="vxs-send"
                  data-kind="send"
                  disabled={!canSend()}
                  aria-label={language.t("vxs.agentSession.send.aria", { name: props.name })}
                >
                  <VxsIcon name="arrow-up" size={14} />
                </button>
              </VxsTooltip>
            }
          >
            <VxsTooltip label={language.t("vxs.agentSession.stop", { name: props.name })} placement="top">
              <button
                type="button"
                data-component="vxs-send"
                data-kind="stop"
                aria-label={language.t("vxs.agentSession.stop", { name: props.name })}
                onClick={() => props.host.stop(props.record.id)}
              >
                <span data-slot="square" aria-hidden="true" />
              </button>
            </VxsTooltip>
          </Show>
        </div>
      </div>
      <div data-component="vxs-chip-row">
        <div data-part="where">
          <HostChip />
          <RepositoryChip path={props.record.sourcePath} />
        </div>
        <div data-part="how">
          <div data-part="how-inner">
            <AgentModelChip record={props.record} host={props.host} name={props.name} />
          </div>
          <AgentContext record={props.record} onContext={props.onContext} />
        </div>
      </div>
      <Show
        when={
          !running() && !props.record.externalSessionId && props.record.turns?.some((turn) => turn.role === "agent")
        }
      >
        <p data-slot="notice">{language.t("vxs.agentSession.summaryNext")}</p>
      </Show>
    </form>
  )
}

/** Its maker reports no context window, so the ring has no arc: it opens what Vector gave the agent. */
function AgentContext(props: { record: AgentRecord; onContext: () => void }) {
  const language = useLanguage()
  return (
    <Show when={hasContext(props.record)}>
      <div data-part="usage">
        <button
          type="button"
          data-component="vxs-header-control"
          data-vxs-part="ring"
          aria-label={language.t("vxs.agentSession.context.view")}
          title={language.t("vxs.agentSession.context.tip", {
            tokens: (props.record.contextTokenEstimate ?? 0).toLocaleString(),
          })}
          onClick={() => props.onContext()}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle data-vxs-part="ring-track" cx="7" cy="7" r="5.5" fill="none" stroke-width="2" />
          </svg>
        </button>
      </div>
    </Show>
  )
}

/** What stands in the message box's place while the agent takes no message, with the ring under it. */
export function AgentNotice(props: { record: AgentRecord; onContext: () => void; children: JSX.Element }) {
  return (
    <div data-vxs-agent="composer">
      {props.children}
      <Show when={hasContext(props.record)}>
        <div data-component="vxs-chip-row">
          <div data-part="how">
            <AgentContext record={props.record} onContext={props.onContext} />
          </div>
        </div>
      </Show>
    </div>
  )
}

function relativeTo(root: string, path: string) {
  const base = root.replace(/[\\/]+$/, "")
  if (!path.startsWith(base) || !/^[\\/]/.test(path.slice(base.length))) return path
  return path.slice(base.length + 1)
}

/** Line endings aside: Git may write them differently in the copy. */
async function sameContent(file: File, copy: { type: "text" | "binary"; content: string }) {
  if (copy.type === "text")
    return (await file.text()).replaceAll("\r\n", "\n") === copy.content.replaceAll("\r\n", "\n")
  const bytes = new Uint8Array(await file.arrayBuffer())
  const held = atob(copy.content)
  return held.length === bytes.length && bytes.every((byte, index) => byte === held.charCodeAt(index))
}

/** One dictation at a time; the button stops the one that is on. */
function Mic(props: { onText: (text: string) => void }) {
  const language = useLanguage()
  // Asked of the engine only when the mic is pressed.
  const zdr = useZdrStatus({ when: () => false })
  const [on, setOn] = createSignal(false)
  let handle: DictationHandle | undefined
  let starting = false
  let gone = false
  onCleanup(() => {
    gone = true
    handle?.cancel()
  })
  const toggle = async () => {
    if (handle) return handle.stop()
    if (starting) return
    starting = true
    const next = await startDictation({
      hold: zdr.holdNow,
      onState: (state) => !gone && setOn(state !== "idle"),
      onFinal: (text) => {
        handle = undefined
        if (!gone && text.trim()) props.onText(text.trim())
      },
      onError: (message) => {
        handle = undefined
        if (!gone) showToast({ title: "Dictation", description: message })
      },
    }).finally(() => {
      starting = false
    })
    if (gone) return next?.cancel()
    handle = next
  }
  const label = () => language.t(on() ? "vxs.composer.dictation.stop" : "vxs.composer.dictation.start")
  return (
    <VxsTooltip label={label()} placement="top">
      <VxsIconButton
        data-action="prompt-mic"
        aria-pressed={on()}
        open={on()}
        label={label()}
        name="mic"
        size={28}
        onClick={() => void toggle()}
      />
    </VxsTooltip>
  )
}

/** The repository this agent's workspace was made from. The composer's own chip reads the folder of a chat instead. */
function RepositoryChip(props: { path: string }) {
  const language = useLanguage()
  const serverSync = useServerSync()
  const name = () => getFilename(props.path) || props.path
  const path = () => homePath(props.path, serverSync().data.path.home)
  return (
    <VxsMenu placement="top-start" modal={false}>
      <VxsTooltip label={language.t("vxs.agentSession.repository.tip", { path: path() })} placement="top">
        <VxsMenuTrigger
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-chip="project"
          aria-label={language.t("vxs.agentSession.repository", { name: name() })}
        >
          <span data-slot="label">{name()}</span>
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent data-vxs-chips="project" width={240} label={language.t("vxs.agentSession.repository.menu")}>
        <div data-vxs-chips="project-head">
          <span data-slot="name">{name()}</span>
          <span data-slot="path">{path()}</span>
        </div>
        <VxsMenuSeparator />
        <RevealRow path={props.path} />
        <VxsMenuItem onSelect={() => void navigator.clipboard.writeText(props.path)}>
          {language.t("vxs.composer.project.copy")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** How long the menu's search waits for the next letter (Kobalte's own time). */
const SEARCH_MS = 500

/**
 * The agent's own models, in the small menu of the board; typing jumps to a model, as in every menu. It stays usable
 * while a turn runs, which keeps its model.
 */
function AgentModelChip(props: { record: AgentRecord; host: InstalledAgentHost; name: string }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const command = useCommand()
  // "Choose model" of a chat is not registered on this page.
  command.register("vector-signature-agent-model", () => [
    {
      id: "model.choose",
      title: language.t("command.model.choose"),
      description: language.t("command.model.choose.description"),
      category: language.t("command.category.model"),
      keybind: "mod+'",
      onSelect: () => setOpen(true),
    },
  ])
  const runtime = () => props.record.runtime as ExternalRuntime
  const model = () => externalRuntimeModelName(runtime(), props.record.runtimeModel)
  const listed = externalRuntimeModelState({
    runtime,
    current: () => props.record.runtimeModel,
    recent: () => props.host.recentModels(runtime()),
    set: (value) => props.host.setModel(props.record.id, value),
  })
  // An agent at work changes its record all the time; rows that are made anew would lose the focus.
  const models = createMemo(listed.list, undefined, {
    equals: (a, b) => a.length === b.length && a.every((item, i) => item.id === b[i]!.id && item.name === b[i]!.name),
  })
  // The menu's search takes letters, but a row takes Space as a pick. While a name is typed Space is part of it: the
  // rows are searched by their names without spaces.
  let typed = 0
  const keepTyping = (event: KeyboardEvent) => {
    if (event.key === " " && event.timeStamp - typed < SEARCH_MS) {
      event.preventDefault()
      event.stopPropagation()
      typed = event.timeStamp
      return
    }
    if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey) typed = event.timeStamp
  }
  // The menu has just opened: no key and no pointer has been in it.
  let fresh = false
  const currentRow = (list: Element) => list.querySelector<HTMLElement>('[aria-checked="true"]')
  const [custom, setCustom] = createSignal(false)
  const closeCustom = () => {
    setCustom(false)
    // The menu that opened the dialog is gone, so nothing hands the focus back to its chip.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(MODEL_CHIP)?.focus())
  }
  return (
    <>
      <Show when={custom()}>
        <CustomModelDialog
          record={props.record}
          host={props.host}
          name={props.name}
          onUse={(id) => listed.set({ providerID: runtime(), modelID: id })}
          onClose={closeCustom}
        />
      </Show>
      <VxsMenu open={open()} onOpenChange={setOpen} placement="top-end" modal={false}>
        <VxsTooltip
          label={language.t(
            props.host.running(props.record) ? "vxs.agentSession.model.next" : "vxs.agentSession.model",
            {
              model: model(),
            },
          )}
          placement="top"
        >
          <VxsMenuTrigger
            type="button"
            data-component="vxs-chip"
            data-kind="blend"
            data-chip="model"
            data-action="external-agent-model"
            aria-label={language.t("vxs.agentSession.model.aria", { name: props.name, model: model() })}
          >
            <span data-slot="label">{model()}</span>
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent
          data-vxs-agent="models"
          width={260}
          label={language.t("vxs.agentSession.models")}
          // The dialog of the last row takes the focus instead.
          onCloseAutoFocus={(event: Event) => custom() && event.preventDefault()}
        >
          <VxsMenuRadioGroup
            value={listed.current()?.id}
            onChange={(id) => listed.set({ providerID: runtime(), modelID: id })}
          >
            <VxsMenuHeading>{language.t("vxs.agentSession.models")}</VxsMenuHeading>
            <div
              data-slot="list"
              role="presentation"
              ref={(el) => {
                // On the way down, so before the row hears the key.
                el.addEventListener("keydown", keepTyping, true)
                fresh = true
                // The menu scrolls itself to its rows, not this list in it.
                requestAnimationFrame(() => {
                  currentRow(el)?.scrollIntoView({ block: "nearest" })
                  const menu = el.closest('[data-vxs="menu"]')
                  for (const type of ["keydown", "pointermove"])
                    menu?.addEventListener(type, () => (fresh = false), { capture: true, once: true })
                })
              }}
              onFocusIn={(event) => {
                const list = event.currentTarget
                // Opened by key, the menu takes its first row. The current model is where the person is.
                if (fresh) {
                  fresh = false
                  queueMicrotask(() => currentRow(list)?.focus())
                  return
                }
                // Only by key: a row under the pointer that scrolls would bring the next one under it.
                if (list.closest("[data-nav]")?.getAttribute("data-nav") === "key")
                  event.target.scrollIntoView({ block: "nearest" })
              }}
            >
              <For each={models()}>
                {(item) => (
                  <VxsMenuRadioItem value={item.id} textValue={item.name.replace(/\s+/g, "")}>
                    {item.name}
                  </VxsMenuRadioItem>
                )}
              </For>
            </div>
          </VxsMenuRadioGroup>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => setCustom(true)}>{language.t("vxs.agentSession.model.custom")}</VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </>
  )
}
