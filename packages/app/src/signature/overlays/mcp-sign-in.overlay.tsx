// Sign-in to an MCP server whose engine runs on another computer: the person pastes back the address the browser ended
// on. components/dialog-mcp-sign-in.tsx opens this and waits for `onCode` or `onCancel`. Not exclusive: the dialog it
// was asked from stays under it.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createUniqueId, onCleanup, Show } from "solid-js"
import { useMcpSignIn } from "@/components/use-mcp-sign-in"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { defineOverlay, type OverlayProps } from "../registry/overlays"

export type McpSignInProps = {
  name: string
  url: string
  state: string
  /** Takes the focus when the dialog has left the page. */
  from: Element | null
  onCode(code: string): void
  onCancel(): void
}

function McpSignIn(props: OverlayProps<McpSignInProps>) {
  const language = useLanguage()
  const platform = usePlatform()
  const id = createUniqueId()
  const signIn = useMcpSignIn({
    state: () => props.state,
    onCode: (code) => {
      props.onCode(code)
      props.close()
    },
  })
  // The app's shortcuts wait, as behind today's dialogs.
  const command = useCommand()
  command.keybinds(false)
  // The engine may have answered late: the button that asked can be gone, and the person be writing somewhere else.
  const before = document.activeElement
  onCleanup(() => {
    // However this goes away: Close, Escape, a press outside, the same server asked again, the frame leaving. After
    // onCode it changes nothing.
    props.onCancel()
    command.keybinds(true)
    // The dialog gives the focus back to a trigger only, and this one has none.
    const from = props.from?.isConnected ? props.from : before
    setTimeout(() => from instanceof HTMLElement && from.focus({ preventScroll: true }))
  })

  return (
    <VxsDialog open onOpenChange={(open: boolean) => !open && props.close()} width={480} class="vxs-mcp-sign-in">
      <VxsDialogHeader
        title={language.t("mcp.signIn.title", { name: props.name })}
        description={language.t("mcp.signIn.steps")}
        closeLabel={language.t("common.close")}
        closeTitle={language.t("vxs.tree.edit.closeTitle")}
      />
      <VxsDialogBody>
        <form id={`${id}-form`} onSubmit={signIn.finish}>
          <label for={`${id}-field`}>{language.t("mcp.signIn.field")}</label>
          <VxsTextField
            id={`${id}-field`}
            aria-label={language.t("mcp.signIn.field")}
            aria-describedby={signIn.problem() ? `${id}-problem` : undefined}
            // The browser must not keep the address: no saved form entry, no spelling service.
            autocomplete="off"
            spellcheck={false}
            // The dialog focuses its first button a tick after it opens, so the field takes the focus the tick after.
            ref={(element: HTMLInputElement) => setTimeout(() => setTimeout(() => element.focus()))}
            invalid={!!signIn.problem()}
            value={signIn.pasted()}
            onInput={(event) => signIn.paste(event.currentTarget.value)}
          />
          <Show when={signIn.problem()}>
            {(text) => (
              <p id={`${id}-problem`} data-part="problem" role="alert">
                {text()}
              </p>
            )}
          </Show>
        </form>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={() => platform.openLink(props.url)}>
          {language.t("mcp.signIn.openAgain")}
        </VxsButton>
        <VxsButton kind="ghost" onClick={() => props.close()}>
          {language.t("common.cancel")}
        </VxsButton>
        <VxsButton kind="primary" type="submit" form={`${id}-form`} disabled={!signIn.pasted().trim()}>
          {language.t("mcp.signIn.finish")}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}

export default defineOverlay({ id: "mcp-sign-in", component: McpSignIn, exclusive: false })
