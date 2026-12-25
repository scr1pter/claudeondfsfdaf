import { For, onMount, Show } from "solid-js"
import { Hands } from "@vectordevai/schema/hands"
import { PublicSession } from "@vectordevai/schema/public-session"
import { Button } from "@vectordevai/ui/button"
import { Checkbox } from "@vectordevai/ui/checkbox"
import { Dialog } from "@vectordevai/ui/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { OffInLocal } from "@/features/local/off-in-local"
import { useSignature } from "@/signature/flag"
import { focusBack, keepFocus } from "@/signature/screens/session-dialogs/focus"
import { ShareDialog } from "@/signature/screens/session-dialogs/share"
import { createShareSession } from "./session/share-session"

/** Every opener of the share dialog comes through here; the Signature shell draws its own. */
export function DialogShareSession(props: { sessionID: string }) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<ShareSession sessionID={props.sessionID} />}>
      <ShareDialog sessionID={props.sessionID} />
    </Show>
  )
}

function ShareSession(props: { sessionID: string }) {
  const dialog = useDialog()
  const language = useLanguage()
  const t = (key: Parameters<typeof language.t>[0]) => language.t(key, { name: Hands.NAME })
  // Destructured so the markup below stays as it was before the logic moved out.
  const { state, setState, refresh, publish, unshare, stopAutomatic, previewText, computer, copy, signIn } =
    createShareSession(props)
  // The button of the menu it was picked from names that menu. Any other opener is gone or has the message box.
  const menu = document.activeElement?.closest('[role="menu"]')?.getAttribute("aria-labelledby")
  focusBack(
    () =>
      document.getElementById(menu ?? "") ??
      [...document.querySelectorAll<HTMLElement>('[data-component="prompt-input"]')].find((el) => el.checkVisibility()),
  )

  return (
    <Dialog title="Share session publicly" fit>
      <div
        class="flex flex-col gap-4 px-6 pb-5 max-w-[640px] max-h-[75vh] overflow-auto"
        data-component="share-session-dialog"
        // A button that is off while it works, or goes away with its answer, would leave the keyboard on the page.
        ref={(el) =>
          onMount(() => {
            const panel = el.closest<HTMLElement>('[role="dialog"]')
            if (panel) keepFocus(panel)
          })
        }
      >
        <p class="text-14-regular">
          Anyone with the link can read and save the public copy. It includes conversation text, reasoning, code, and
          visible tool input and output, which may contain secrets. Attachments are descriptions only; files are not
          uploaded or fetched.
        </p>
        <OffInLocal source="share" />
        <p class="text-12-regular text-text-weak">
          Publishing uses your Vector account. Sign in through Vector account settings, or run <code>vector login</code>{" "}
          on the connected server.
        </p>
        <Show when={state.loading}>
          <p role="status">Preparing the full visible transcript…</p>
        </Show>
        <Button variant="ghost" disabled={state.busy || state.loading} onClick={refresh}>
          Refresh included transcript
        </Button>
        <Show when={state.preview} keyed>
          {(preview) => (
            <details>
              <summary class="cursor-pointer">Review included transcript ({preview.messages.length} messages)</summary>
              <p class="text-12-regular text-text-weak">
                {preview.title}. Hidden system context and credentials are excluded. Text and tool output are not
                guaranteed to be free of sensitive data.
              </p>
              <textarea
                aria-label="Included transcript"
                readOnly
                value={previewText()}
                class="w-full h-52 rounded border border-border-base p-2 text-12-regular font-mono select-text"
              />
            </details>
          )}
        </Show>
        <Show
          when={state.info}
          fallback={
            <>
              <label class="flex items-center gap-3">
                Expires after
                <select
                  aria-label="Public copy expiry"
                  value={state.days}
                  disabled={state.busy}
                  onChange={(event) => setState("days", Number(event.currentTarget.value))}
                  class="rounded border border-border-base p-2"
                >
                  <For each={[1, 7, 30]}>
                    {(days) => (
                      <option value={days}>
                        {days} {days === 1 ? "day" : "days"}
                      </option>
                    )}
                  </For>
                </select>
              </label>
              <Checkbox
                checked={state.updates}
                disabled={state.busy}
                onChange={(value) => setState({ updates: value, remember: value && state.remember })}
              >
                Include future updates to this conversation until expiry
              </Checkbox>
              <Show when={!state.automatic}>
                <Checkbox
                  checked={state.remember}
                  disabled={state.busy || !state.updates}
                  onChange={(value) => setState("remember", state.updates && value)}
                >
                  Also allow automatic public sharing of future sessions on this Vector account
                </Checkbox>
                <Show when={!state.updates}>
                  <p class="text-12-regular text-text-weak">
                    Automatic sharing of future sessions requires future updates.
                  </p>
                </Show>
              </Show>
              <Show when={state.remember && !state.automatic}>
                <p class="text-12-regular text-text-weak">
                  This is account-wide consent for future sessions when automatic sharing is enabled, including
                  sensitive text they may contain. It does not publish existing sessions.
                </p>
                <p class="text-12-regular text-text-weak">{t("computer.share.automatic")}</p>
              </Show>
              <Show when={computer()}>
                <Checkbox
                  checked={state.screenshots}
                  disabled={state.busy || state.loading}
                  description={t("computer.share.help")}
                  onChange={(value) => {
                    setState("screenshots", value)
                    refresh()
                  }}
                >
                  {t("computer.share.includeScreenshots")}
                </Checkbox>
                <Show when={state.screenshots}>
                  <p class="text-12-regular text-text-weak">{t("computer.share.description")}</p>
                </Show>
              </Show>
              <Show when={state.tooLarge}>
                <p role="alert" class="text-12-regular text-text-danger-base">
                  Screenshots make this public copy larger than {PublicSession.MAX_BYTES / 1_000_000} MB. Untick “
                  {t("computer.share.includeScreenshots")}” to publish without them.
                </p>
              </Show>
              <Checkbox
                checked={state.acknowledged}
                disabled={state.busy || state.loading || !state.previewHash || state.tooLarge}
                onChange={(value) => setState("acknowledged", value)}
              >
                I have reviewed the included content and want to make it public
              </Checkbox>
            </>
          }
          keyed
        >
          {(info) => (
            <div class="flex flex-col gap-3">
              <p class="text-14-regular">
                Public until {new Date(info.expiresAt).toLocaleString()}.{" "}
                {info.updates ? "Future updates are public." : "One-time snapshot; future updates are not included."}
              </p>
              <code class="break-all select-text text-12-regular" data-public-share-url>
                {info.url}
              </code>
              <Button variant="secondary" onClick={() => void copy(info.url)}>
                Copy public link
              </Button>
              <p class="text-12-regular text-text-weak">
                Unsharing removes Vector’s public copy. People who have already seen it may have saved their own copies.
              </p>
              <Checkbox
                checked={state.confirmUnshare}
                disabled={state.busy}
                onChange={(value) => setState("confirmUnshare", value)}
              >
                Remove this public copy
              </Checkbox>
            </div>
          )}
        </Show>
        <Show when={state.automatic}>
          <div class="flex items-center justify-between gap-3">
            <p class="text-12-regular text-text-weak">
              Automatic public sharing of future sessions is allowed on this Vector account.
            </p>
            <Button variant="secondary" disabled={state.busy} onClick={() => void stopAutomatic()}>
              Stop automatic sharing
            </Button>
          </div>
        </Show>
        <Show when={state.error}>
          <p role="alert" class="text-14-regular text-text-danger-base">
            {state.error}
          </p>
        </Show>
        <Show when={state.status}>
          <p role="status" class="text-14-regular">
            {state.status}
          </p>
        </Show>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" disabled={state.busy} onClick={() => dialog.close()}>
            {state.info ? "Done" : "Cancel"}
          </Button>
          <Show
            when={state.info}
            fallback={
              <Button
                variant="primary"
                disabled={state.busy || state.loading || !state.acknowledged || !state.previewHash || state.tooLarge}
                onClick={() => void publish()}
              >
                {state.busy ? "Publishing…" : "Publish public copy"}
              </Button>
            }
          >
            <Button variant="primary" disabled={state.busy || !state.confirmUnshare} onClick={() => void unshare()}>
              {state.busy ? "Removing…" : "Unshare"}
            </Button>
          </Show>
        </div>
        <Show when={state.error && signIn}>
          <Button variant="secondary" disabled={state.busy} onClick={() => void signIn?.()}>
            Sign in to Vector
          </Button>
        </Show>
      </div>
    </Dialog>
  )
}
