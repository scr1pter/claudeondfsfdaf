// Share publicly… (SessionTools board, overlay=share): what is included, how long the copy lives, then the review and
// consent today's dialog asks for, then the link. The logic is today's (components/session/share-session.ts).
//
// "This message" starts as the user's message being read in the transcript, the one the previous and next message keys
// start from. The board draws no way to see or change which one that is, and a short conversation cannot be scrolled to
// another, so the dialog names it in a menu. The copy ends after its answer; it is a one-time copy, so the review offers
// no future updates for it.
import { PublicSession } from "@vectordevai/schema/public-session"
import { Hands } from "@vectordevai/schema/hands"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { createShareSession } from "@/components/session/share-session"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { OffInLocal } from "@/features/local/off-in-local"
import { messageAtCursor } from "@/pages/session/message-cursor"
import { Check, CloseButton, moveRadio, SessionDialog } from "./frame"
import { shareEnds } from "./share-until"

const DAYS = [1, 7, 30]

export function ShareDialog(props: { sessionID: string }) {
  const dialog = useDialog()
  const language = useLanguage()
  const sync = useSync()
  const share = createShareSession(props)
  const [reviewing, setReviewing] = createSignal(false)
  // What the public copy holds is known here when it was made in this dialog, or when it follows the conversation. An
  // earlier one-time copy may hold something else: its link shows it.
  const [published, setPublished] = createSignal(false)
  const [transcript, setTranscript] = createSignal(false)
  const included = createUniqueId()
  const ending = createUniqueId()
  const expiry = createUniqueId()
  const link = createUniqueId()
  const screenshots = () => language.t("computer.share.includeScreenshots", { name: Hands.NAME })
  const days = (count: number) =>
    language.t(count === 1 ? "vxs.dialogs.share.days.one" : "vxs.dialogs.share.days.other", { count })
  // The notice that closes a shorter copy is not one of the conversation's messages.
  const messages = () => share.state.preview?.messages.filter((message) => message.id !== PublicSession.END_ID) ?? []
  const count = () => messages().length
  const clock = (at: number) =>
    new Date(at).toLocaleTimeString(language.intl(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  const root = document.querySelector("[data-message-id]")?.closest<HTMLElement>(".scroll-view__viewport")
  const [last, setLast] = createSignal(root ? messageAtCursor(root) : undefined)
  const undone = () => sync().session.get(props.sessionID)?.revert?.messageID
  const ends = createMemo(() =>
    shareEnds({
      data: sync().data,
      sessionID: props.sessionID,
      undone: undone(),
      attachment: `[${language.t("common.attachment")}]`,
    }),
  )
  const chosen = () => ends().reading(last())
  const endAt = (id: string) => {
    setLast(id)
    share.setState("until", ends().end(id))
    share.refresh()
  }
  // Reads the conversation again. An answer that has grown since is taken whole.
  const again = () => {
    if (!share.state.until) return share.refresh()
    const message = chosen()
    if (message) return endAt(message.id)
    // An undo took back every message it could end at, so what was reviewed is not to be published either.
    setReviewing(false)
  }
  /** The reviewed copy is the one the screenshot choice asks for. */
  const current = () => share.state.screenshots === share.state.previewScreenshots
  // The answer may have grown, or an undo taken back the end that was chosen.
  const follow = () => {
    // While a link is up there is nothing to end, and asking now could bring one back that is just being removed.
    if (share.state.info) return
    const message = share.state.until && chosen()
    if (message && (ends().end(message.id) !== share.state.until || !current())) endAt(message.id)
  }
  // A copy under review stays the one that is read.
  createEffect(on([undone, reviewing, () => share.state.info], () => !reviewing() && follow(), { defer: true }))
  const review = () => {
    follow()
    setReviewing(true)
  }
  const until = (at: number) =>
    language.t("vxs.dialogs.share.until", {
      date: new Date(at).toLocaleDateString(language.intl(), { month: "short", day: "numeric" }),
      time: clock(at),
    })
  const publish = async () => {
    await share.publish()
    setPublished(!!share.state.info)
  }
  const remove = () => {
    share.setState("confirmUnshare", true)
    setReviewing(false)
    setTranscript(false)
    setPublished(false)
    // A look at the session that is still under way may have seen the link, so its answer is not to come last.
    void share.unshare().then(() => !share.state.info && share.state.loading && share.refresh())
  }

  return (
    <SessionDialog
      name="share"
      width={520}
      title={language.t("vxs.dialogs.share.title")}
      description={language.t(
        reviewing() && !share.state.info ? "vxs.dialogs.share.review.description" : "vxs.dialogs.share.description",
      )}
      ready={!share.state.loading}
    >
      <VxsDialogBody>
        {/* It waits for an answer. Without its own boundary the whole page would, and the chat would lose its place. */}
        <Suspense>
          <OffInLocal source="share" />
        </Suspense>
        <Switch>
          <Match when={share.state.info}>
            {(info) => (
              <>
                <p data-part="lead">
                  {until(info().expiresAt)}{" "}
                  {language.t(info().updates ? "vxs.dialogs.share.updates" : "vxs.dialogs.share.snapshot")}
                </p>
                <div data-part="link-row">
                  <label for={link} data-part="hidden-label">
                    {language.t("vxs.dialogs.share.link")}
                  </label>
                  <input
                    id={link}
                    type="text"
                    readOnly
                    data-component="vxs-dialog-field"
                    data-mono=""
                    data-public-share-url
                    value={info().url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <VxsButton onClick={() => void share.copy(info().url)}>{language.t("vxs.dialogs.copy")}</VxsButton>
                </div>
                <p data-part="note">{language.t("vxs.dialogs.share.removeNote")}</p>
                <Show when={info().updates || published()}>
                  <div data-part="included">
                    <VxsButton
                      kind="ghost"
                      size={20}
                      aria-expanded={transcript()}
                      onClick={() => {
                        setTranscript(!transcript())
                        if (transcript() && info().updates) share.refresh()
                      }}
                    >
                      {language.t(
                        transcript() ? "vxs.dialogs.share.transcript.hide" : "vxs.dialogs.share.transcript.show",
                      )}
                    </VxsButton>
                    <Show when={transcript()}>
                      <label for={included} data-part="hidden-label">
                        {language.t("vxs.dialogs.share.included")}
                      </label>
                      <Transcript id={included} value={share.previewText()} />
                    </Show>
                  </div>
                </Show>
              </>
            )}
          </Match>
          <Match when={reviewing()}>
            <div>
              <div data-part="label-row">
                <label for={included} data-part="label">
                  {language.t(
                    count() === 1 ? "vxs.dialogs.share.review.count.one" : "vxs.dialogs.share.review.count.other",
                    {
                      count: count(),
                    },
                  )}
                </label>
                <VxsButton kind="ghost" size={20} disabled={share.state.busy || share.state.loading} onClick={again}>
                  {language.t("vxs.dialogs.share.review.refresh")}
                </VxsButton>
              </div>
              <Transcript id={included} value={share.previewText()} />
              <p data-part="note">{language.t("vxs.dialogs.share.review.attachments")}</p>
            </div>
            <div data-part="checks">
              <Show when={share.computer()}>
                <Check
                  checked={share.state.screenshots}
                  disabled={share.state.busy || share.state.loading}
                  note={language.t(share.state.screenshots ? "computer.share.description" : "computer.share.help", {
                    name: Hands.NAME,
                  })}
                  onChange={(value) => {
                    share.setState("screenshots", value)
                    again()
                  }}
                >
                  {screenshots()}
                </Check>
              </Show>
              <Show when={!share.state.previewUntil}>
                <Check
                  checked={share.state.updates}
                  disabled={share.state.busy}
                  onChange={(value) => share.setState({ updates: value, remember: value && share.state.remember })}
                >
                  {language.t("vxs.dialogs.share.review.updates")}
                </Check>
                <Show when={!share.state.automatic}>
                  <Check
                    checked={share.state.remember}
                    disabled={share.state.busy || !share.state.updates}
                    note={
                      <Switch>
                        <Match when={!share.state.updates}>
                          {language.t("vxs.dialogs.share.review.rememberNeeds")}
                        </Match>
                        <Match when={share.state.remember}>
                          {language.t("vxs.dialogs.share.review.rememberNote")}{" "}
                          {language.t("computer.share.automatic", { name: Hands.NAME })}
                        </Match>
                      </Switch>
                    }
                    onChange={(value) => share.setState("remember", share.state.updates && value)}
                  >
                    {language.t("vxs.dialogs.share.review.remember")}
                  </Check>
                </Show>
              </Show>
              <Check
                checked={share.state.acknowledged}
                disabled={share.state.busy || share.state.loading || !share.state.previewHash || share.state.tooLarge}
                onChange={(value) => share.setState("acknowledged", value)}
              >
                {language.t("vxs.dialogs.share.review.agree")}
              </Check>
            </div>
            <Show when={share.state.tooLarge}>
              <p role="alert" data-part="error">
                {language.t("vxs.dialogs.share.review.tooLarge", {
                  size: PublicSession.MAX_BYTES / 1_000_000,
                  option: screenshots(),
                })}
              </p>
            </Show>
            <p data-part="note">{language.t("vxs.dialogs.share.review.account")}</p>
          </Match>
          <Match when={true}>
            <div>
              <div id={included} data-part="label">
                {language.t("vxs.dialogs.share.included")}
              </div>
              <div
                role="radiogroup"
                aria-labelledby={included}
                data-part="scope"
                onKeyDown={(event) => moveRadio(event, event.currentTarget)}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={!share.state.until}
                  tabIndex={share.state.until ? -1 : 0}
                  onClick={() => {
                    if (!share.state.until) return
                    share.setState("until", undefined)
                    share.refresh()
                  }}
                >
                  {language.t("vxs.dialogs.share.whole")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!!share.state.until}
                  disabled={!chosen()}
                  tabIndex={share.state.until ? 0 : -1}
                  onClick={() => {
                    const message = chosen()
                    if (message && !share.state.until) endAt(message.id)
                  }}
                >
                  {language.t("vxs.dialogs.share.until.label")}
                </button>
              </div>
              <div data-part="note">
                <Show
                  // After a refusal the preview on hand is still the other scope's.
                  when={share.state.preview && !share.state.loading && share.state.until === share.state.previewUntil}
                  fallback={
                    <Show when={share.state.loading}>
                      <span role="status">
                        {language.t(
                          share.state.until ? "vxs.dialogs.share.until.preparing" : "vxs.dialogs.share.preparing",
                        )}
                      </span>
                    </Show>
                  }
                >
                  <Show
                    when={share.state.previewUntil}
                    fallback={language.t(
                      count() === 1 ? "vxs.dialogs.share.wholeNote.one" : "vxs.dialogs.share.wholeNote.other",
                      { count: count() },
                    )}
                  >
                    {language.t(
                      count() === 1 ? "vxs.dialogs.share.until.note.one" : "vxs.dialogs.share.until.note.other",
                      { count: count(), time: clock(messages().at(-1)?.createdAt ?? 0) },
                    )}
                  </Show>
                </Show>
              </div>
            </div>
            <Show when={share.state.until}>
              <div>
                <div id={ending} data-part="label">
                  {language.t("vxs.dialogs.share.until.last")}
                </div>
                <Choice
                  labelID={ending}
                  label={language.t("vxs.dialogs.share.until.last")}
                  wide
                  value={chosen()?.id ?? ""}
                  options={ends().questions.map((message) => ({
                    value: message.id,
                    label: `${clock(message.created)} · ${message.text}`,
                  }))}
                  onChange={endAt}
                />
                <Show when={sync().session.history.more(props.sessionID)}>
                  <p data-part="note">{language.t("vxs.dialogs.share.until.older")}</p>
                </Show>
              </div>
            </Show>
            <div>
              <div id={expiry} data-part="label">
                {language.t("vxs.dialogs.share.expiry")}
              </div>
              <Choice
                labelID={expiry}
                label={language.t("vxs.dialogs.share.expiry")}
                value={String(share.state.days)}
                options={DAYS.map((count) => ({ value: String(count), label: days(count) }))}
                onChange={(value) => share.setState("days", Number(value))}
              />
            </div>
            <p data-part="note">{language.t("vxs.dialogs.share.warning")}</p>
          </Match>
        </Switch>
        <Show when={share.state.automatic}>
          <div data-part="label-row">
            <p data-part="note">{language.t("vxs.dialogs.share.automatic")}</p>
            <VxsButton size={24} disabled={share.state.busy} onClick={() => void share.stopAutomatic()}>
              {language.t("vxs.dialogs.share.automatic.stop")}
            </VxsButton>
          </div>
        </Show>
        <Show when={share.state.error}>
          <div data-part="error-row">
            <p role="alert" data-part="error">
              {share.state.error}
            </p>
            <Show when={!share.state.info && !share.state.previewHash && !share.state.loading}>
              <VxsButton size={24} onClick={again}>
                {language.t("vxs.dialogs.retry")}
              </VxsButton>
            </Show>
            <Show when={share.signIn}>
              {(signIn) => (
                <VxsButton size={24} disabled={share.state.busy} onClick={() => void signIn()()}>
                  {language.t("vxs.dialogs.share.signIn")}
                </VxsButton>
              )}
            </Show>
          </div>
        </Show>
        <Show when={share.state.status}>
          <div role="status" data-part="status">
            <Show when={share.state.info}>
              <VxsIcon name="check" size={12} />
            </Show>
            {share.state.status}
          </div>
        </Show>
      </VxsDialogBody>
      <VxsDialogFooter>
        <Show
          when={share.state.info}
          fallback={
            <Show
              when={reviewing()}
              fallback={
                <>
                  <CloseButton>{language.t("vxs.dialogs.cancel")}</CloseButton>
                  <VxsButton
                    kind="primary"
                    disabled={
                      share.state.loading ||
                      (!!share.state.until && !chosen()) ||
                      (!share.state.previewHash && !share.state.tooLarge)
                    }
                    onClick={review}
                  >
                    {language.t("vxs.dialogs.share.create")}
                  </VxsButton>
                </>
              }
            >
              <CloseButton disabled={share.state.busy} onClick={() => setReviewing(false)}>
                {language.t("vxs.dialogs.back")}
              </CloseButton>
              <VxsButton
                kind="primary"
                disabled={
                  share.state.busy ||
                  share.state.loading ||
                  !share.state.acknowledged ||
                  !share.state.previewHash ||
                  !current() ||
                  share.state.tooLarge
                }
                onClick={() => void publish()}
              >
                {language.t(share.state.busy ? "vxs.dialogs.share.creating" : "vxs.dialogs.share.create")}
              </VxsButton>
            </Show>
          }
        >
          <VxsButton kind="danger" data-part="start" disabled={share.state.busy} onClick={remove}>
            {language.t(share.state.busy ? "vxs.dialogs.share.removing" : "vxs.dialogs.share.remove")}
          </VxsButton>
          <VxsButton kind="primary" disabled={share.state.busy} onClick={() => dialog.close()}>
            {language.t("vxs.dialogs.share.done")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </SessionDialog>
  )
}

const Transcript = (props: { id: string; value: string }) => (
  <textarea
    id={props.id}
    readOnly
    data-component="vxs-dialog-field"
    data-mono=""
    data-part="transcript"
    value={props.value}
  />
)

/** A field that opens a menu of choices. */
function Choice(props: {
  label: string
  /** The label on show. */
  labelID: string
  value: string
  options: { value: string; label: string }[]
  /** As wide as the dialog, for a line of text. */
  wide?: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = createSignal(false)
  const id = createUniqueId()
  const labels = createMemo(() => new Map(props.options.map((option) => [option.value, option.label])))
  // The menu opens at the choice made, as a select does. Its own first focus comes in a timer of the same turn.
  const reveal = () =>
    setTimeout(() =>
      document.getElementById(`${id}-menu`)?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
    )
  // The marks keep Escape for the menu: the dialog stack hears the key first and would close it all. The trigger has
  // one too, for the moment before the open menu takes the focus.
  return (
    <VxsMenu placement="bottom-start" gutter={4} onOpenChange={setOpen}>
      <VxsMenuTrigger
        data-component="vxs-dialog-select"
        data-wide={props.wide ? "" : undefined}
        data-dialog-keys={open() ? "capture" : undefined}
        aria-labelledby={`${props.labelID} ${id}-value`}
      >
        <span id={`${id}-value`}>{labels().get(props.value)}</span>
        <VxsIcon name="chevron-down" size={12} />
      </VxsMenuTrigger>
      <VxsMenuContent
        id={`${id}-menu`}
        width={props.wide ? 486 : 160}
        label={props.label}
        onOpenAutoFocus={reveal}
        data-vxs-dialog-menu
        data-dialog-keys="capture"
      >
        <VxsMenuRadioGroup value={props.value} onChange={props.onChange}>
          {/* By value: a row that is made again while the agent works would lose the focus. */}
          <For each={[...labels().keys()]}>
            {(value) => <VxsMenuRadioItem value={value}>{labels().get(value)}</VxsMenuRadioItem>}
          </For>
        </VxsMenuRadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}
