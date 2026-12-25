// The push dialog's parts (SessionTools board, overlay=push and push-new), the same for GitHub and GitLab: the account,
// the destination, the commit message with the memory check, the result and the sign-in with a one-time code. The two
// dialogs (github-push.tsx, gitlab-push.tsx) hand in today's logic as a `PushSource`.
import { useDialogContext } from "@kobalte/core/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { checkCommitMessage, commitWarning } from "@/pages/session/commit-check"
import type { VxsKey } from "@/signature/i18n"
import { DiamondGlyph } from "../../sidebar/glyphs"
import { CheckRing } from "../vectorscope/icons"
import { CloseButton, LabelledField, moveRadio, RadioMark, radioStop } from "./frame"

export type PushHost = "github" | "gitlab"

type HostWord<K> = K extends `vxs.dialogs.push.github.${infer Word}` ? Word : never

/** The GitHub or the GitLab wording of one label. */
export const pushKey = (host: PushHost, word: HostWord<VxsKey>) => `vxs.dialogs.push.${host}.${word}` as const

export type PushSource = {
  host: PushHost
  projectPath: string
  account: () => { login?: string }
  signOut: () => Promise<void>
  /** The repositories that match the search; undefined while they load. */
  repos: () => { id: string; name: string; private: boolean; when?: string; pick: () => void }[] | undefined
  repoError: () => string | undefined
  reload: () => Promise<void>
  search: () => string
  setSearch: (value: string) => void
  /** The chosen repository's id. */
  selected: () => string | undefined
  creating: () => boolean
  create: () => void
  ready: () => boolean
  pushing: () => boolean
  push: () => Promise<void>
  result: () => PushResult | undefined
} & NewRepository &
  CommitMessage

type PushResult = { ok: boolean; url?: string; error?: string; log: string }
type NewRepository = {
  name: () => string
  setName: (value: string) => void
  description: () => string
  setDescription: (value: string) => void
  isPrivate: () => boolean
  setPrivate: (value: boolean) => void
}
type CommitMessage = { commitMessage: () => string; setCommitMessage: (value: string) => void }

const drafts = new Map<string, { name: string; description: string; message: string }>()

/**
 * What was written for a push that has not gone out is there again when the dialog is: one Escape or a press beside it
 * closes it. By host and folder, as long as the window lives.
 */
export function keepPushWords(
  host: PushHost,
  projectPath: string,
  push: Omit<NewRepository, "isPrivate" | "setPrivate"> &
    CommitMessage & { busy: () => boolean; result: () => PushResult | undefined },
) {
  const key = `${host}\n${projectPath}`
  const words = () => ({ name: push.name(), description: push.description(), message: push.commitMessage() })
  const opened = JSON.stringify(words())
  const left = drafts.get(key)
  if (left) {
    push.setName(left.name)
    push.setDescription(left.description)
    push.setCommitMessage(left.message)
  }
  createEffect(() => {
    const now = words()
    // On its way it is no draft: the dialog can be closed before the answer.
    if (push.busy() || push.result()?.ok || JSON.stringify(now) === opened) return void drafts.delete(key)
    drafts.set(key, now)
  })
}

/**
 * Asks before a commit message that repeats what Vector knows about the owner goes out, as the Editor's own commit
 * does. `go` runs at once when the message is clean, or when the owner says to commit it as it is. A dialog that was
 * closed meanwhile sends nothing, also while it still fades out.
 */
export function createCommitCheck(input: { projectPath: string; message: () => string; go: () => Promise<void> }) {
  const server = useServerSDK()
  const dialog = useDialogContext()
  const [warned, setWarned] = createSignal<{ message: string; warning: ReturnType<typeof commitWarning> }>()
  const [checking, setChecking] = createSignal(false)
  const closed = new AbortController()
  onCleanup(() => closed.abort())
  let answer: HTMLButtonElement | undefined
  const warning = () => (warned()?.message === input.message().trim() ? warned()?.warning : undefined)
  const submit = async () => {
    if (checking()) return
    // The question is still open: the same press again leads to its answer.
    if (warning()) return answer?.focus()
    const message = input.message().trim()
    setWarned(undefined)
    // An empty message becomes "Update from Vector", which says nothing about anyone.
    if (!message) return input.go()
    setChecking(true)
    const client = server().ensureDirSdkContext(input.projectPath).client
    const result = await checkCommitMessage(message, (payload) => client.memory.posting.check(payload))
    if (closed.signal.aborted || !dialog.isOpen()) return
    setChecking(false)
    // The message was edited while the check ran: what was checked is not what would go out.
    if (message !== input.message().trim()) return
    if (result.status !== "clean") return setWarned({ message, warning: commitWarning(result) })
    return input.go()
  }
  return {
    checking,
    submit,
    /** The warning, until the message changes. */
    warning,
    /** The button that says to commit it as it is. */
    setAnswer: (button: HTMLButtonElement) => (answer = button),
    asIs: () => {
      setWarned(undefined)
      return input.go()
    },
  }
}

export function CommitWarning(props: { check: ReturnType<typeof createCommitCheck>; disabled?: boolean }) {
  const language = useLanguage()
  return (
    <Show when={props.check.warning()}>
      {(warning) => (
        <div role="alert" data-part="commit-check">
          <DiamondGlyph />
          <div>
            <div data-part="commit-check-title">{warning().title}</div>
            <For each={warning().sentences}>
              {(sentence) => (
                <div data-part="commit-check-sentence">{language.t("vxs.dialogs.push.quote", { text: sentence })}</div>
              )}
            </For>
            <div data-part="commit-check-actions">
              <VxsButton ref={props.check.setAnswer} disabled={props.disabled} onClick={() => void props.check.asIs()}>
                {warning().button}
              </VxsButton>
              <span>{language.t("vxs.dialogs.push.checkNote")}</span>
            </div>
          </div>
        </div>
      )}
    </Show>
  )
}

export function PushResultCard(props: { result: PushResult | undefined }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  return (
    <Show when={props.result}>
      {(result) => (
        <div data-part="push-result" data-ok={result().ok ? "" : undefined}>
          <div data-part="push-result-line">
            <Show when={result().ok} fallback={<VxsIcon name="x-ring" size={14} />}>
              <CheckRing size={14} />
            </Show>
            <span role={result().ok ? "status" : "alert"}>
              {result().ok
                ? language.t("vxs.dialogs.push.done")
                : result().error || language.t("vxs.dialogs.push.failed")}
            </span>
          </div>
          <Show when={result().log}>
            <button
              type="button"
              data-component="vxs-dialog-toggle"
              aria-expanded={open()}
              onClick={() => setOpen(!open())}
            >
              <VxsIcon name="chevron-right" size={12} />
              {language.t("vxs.dialogs.push.log")}
            </button>
            <Show when={open()}>
              <div role="log" aria-label={language.t("vxs.dialogs.push.log")} tabIndex={0} data-part="push-log">
                <For each={result().log?.split("\n")}>
                  {(line, index) => (
                    <>
                      {index() > 0 && "\n"}
                      <span data-command={line.startsWith("$ ") ? "" : undefined}>{line}</span>
                    </>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      )}
    </Show>
  )
}

export function CommitMessageField(props: CommitMessage & { disabled: boolean }) {
  const language = useLanguage()
  const id = createUniqueId()
  return (
    <div>
      <label for={id} data-part="label">
        {language.t("vxs.dialogs.push.message")}
      </label>
      <textarea
        id={id}
        rows={3}
        spellcheck={false}
        data-component="vxs-dialog-field"
        placeholder={language.t("vxs.dialogs.push.messageHint")}
        value={props.commitMessage()}
        disabled={props.disabled}
        onInput={(event) => props.setCommitMessage(event.currentTarget.value)}
      />
    </div>
  )
}

/** Name, private or public, and a description for a repository Vector creates. */
export function NewRepositoryFields(
  props: NewRepository & {
    host: PushHost
    disabled: boolean
    note?: JSX.Element
    nameRef?: (el: HTMLInputElement) => void
  },
) {
  const language = useLanguage()
  const id = createUniqueId()
  return (
    <>
      <LabelledField
        id={`${id}-name`}
        ref={(el) => props.nameRef?.(el)}
        type="text"
        label={language.t(pushKey(props.host, "name"))}
        mono
        required
        spellcheck={false}
        disabled={props.disabled}
        value={props.name()}
        onValue={props.setName}
      />
      <div data-part="switch-row">
        <span>
          <span id={`${id}-private`}>{language.t(pushKey(props.host, "private"))}</span>
          <Show when={props.note}>
            <span data-part="check-note">{props.note}</span>
          </Show>
        </span>
        <VxsSwitch
          aria-labelledby={`${id}-private`}
          checked={props.isPrivate()}
          disabled={props.disabled}
          onChange={props.setPrivate}
        />
      </div>
      <LabelledField
        id={`${id}-description`}
        type="text"
        label={language.t("vxs.dialogs.push.description")}
        placeholder={language.t(pushKey(props.host, "descriptionHint"))}
        disabled={props.disabled}
        value={props.description()}
        onValue={props.setDescription}
      />
    </>
  )
}

export function PushFooter(props: { host: PushHost; busy: boolean; ready: boolean; result?: PushResult }) {
  const language = useLanguage()
  const platform = usePlatform()
  return (
    <VxsDialogFooter>
      <CloseButton disabled={props.busy}>{language.t("vxs.dialogs.close")}</CloseButton>
      <Show when={props.result?.ok && props.result.url}>
        {(url) => (
          <VxsButton title={url()} onClick={() => platform.openLink(url())}>
            {language.t(pushKey(props.host, "open"))}
          </VxsButton>
        )}
      </Show>
      <VxsButton type="submit" kind="primary" disabled={!props.ready || props.busy}>
        {language.t(props.busy ? "vxs.dialogs.push.going" : "vxs.dialogs.push.go")}
      </VxsButton>
    </VxsDialogFooter>
  )
}

/** The signed-in form: the account, the destination and the commit message. */
export function PushForm(props: { source: PushSource }) {
  const language = useLanguage()
  const source = props.source
  const id = createUniqueId()
  const check = createCommitCheck({ projectPath: source.projectPath, message: source.commitMessage, go: source.push })
  const [group, setGroup] = createSignal<HTMLDivElement>()
  const busy = () => source.pushing() || check.checking()
  // One answer for every row: a long list is not searched again for each of them.
  const none = createMemo(() => !source.creating() && !source.repos()?.some((repo) => repo.id === source.selected()))
  const word = (name: HostWord<VxsKey>) => language.t(pushKey(source.host, name))

  return (
    <form
      data-part="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (source.ready() && !busy()) void check.submit()
      }}
    >
      <VxsDialogBody>
        <div data-part="account">
          <span data-part="dot" data-tone="ready" aria-hidden="true" />
          <span data-part="account-name">
            {language.t("vxs.dialogs.push.connectedAs")}{" "}
            <strong>
              {source.account().login ? `@${source.account().login}` : source.host === "github" ? "GitHub" : "GitLab"}
            </strong>
          </span>
          <VxsButton
            kind="ghost"
            size={24}
            aria-label={word("signOut")}
            disabled={busy()}
            onClick={() => void source.signOut()}
          >
            {language.t("vxs.dialogs.push.signOut")}
          </VxsButton>
        </div>
        <div
          ref={setGroup}
          role="radiogroup"
          aria-labelledby={`${id}-destination`}
          data-part="destination"
          onKeyDown={(event) => {
            if (event.target instanceof HTMLElement && event.target.getAttribute("role") === "radio")
              moveRadio(event, group())
          }}
        >
          <div id={`${id}-destination`} data-part="label">
            {word("destination")}
          </div>
          <LabelledField
            id={`${id}-search`}
            type="search"
            label={word("search")}
            hideLabel
            spellcheck={false}
            placeholder={word("searchHint")}
            disabled={busy()}
            value={source.search()}
            onValue={source.setSearch}
            onKeyDown={(event) => {
              // Enter in the search would submit the form, which is not what a search asks for.
              if (event.key === "Enter") return event.preventDefault()
              moveRadio(event, group(), false)
            }}
          />
          <div data-part="repos">
            <Show
              when={source.repos()}
              fallback={
                <div role="status" data-part="repos-note">
                  {word("loading")}
                </div>
              }
            >
              {(repos) => (
                <>
                  <Show when={source.repoError()}>
                    {(error) => (
                      <div data-part="repos-error">
                        <span role="alert">{error()}</span>
                        <VxsButton size={24} onClick={() => void source.reload()}>
                          {language.t("vxs.dialogs.push.retry")}
                        </VxsButton>
                      </div>
                    )}
                  </Show>
                  {/* By id: a choice can make the list anew, and a row that keeps its id keeps the focus. */}
                  <For
                    each={repos().map((repo) => repo.id)}
                    fallback={
                      <Show when={!source.repoError()}>
                        <div data-part="repos-note">{word(source.search().trim() ? "noMatch" : "empty")}</div>
                      </Show>
                    }
                  >
                    {(id, index) => (
                      <button
                        type="button"
                        role="radio"
                        data-component="vxs-dialog-repo"
                        aria-checked={id === source.selected()}
                        tabIndex={radioStop(id === source.selected(), none(), index())}
                        disabled={busy()}
                        onClick={() => repos()[index()]?.pick()}
                      >
                        <RadioMark />
                        <span data-part="repo-name">{repos()[index()]?.name}</span>
                        <Show when={repos()[index()]?.private}>
                          <span data-part="repo-private">{language.t("vxs.dialogs.push.private")}</span>
                        </Show>
                        <span data-part="spring" />
                        <Show when={repos()[index()]?.when}>
                          <span data-part="time">{repos()[index()]?.when}</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </>
              )}
            </Show>
          </div>
          <div data-part="new-repo">
            <button
              type="button"
              role="radio"
              data-component="vxs-dialog-repo"
              aria-checked={source.creating()}
              tabIndex={source.creating() || (none() && !source.repos()?.length) ? 0 : -1}
              disabled={busy()}
              onClick={source.create}
            >
              <RadioMark />
              <span data-part="new-repo-label">{word("create")}</span>
            </button>
            <Show when={source.creating()}>
              <div data-part="new-repo-form">
                <NewRepositoryFields {...source} disabled={busy()} />
              </div>
            </Show>
          </div>
        </div>
        <CommitMessageField {...source} disabled={busy()} />
        <CommitWarning check={check} disabled={busy() || !source.ready()} />
        <PushResultCard result={source.result()} />
      </VxsDialogBody>
      <PushFooter host={source.host} busy={busy()} ready={source.ready()} result={source.result()} />
    </form>
  )
}

/** Checking, or why pushing is not possible here: one line and a way out. */
export function PushNotice(props: { title?: string; children: JSX.Element }) {
  const language = useLanguage()
  return (
    <>
      <VxsDialogBody>
        <Show when={props.title}>
          <p data-part="lead">{props.title}</p>
        </Show>
        <p role="status" data-part="note">
          {props.children}
        </p>
      </VxsDialogBody>
      <VxsDialogFooter>
        <CloseButton>{language.t("vxs.dialogs.close")}</CloseButton>
      </VxsDialogFooter>
    </>
  )
}

/** Connecting an account: one button, then the code to type at the host's own page. */
export function PushSignIn(props: {
  host: PushHost
  page: string
  code: () => { userCode: string; expiresIn: number } | undefined
  error: () => string | undefined
  starting: () => boolean
  start: () => Promise<void>
  copied: () => boolean
  copy: () => Promise<void>
  open: () => Promise<void>
}) {
  const language = useLanguage()
  const word = (name: "title" | "intro" | "starting" | "open") =>
    language.t(`vxs.dialogs.connect.${props.host}.${name}` as const)
  const failed = () => (
    <Show when={props.error()}>
      <p role="alert" data-part="error">
        {props.error()}
      </p>
    </Show>
  )
  return (
    <Show
      when={props.code()}
      fallback={
        <>
          <VxsDialogBody>
            <p data-part="lead">{word("intro")}</p>
            {failed()}
          </VxsDialogBody>
          <VxsDialogFooter>
            <CloseButton>{language.t("vxs.dialogs.close")}</CloseButton>
            <VxsButton kind="primary" disabled={props.starting()} onClick={() => void props.start()}>
              {word(props.starting() ? "starting" : "title")}
            </VxsButton>
          </VxsDialogFooter>
        </>
      }
    >
      {(code) => (
        <>
          <VxsDialogBody>
            <p data-part="lead">
              {language.t("vxs.dialogs.connect.code")} <strong>{props.page}</strong>
            </p>
            <div data-part="code-row">
              <span data-part="code">{code().userCode}</span>
              <VxsButton onClick={() => void props.copy()}>
                {language.t(props.copied() ? "vxs.dialogs.copied" : "vxs.dialogs.copy")}
              </VxsButton>
            </div>
            <Show when={code().expiresIn}>
              <p data-part="note">
                {language.t("vxs.dialogs.connect.expires", { count: Math.max(1, Math.round(code().expiresIn / 60)) })}
              </p>
            </Show>
            <Show
              when={props.error()}
              fallback={
                <p role="status" data-part="note">
                  {language.t("vxs.dialogs.connect.waiting")}
                </p>
              }
            >
              {failed()}
            </Show>
          </VxsDialogBody>
          <VxsDialogFooter>
            <CloseButton>{language.t("vxs.dialogs.cancel")}</CloseButton>
            <Show when={props.error()}>
              <VxsButton disabled={props.starting()} onClick={() => void props.start()}>
                {props.starting() ? word("starting") : language.t("vxs.dialogs.retry")}
              </VxsButton>
            </Show>
            <VxsButton kind="primary" onClick={() => void props.open()}>
              {word("open")}
            </VxsButton>
          </VxsDialogFooter>
        </>
      )}
    </Show>
  )
}
