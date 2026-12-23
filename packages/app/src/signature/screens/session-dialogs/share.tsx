// Share publicly… (SessionTools board, overlay=share): what is included, how long the copy lives, then the review and
// consent today's dialog asks for, then the link. The logic is today's (components/session/share-session.ts).
//
// The board's second scope, "Up to this message", is not here: the engine publishes whole sessions only.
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
import { createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js"
import { createShareSession } from "@/components/session/share-session"
import { useLanguage } from "@/context/language"
import { OffInLocal } from "@/features/local/off-in-local"
import { Check, CloseButton, SessionDialog } from "./frame"

const DAYS = [1, 7, 30]

export function ShareDialog(props: { sessionID: string }) {
  const dialog = useDialog()
  const language = useLanguage()
  const share = createShareSession(props)
  const [reviewing, setReviewing] = createSignal(false)
  const included = createUniqueId()
  const expiry = createUniqueId()
  const link = createUniqueId()
  const screenshots = () => language.t("computer.share.includeScreenshots", { name: Hands.NAME })
  const days = (count: number) =>
    language.t(count === 1 ? "vxs.dialogs.share.days.one" : "vxs.dialogs.share.days.other", { count })
  const count = () => share.state.preview?.messages.length ?? 0
  const until = (at: number) =>
    language.t("vxs.dialogs.share.until", {
      date: new Date(at).toLocaleDateString(language.intl(), { month: "short", day: "numeric" }),
      time: new Date(at).toLocaleTimeString(language.intl(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    })
  const remove = () => {
    share.setState("confirmUnshare", true)
    setReviewing(false)
    void share.unshare()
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
        <OffInLocal source="share" />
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
                <VxsButton
                  kind="ghost"
                  size={20}
                  disabled={share.state.busy || share.state.loading}
                  onClick={share.refresh}
                >
                  {language.t("vxs.dialogs.share.review.refresh")}
                </VxsButton>
              </div>
              <textarea
                id={included}
                readOnly
                data-component="vxs-dialog-field"
                data-mono=""
                data-part="transcript"
                value={share.previewText()}
              />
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
                    share.refresh()
                  }}
                >
                  {screenshots()}
                </Check>
              </Show>
              <Check
                checked={share.state.updates}
                disabled={share.state.busy}
                onChange={(value) => share.setState({ updates: value, remember: value && share.state.remember })}
              >
                {language.t("vxs.dialogs.share.review.updates")}
              </Check>
              <Check
                checked={share.state.remember}
                disabled={share.state.busy || !share.state.updates}
                note={
                  <Switch>
                    <Match when={!share.state.updates}>{language.t("vxs.dialogs.share.review.rememberNeeds")}</Match>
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
              <div data-part="label">{language.t("vxs.dialogs.share.included")}</div>
              <div data-part="value">{language.t("vxs.dialogs.share.whole")}</div>
              <div data-part="note">
                <Show
                  when={share.state.preview && !share.state.loading}
                  fallback={
                    <Show when={share.state.loading}>
                      <span role="status">{language.t("vxs.dialogs.share.preparing")}</span>
                    </Show>
                  }
                >
                  {language.t(count() === 1 ? "vxs.dialogs.share.wholeNote.one" : "vxs.dialogs.share.wholeNote.other", {
                    count: count(),
                  })}
                </Show>
              </div>
            </div>
            <div>
              <div id={expiry} data-part="label">
                {language.t("vxs.dialogs.share.expiry")}
              </div>
              <VxsMenu placement="bottom-start" gutter={4}>
                <VxsMenuTrigger data-component="vxs-dialog-select" aria-labelledby={`${expiry} ${expiry}-value`}>
                  <span id={`${expiry}-value`}>{days(share.state.days)}</span>
                  <VxsIcon name="chevron-down" size={12} />
                </VxsMenuTrigger>
                {/* The mark keeps Escape for the menu: the dialog stack hears the key first and would close it all. */}
                <VxsMenuContent
                  width={160}
                  label={language.t("vxs.dialogs.share.expiry")}
                  data-vxs-dialog-menu
                  data-dialog-keys="capture"
                >
                  <VxsMenuRadioGroup
                    value={String(share.state.days)}
                    onChange={(value) => share.setState("days", Number(value))}
                  >
                    <For each={DAYS}>
                      {(count) => <VxsMenuRadioItem value={String(count)}>{days(count)}</VxsMenuRadioItem>}
                    </For>
                  </VxsMenuRadioGroup>
                </VxsMenuContent>
              </VxsMenu>
            </div>
            <p data-part="note">{language.t("vxs.dialogs.share.warning")}</p>
          </Match>
        </Switch>
        <Show when={share.state.error}>
          <div data-part="error-row">
            <p role="alert" data-part="error">
              {share.state.error}
            </p>
            <Show when={!share.state.info && !share.state.previewHash && !share.state.loading}>
              <VxsButton size={24} onClick={share.refresh}>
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
                    disabled={share.state.loading || (!share.state.previewHash && !share.state.tooLarge)}
                    onClick={() => setReviewing(true)}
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
                  share.state.tooLarge
                }
                onClick={() => void share.publish()}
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
