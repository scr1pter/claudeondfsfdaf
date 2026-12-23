import { createSignal, onCleanup } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { TextField } from "@vectordevai/ui/text-field"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { redirectCode } from "@/context/global-sync/mcp"

/**
 * Asks for the address a sign-in on this computer ended on, for an engine on another computer (`signInMcp`). Resolves
 * with its code once it checks out, or undefined when the dialog closes without one.
 */
export function askMcpSignIn(
  dialog: ReturnType<typeof useDialog>,
  input: { name: string; url: string; state: string },
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const answer: { code?: string } = {}
    dialog.push(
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
}

export function DialogMcpSignIn(props: { name: string; url: string; state: string; onCode: (code: string) => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const platform = usePlatform()
  const [pasted, setPasted] = createSignal("")
  const [problem, setProblem] = createSignal<string>()

  const finish = (event: SubmitEvent) => {
    event.preventDefault()
    const result = redirectCode(pasted(), props.state)
    if ("problem" in result) {
      setProblem(language.t(`mcp.signIn.problem.${result.problem}`))
      return
    }
    props.onCode(result.code)
    dialog.close()
  }

  return (
    <Dialog title={language.t("mcp.signIn.title", { name: props.name })} class="w-full max-w-[480px] mx-auto">
      <form onSubmit={finish} class="flex flex-col gap-4 p-6 pt-0">
        <p class="text-13-regular text-text-base">{language.t("mcp.signIn.steps")}</p>
        <TextField
          autofocus
          type="text"
          label={language.t("mcp.signIn.field")}
          value={pasted()}
          onChange={(value) => {
            setPasted(value)
            setProblem(undefined)
          }}
          validationState={problem() ? "invalid" : "valid"}
          error={problem()}
        />
        <div class="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => platform.openLink(props.url)}>
            {language.t("mcp.signIn.openAgain")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!pasted().trim()}>
            {language.t("mcp.signIn.finish")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
