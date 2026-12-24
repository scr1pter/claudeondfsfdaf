// "Check changes in the browser after each edit", as the full view's More menu has it (board Browser B). The same
// setting as in Settings › Browser: the engine reads it, and saving it stops running work, so that is asked first.
import { nothingRunning } from "@/components/settings-v2/subagent-switches"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { browserOn, type BrowserRules } from "../../settings/pages/browser-model"
import { useStopWorkQuestion } from "../../settings/pages/stop-work"

export function useBrowserCheck() {
  const language = useLanguage()
  const serverSync = useServerSync()
  const work = useRunningWork({ settled: true })
  const question = useStopWorkQuestion()
  const config = () => serverSync().globalConfig()
  const on = () => !!config()?.experimental?.browser_check
  const save = (value: boolean) =>
    void serverSync()
      .updateConfig({ experimental: { browser_check: value } })
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: language.t("vxs.settings.browser.failed"),
          description: formatServerError(error, language.t),
        }),
      )
  return {
    on,
    usable: () => {
      const permission = config()?.permission
      return (
        !!config() &&
        !config()?.locked?.includes("experimental") &&
        browserOn(typeof permission === "object" && permission ? (permission as BrowserRules) : {})
      )
    },
    toggle: () => {
      const value = !on()
      void work.currentWork().then((current) => {
        if (nothingRunning(current)) return save(value)
        question.ask({
          title: language.t("vxs.settings.browser.checks"),
          work: current,
          confirm: language.t("vxs.settings.playbooks.confirm"),
          onConfirm: () => save(value),
        })
      })
    },
    dialog: question.dialog,
  }
}
