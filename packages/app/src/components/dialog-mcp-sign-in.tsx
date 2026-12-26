import { onCleanup } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { TextField } from "@vectordevai/ui/text-field"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { hasDoor, openDoor } from "@/signature/frame/doors"
import { useMcpSignIn } from "./use-mcp-sign-in"

/** The redesign's question on the screen. It shows one at a time, where today's dialogs lie on top of each other. */
const shown: { name?: string; answer?: Promise<unknown> } = {}

/**
 * Asks for the address a sign-in on this computer ended on, for an engine on another computer (`signInMcp`). Resolves
 * with its code once it checks out, or undefined when the dialog closes without one. `from` had the focus when the
 * person asked, and has it again when the redesign's dialog closes.
 */
export function askMcpSignIn(
  dialog: ReturnType<typeof useDialog>,
  input: { name: string; url: string; state: string },
  from: Element | null = null,
): Promise<string | undefined> {
  // Today's dialogs are drawn over the redesign's and take Escape first, so a sign-in asked for while one is open goes
  // on top of it. `true` says that only the redesign's own are open.
  if ((dialog.active && dialog.active !== true) || !hasDoor("mcp-sign-in"))
    return new Promise((resolve) => {
      const answer: { code?: string } = {}
      void dialog.push(
        () => {
          // A dialog shown over the stack disposes this one without its onClose; the sign-in then ends as cancelled.
          onCleanup(() => resolve(answer.code))
          return (
            <DialogMcpSignIn
              {...input}
              onCode={(code) => {
                answer.code = code
              }}
            />
          )
        },
        () => resolve(answer.code),
      )
    })
  // Another server's question waits until this one is answered or closed: in its place it would take what was pasted
  // with it. The same server asked again is the newer sign-in, and takes the place of the older one. What waited is
  // asked from the start, because the redesign can have been turned off by then.
  if (shown.answer && shown.name !== input.name) return shown.answer.then(() => askMcpSignIn(dialog, input, from))
  const answer = new Promise<string | undefined>((resolve) =>
    openDoor("mcp-sign-in", { ...input, from, onCode: resolve, onCancel: () => resolve(undefined) }),
  )
  Object.assign(shown, { name: input.name, answer })
  void answer.then(() => {
    if (shown.answer === answer) shown.answer = undefined
  })
  return answer
}

export function DialogMcpSignIn(props: { name: string; url: string; state: string; onCode: (code: string) => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const platform = usePlatform()
  const signIn = useMcpSignIn({
    state: () => props.state,
    onCode: (code) => {
      props.onCode(code)
      dialog.close()
    },
  })

  return (
    <Dialog title={language.t("mcp.signIn.title", { name: props.name })} class="w-full max-w-[480px] mx-auto">
      <form onSubmit={signIn.finish} class="flex flex-col gap-4 p-6 pt-0">
        <p class="text-13-regular text-text-base">{language.t("mcp.signIn.steps")}</p>
        <TextField
          autofocus
          type="text"
          label={language.t("mcp.signIn.field")}
          value={signIn.pasted()}
          onChange={signIn.paste}
          validationState={signIn.problem() ? "invalid" : "valid"}
          error={signIn.problem()}
        />
        <div class="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => platform.openLink(props.url)}>
            {language.t("mcp.signIn.openAgain")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!signIn.pasted().trim()}>
            {language.t("mcp.signIn.finish")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
