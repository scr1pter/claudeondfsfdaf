// New pull request: the form at the top of the Overview page, and over an open pull request, where its board draws it
// plainer. What it holds and what it sends are today's model's, so closing it keeps the text.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { createEffect, createUniqueId, For, onMount, Show, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import type { BranchOption } from "@/components/session/branch-picker-rows"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { branchRows } from "../../header/branch-rows"
import { Check, ChevronDown, Cross, Pull } from "./icons"
import type { VectorscopeState } from "./state"

export const CREATE_FORM = "vectorscope-create-form"

type Props = { state: VectorscopeState; defaultBranch?: string; /** Over an open pull request. */ over?: boolean }

/** The form while it is open, and the pull request it made. */
export function NewPullRequest(props: Props & { off?: boolean }) {
  const language = useLanguage()
  const model = () => props.state.model
  // Over a pull request only one that was made from there: the Overview keeps the last one.
  const before = props.over ? untrack(() => model().createdUrl()) : undefined
  const made = () => {
    const url = model().createdUrl()
    return url && url !== before ? url : undefined
  }
  return (
    <>
      <Show when={model().createOpen() && !props.off}>
        <Form state={props.state} defaultBranch={props.defaultBranch} over={props.over} />
      </Show>
      <Show when={!model().createOpen() && made()}>
        {(url) => (
          <div data-vxs-part="vs-created" role="status">
            <span>{language.t("vxs.vectorscope.create.done")}</span>
            <a href={url()} target="_blank" rel="noopener noreferrer">
              {language.t("vxs.vectorscope.create.done.open")}
            </a>
          </div>
        )}
      </Show>
    </>
  )
}

function Form(props: Props) {
  const language = useLanguage()
  const model = () => props.state.model
  const title = createUniqueId()
  const body = createUniqueId()
  let field: HTMLInputElement | undefined
  const ready = () => Boolean(model().createTitle().trim()) && !model().busy()
  onMount(() => field?.focus())

  return (
    <form
      id={CREATE_FORM}
      aria-label={language.t("vxs.vectorscope.create")}
      data-vxs-part="vs-create"
      data-over={props.over ? "" : undefined}
      onSubmit={(event) => {
        if (ready()) return void model().createPr(event)
        event.preventDefault()
        // Its button is lit there from the start, and asks for the title.
        if (props.over && !model().busy()) field?.focus()
      }}
    >
      <div data-vxs-part="vs-create-head">
        <Show when={!props.over}>
          <span aria-hidden="true">
            <Pull />
          </span>
        </Show>
        <h2>{language.t("vxs.vectorscope.create")}</h2>
        <span data-vxs-part="vs-gap" />
        <button
          type="button"
          data-vxs-part="vs-icon-button"
          aria-label={language.t("vxs.vectorscope.create.close")}
          title={language.t("vxs.vectorscope.create.closeTip")}
          onClick={() => model().setCreateOpen(false)}
        >
          <Cross size={14} />
        </button>
      </div>
      <div data-vxs-part="vs-create-fields">
        <div data-wide="">
          <label for={title}>{language.t("vxs.vectorscope.create.title")}</label>
          <input
            ref={(el) => (field = el)}
            id={title}
            data-vxs-part="vs-field"
            type="text"
            autocomplete="off"
            maxlength={256}
            placeholder={language.t(
              props.over ? "vxs.vectorscope.create.title.hint.page" : "vxs.vectorscope.create.title.hint",
            )}
            value={model().createTitle()}
            onInput={(event) => model().setCreateTitle(event.currentTarget.value)}
          />
        </div>
        <div>
          <span aria-hidden="true">{language.t("vxs.vectorscope.create.base")}</span>
          <BaseBranch state={props.state} defaultBranch={props.defaultBranch} />
        </div>
      </div>
      <label for={body}>{language.t("vxs.vectorscope.create.body")}</label>
      <textarea
        id={body}
        data-vxs-part="vs-field"
        rows={3}
        maxlength={1_000_000}
        placeholder={language.t(
          props.over ? "vxs.vectorscope.create.body.hint.page" : "vxs.vectorscope.create.body.hint",
        )}
        value={model().createBody()}
        onInput={(event) => model().setCreateBody(event.currentTarget.value)}
      />
      <div data-vxs-part="vs-create-foot">
        <label>
          <input
            type="checkbox"
            checked={model().createDraft()}
            onChange={(event) => model().setCreateDraft(event.currentTarget.checked)}
          />
          {language.t("vxs.vectorscope.create.draft")}
        </label>
        <span data-vxs-part="vs-gap" />
        <VxsButton kind="ghost" onClick={() => model().setCreateOpen(false)}>
          {language.t("vxs.vectorscope.cancel")}
        </VxsButton>
        <VxsButton
          kind="primary"
          type="submit"
          data-vxs-part="vs-submit"
          aria-disabled={ready() || (props.over && !model().busy()) ? undefined : "true"}
          title={
            model().createTitle().trim()
              ? (model().busy() ?? language.t("vxs.vectorscope.create.submit.tip"))
              : language.t("vxs.vectorscope.create.submit.noTitle")
          }
        >
          {language.t("vxs.vectorscope.create.submit")}
        </VxsButton>
      </div>
    </form>
  )
}

// The branch the pull request merges into: one of this checkout's, or any name typed in, since the branch it merges
// into may exist on GitHub alone. What it shows is what is sent.
function BaseBranch(props: { state: VectorscopeState; defaultBranch?: string }) {
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const model = () => props.state.model
  const [store, setStore] = createStore({
    open: false,
    search: "",
    active: undefined as string | undefined,
    loading: false,
    branches: [] as BranchOption[],
  })
  let input: HTMLInputElement | undefined
  let list: HTMLDivElement | undefined
  let request = 0
  // The branch on the button is the one that is sent. The engine may have guessed the default branch's name, and
  // GitHub's own can be another one.
  createEffect(() => {
    if (props.defaultBranch && !model().createBase()) model().setCreateBase(props.defaultBranch)
  })
  const shown = () => model().createBase().trim() || language.t("vxs.vectorscope.create.base.default")
  const typed = () => store.search.trim()
  const rows = () => {
    const names = branchRows(store.branches, store.search).branches.map((branch) => branch.name)
    return typed() && !names.includes(typed()) ? [...names, typed()] : names
  }
  const known = (name: string) => store.branches.some((branch) => branch.name === name)
  const active = () => (store.active && rows().includes(store.active) ? store.active : typed() ? rows()[0] : undefined)

  const load = () => {
    const directory = props.state.repository()
    if (!directory) return
    const id = ++request
    setStore("loading", true)
    void serverSDK()
      .createClient({ directory, throwOnError: true })
      .vcs.branches()
      .then(
        (result) => {
          if (id === request) setStore({ branches: [...(result.data?.branches ?? [])], loading: false })
        },
        // Without the list any name can still be typed, as it always could.
        () => {
          if (id === request) setStore("loading", false)
        },
      )
  }
  const setOpen = (open: boolean) => {
    setStore({ open, search: "", active: undefined })
    if (open) load()
  }
  const choose = (name: string) => {
    model().setCreateBase(name)
    setOpen(false)
  }
  const move = (delta: number) => {
    const names = rows()
    if (!names.length) return
    const at = active() === undefined ? -1 : names.indexOf(active()!)
    const next = names[at < 0 ? (delta > 0 ? 0 : names.length - 1) : (at + delta + names.length) % names.length]!
    setStore("active", next)
    queueMicrotask(() =>
      list?.querySelector(`[data-branch="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }),
    )
  }

  return (
    <VxsPopover open={store.open} onOpenChange={setOpen} placement="bottom-end" gutter={6}>
      <VxsPopoverTrigger
        type="button"
        data-vxs-part="vs-base"
        aria-label={language.t("vxs.vectorscope.create.base.aria", { branch: shown() })}
        title={language.t("vxs.vectorscope.create.base.tip")}
      >
        <span>{shown()}</span>
        <span aria-hidden="true">
          <ChevronDown />
        </span>
      </VxsPopoverTrigger>
      <VxsPopoverContent
        width={280}
        aria-label={language.t("vxs.vectorscope.create.base.tip")}
        data-vxs-vectorscope-surface
        onOpenAutoFocus={(event: Event) => {
          event.preventDefault()
          input?.focus()
        }}
      >
        <input
          ref={(el) => (input = el)}
          data-vxs-part="vs-field"
          type="search"
          maxlength={255}
          spellcheck={false}
          autocomplete="off"
          autocapitalize="off"
          aria-label={language.t("vxs.vectorscope.create.base.search")}
          placeholder={language.t("vxs.vectorscope.create.base.search")}
          value={store.search}
          onInput={(event) => setStore({ search: event.currentTarget.value, active: undefined })}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault()
              move(event.key === "ArrowDown" ? 1 : -1)
            }
            if (event.key !== "Enter" || event.isComposing) return
            event.preventDefault()
            const name = active()
            if (name) choose(name)
          }}
        />
        <div ref={(el) => (list = el)} data-vxs-part="vs-branches">
          <For
            each={rows()}
            fallback={
              <p>
                {language.t(store.loading ? "vxs.vectorscope.create.base.loading" : "vxs.vectorscope.create.base.none")}
              </p>
            }
          >
            {(name) => (
              <button
                type="button"
                data-branch={name}
                data-active={active() === name ? "" : undefined}
                aria-current={shown() === name ? "true" : undefined}
                onClick={() => choose(name)}
              >
                <span>{known(name) ? name : language.t("vxs.vectorscope.create.base.use", { branch: name })}</span>
                <Show when={shown() === name}>
                  <Check size={14} />
                </Show>
              </button>
            )}
          </For>
        </div>
      </VxsPopoverContent>
    </VxsPopover>
  )
}
