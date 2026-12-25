// The address a sign-in on this computer ended on, pasted back for an engine on another computer: the state behind
// today's dialog (dialog-mcp-sign-in.tsx) and the Signature one (signature/overlays/mcp-sign-in.overlay.tsx). The
// address carries the sign-in's code: it goes to redirectCode and nowhere else, never into a log, a toast or storage.
import { createSignal } from "solid-js"
import { useLanguage } from "@/context/language"
import { redirectCode } from "@/context/global-sync/mcp"

export function useMcpSignIn(input: { state: () => string; onCode: (code: string) => void }) {
  const language = useLanguage()
  const [pasted, setPasted] = createSignal("")
  const [problem, setProblem] = createSignal<string>()

  return {
    pasted,
    problem,
    paste: (value: string) => {
      setPasted(value)
      setProblem(undefined)
    },
    finish: (event: SubmitEvent) => {
      event.preventDefault()
      const result = redirectCode(pasted(), input.state())
      if ("problem" in result) {
        setProblem(language.t(`mcp.signIn.problem.${result.problem}`))
        return
      }
      input.onCode(result.code)
    },
  }
}
