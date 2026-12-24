// The page beside the list (U28, board Vectorscope-Review): a pull request with its review, or the uncommitted changes
// with theirs. What the buttons do is today's model (features/pull-requests), held by ../state.ts.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { oneClick, oneKey } from "@/utils/one-press"
import {
  COMMENTS_SHOWN,
  FILES_SHOWN,
  initial,
  MERGE_STRATEGIES,
  since,
  type PullRequestDetail,
} from "@/features/pull-requests/pull-requests"
import { CheckRing, External, FileIcon, Merge, Pull, Refresh } from "../icons"
import { ChangesSummary } from "../list"
import { NewPullRequest } from "../create"
import { at, authorOf, Diff } from "../parts"
import type { VectorscopeState } from "../state"
import { ReviewCard } from "./review"

export function PullRequestPage(props: { state: VectorscopeState; pr: PullRequestDetail; defaultBranch?: string }) {
  const language = useLanguage()
  return (
    <div data-vxs-part="vr-page">
      <NewPullRequest state={props.state} defaultBranch={props.defaultBranch} over />
      <Head state={props.state} pr={props.pr} />
      <ReviewCard state={props.state} pr={props.pr} />
      <Show when={props.pr.body.trim()}>
        {(body) => (
          <section data-vxs-part="vr-more" aria-labelledby="vxs-vr-description">
            <h3 id="vxs-vr-description">{language.t("vxs.vectorscope.pull.description")}</h3>
            <div data-vxs-part="vr-description" role="region" aria-labelledby="vxs-vr-description" tabindex="0">
              <For each={body().split(/\r?\n[ \t]*\r?\n/)}>{(text) => <p>{text}</p>}</For>
            </div>
          </section>
        )}
      </Show>
      <Files pr={props.pr} />
      <Conversation pr={props.pr} />
      <Show when={props.state.pullState(props.pr) === "open"} fallback={<Ended state={props.state} pr={props.pr} />}>
        <MergeCard state={props.state} />
      </Show>
    </div>
  )
}

export function ChangesPage(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  return (
    <div data-vxs-part="vr-page">
      <div data-vxs-part="vr-head">
        <div>
          <h2>{language.t("vxs.vectorscope.changes")}</h2>
          <p data-vxs-part="vr-facts">
            <span>
              <ChangesSummary state={props.state} />
              <Show when={model().panel.changes?.files}> · {language.t("vxs.vectorscope.changes.compared")}</Show>
            </span>
          </p>
        </div>
        <VxsButton
          size={24}
          data-vxs-part="vr-again"
          title={language.t("vxs.vectorscope.changes.check.tip")}
          disabled={model().reviewing() || model().panel.checking}
          onClick={() => void model().loadChanges()}
        >
          <Refresh />
          {language.t("vxs.vectorscope.changes.check")}
        </VxsButton>
      </div>
      <Show
        when={model().panel.changes?.files || model().review() || model().reviewing()}
        fallback={
          <Show
            when={model().panel.changes}
            fallback={
              <Show when={props.state.unread()}>
                <div data-vxs-part="vs-none">
                  <p>{language.t("vxs.vectorscope.changes.unread")}</p>
                </div>
              </Show>
            }
          >
            <div data-vxs-part="vs-none">
              <p>{language.t("vxs.vectorscope.changes.none")}</p>
              <p>{language.t("vxs.vectorscope.changes.none.detail")}</p>
            </div>
          </Show>
        }
      >
        <ReviewCard state={props.state} />
      </Show>
    </div>
  )
}

/** A pull request that GitHub did not give. The error above the page says why; here is the review Vector kept of it. */
export function KeptPage(props: { state: VectorscopeState; number: number }) {
  const language = useLanguage()
  return (
    <div data-vxs-part="vr-page">
      <div data-vxs-part="vr-head">
        <div>
          <h2>{language.t("vxs.vectorscope.runs.pull", { number: props.number })}</h2>
          <p data-vxs-part="vr-facts">
            <span>{language.t("vxs.vectorscope.pull.kept")}</span>
          </p>
        </div>
        <VxsButton
          size={24}
          data-vxs-part="vr-again"
          disabled={Boolean(props.state.model.busy())}
          onClick={() => void props.state.openPullRequest(props.number)}
        >
          <Refresh />
          {language.t("vxs.vectorscope.pull.retry")}
        </VxsButton>
      </div>
      <ReviewCard state={props.state} />
    </div>
  )
}

function Head(props: { state: VectorscopeState; pr: PullRequestDetail }) {
  const language = useLanguage()
  const files = () => props.pr.changedFiles
  const pullState = () => props.state.pullState(props.pr)
  const pill = () => {
    if (pullState() !== "open") return language.t(`vxs.vectorscope.pull.${pullState()}`)
    return language.t(props.pr.isDraft ? "vxs.vectorscope.pulls.draft" : "vxs.vectorscope.pull.open")
  }
  return (
    <div data-vxs-part="vr-head">
      <div>
        <div data-vxs-part="vr-line">
          <span
            data-vxs-part="vr-pill"
            data-draft={props.pr.isDraft && pullState() === "open" ? "" : undefined}
            data-state={pullState()}
          >
            <span aria-hidden="true">
              <Show when={pullState() === "merged"} fallback={<Pull size={12} />}>
                <Merge size={12} />
              </Show>
            </span>
            {pill()}
          </span>
          <span data-vxs-part="vr-number">#{props.pr.number}</span>
        </div>
        <h2>{props.pr.title}</h2>
        <p data-vxs-part="vr-facts">
          <span>{language.t("vxs.vectorscope.pull.wants", { author: authorOf(props.pr) })}</span>
          <span data-vxs-part="vr-branch">{props.pr.baseRefName}</span>
          <span>{language.t("vxs.vectorscope.pull.from")}</span>
          <span data-vxs-part="vr-branch">{props.pr.headRefName}</span>
          <span data-vxs-part="vs-strip-dot" aria-hidden="true">
            ·
          </span>
          <span data-tabular="">
            <Diff additions={props.pr.additions} deletions={props.pr.deletions} />
          </span>
          <span data-vxs-part="vs-strip-dot" aria-hidden="true">
            ·
          </span>
          <span>
            {files() === 1
              ? language.t("vxs.vectorscope.runs.filesOne")
              : language.t("vxs.vectorscope.runs.files", { count: files() })}
          </span>
          <span data-vxs-part="vs-strip-dot" aria-hidden="true">
            ·
          </span>
          <span>{language.t("vxs.vectorscope.pull.updated", { ago: since(props.pr.updatedAt) })}</span>
        </p>
      </div>
      <a
        data-component="vxs-button"
        data-kind="secondary"
        data-size="24"
        data-vxs-part="vr-github"
        href={props.pr.url}
        target="_blank"
        rel="noopener noreferrer"
        title={language.t("vxs.vectorscope.pull.github.tip", { number: props.pr.number })}
      >
        {language.t("vxs.vectorscope.pull.github")}
        <External />
      </a>
    </div>
  )
}

function Files(props: { pr: PullRequestDetail }) {
  const language = useLanguage()
  const more = () => props.pr.files.length - FILES_SHOWN
  return (
    <Show when={props.pr.files.length}>
      <section data-vxs-part="vr-more" aria-labelledby="vxs-vr-files">
        <h3 id="vxs-vr-files">
          {language.t("vxs.vectorscope.pull.files")}
          <span>{props.pr.files.length}</span>
        </h3>
        <div data-vxs-part="vr-files">
          <For each={props.pr.files.slice(0, FILES_SHOWN)}>
            {(file) => {
              const cut = file.path.lastIndexOf("/") + 1
              return (
                <div>
                  <span aria-hidden="true">
                    <FileIcon />
                  </span>
                  <span data-vxs-part="vs-path" title={file.path}>
                    <span>{file.path.slice(0, cut)}</span>
                    <span>{file.path.slice(cut)}</span>
                  </span>
                  <span data-vxs-part="vs-counts">
                    <Diff additions={file.additions} deletions={file.deletions} />
                  </span>
                </div>
              )
            }}
          </For>
          <Show when={more() > 0}>
            <a href={`${props.pr.url}/files`} target="_blank" rel="noopener noreferrer">
              {language.t("vxs.vectorscope.pull.files.more", { count: more() })}
              <External />
            </a>
          </Show>
        </div>
      </section>
    </Show>
  )
}

function Conversation(props: { pr: PullRequestDetail }) {
  const language = useLanguage()
  return (
    <Show when={props.pr.comments.length}>
      <section data-vxs-part="vr-more" aria-labelledby="vxs-vr-conversation">
        <h3 id="vxs-vr-conversation">
          {language.t("vxs.vectorscope.pull.conversation")}
          <span>{props.pr.comments.length}</span>
        </h3>
        <div data-vxs-part="vr-comments">
          <For each={props.pr.comments.slice(-COMMENTS_SHOWN)}>
            {(comment) => (
              <div>
                <div>
                  <span aria-hidden="true">{initial(comment.author)}</span>
                  <span>{at(comment.author)}</span>
                  <span>{since(comment.createdAt)}</span>
                </div>
                <p>{comment.body}</p>
              </div>
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}

/** Where the merge card was: how the pull request ended. */
function Ended(props: { state: VectorscopeState; pr: PullRequestDetail }) {
  const language = useLanguage()
  const words = () => {
    const base = props.pr.baseRefName
    if (props.state.pullState(props.pr) === "closed") return language.t("vxs.vectorscope.merge.closed")
    const how = props.state.mergedAs(props.pr.number)
    return language.t(how ? `vxs.vectorscope.merge.done.${how}` : "vxs.vectorscope.merge.done", { base })
  }
  return (
    <section data-vxs-part="vr-merge-card" aria-label={language.t("vxs.vectorscope.merge")}>
      <div role="status" data-state={props.state.pullState(props.pr)}>
        <span aria-hidden="true">
          <Show when={props.state.pullState(props.pr) === "merged"} fallback={<Pull size={12} />}>
            <CheckRing size={12} />
          </Show>
        </span>
        <span>{words()}</span>
        <span data-vxs-part="vs-gap" />
        <a
          data-component="vxs-button"
          data-kind="ghost"
          data-size="24"
          data-vxs-part="vr-see"
          href={props.pr.url}
          target="_blank"
          rel="noopener noreferrer"
          title={language.t("vxs.vectorscope.pull.github.tip", { number: props.pr.number })}
        >
          {language.t("vxs.vectorscope.post.see")}
          <External />
        </a>
      </div>
    </section>
  )
}

/** The shortest time that counts as a second press, as wherever else something is confirmed that cannot be undone. */
const SECOND_PRESS = 400

export function MergeCard(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  const off = () => Boolean(model().busy()) || model().reviewing()
  let actions: HTMLDivElement | undefined
  let asked = 0
  // The buttons take each other's place, and a second Enter must not merge: the keyboard goes to the way back.
  const ask = (asking: boolean) => {
    asked = Date.now()
    model().setConfirmingMerge(asking)
    requestAnimationFrame(() =>
      actions?.querySelector<HTMLElement>(`[data-vxs-part="${asking ? "vr-merge-cancel" : "vr-merge"}"]`)?.focus(),
    )
  }
  const merge = async () => {
    // The question is answered: the header says that it merges, and one that fails is asked for again.
    model().setConfirmingMerge(false)
    await props.state.merge()
    // The page comes back as merged: it goes on from here, where the person was, and not from its top.
    requestAnimationFrame(() => {
      const at = document.activeElement
      if (at !== document.body && !at?.matches('[data-vxs-part="vs-pane"]')) return
      const next = document.querySelector<HTMLElement>(
        '[data-vxs-vectorscope] :is([data-vxs-part="vr-see"], [data-vxs-part="vr-merge"])',
      )
      next?.scrollIntoView({ block: "center" })
      next?.focus({ preventScroll: true })
    })
  }
  return (
    <section data-vxs-part="vr-merge-card" aria-label={language.t("vxs.vectorscope.merge")}>
      <div>
        <span aria-hidden="true">
          <Merge size={14} />
        </span>
        <h3>{language.t("vxs.vectorscope.merge")}</h3>
      </div>
      <p>{language.t("vxs.vectorscope.merge.note")}</p>
      <div
        ref={(el) => (actions = el)}
        title={model().reviewing() ? language.t("vxs.vectorscope.merge.wait") : undefined}
      >
        <VxsSegmented
          aria-label={language.t("vxs.vectorscope.merge")}
          value={model().mergeStrategy()}
          disabled={Boolean(model().busy())}
          // The question stays: its button names the way it merges.
          onChange={(value) => {
            asked = Date.now()
            model().setMergeStrategy(value as "merge" | "squash" | "rebase")
          }}
        >
          <For each={MERGE_STRATEGIES}>
            {(strategy) => <VxsSegmentedItem value={strategy.value}>{strategy.label}</VxsSegmentedItem>}
          </For>
        </VxsSegmented>
        <span data-vxs-part="vs-gap" />
        <Show
          when={model().confirmingMerge()}
          fallback={
            <VxsButton kind="danger" data-vxs-part="vr-merge" disabled={off()} onClick={() => ask(true)}>
              {language.t("vxs.vectorscope.merge.ask")}
            </VxsButton>
          }
        >
          <VxsButton kind="ghost" data-vxs-part="vr-merge-cancel" onClick={() => ask(false)}>
            {language.t("vxs.vectorscope.cancel")}
          </VxsButton>
          <VxsButton
            kind="danger"
            data-vxs-part="vr-merge-confirm"
            disabled={off()}
            onKeyDown={oneKey}
            // It stands where "Merge…" was, and a merge cannot be taken back: a press right after that one is not an
            // answer, nor is one right after the question changed.
            onClick={oneClick(() => Date.now() - asked >= SECOND_PRESS && void merge())}
          >
            {language.t(`vxs.vectorscope.merge.confirm.${model().mergeStrategy()}`)}
          </VxsButton>
        </Show>
      </div>
    </section>
  )
}
