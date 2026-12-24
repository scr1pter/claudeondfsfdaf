// "Check changes in the browser after each edit": one setting, on the Settings page and in the Browser panel's menus.
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { nothingRunning } from "@/components/settings-v2/subagent-switches"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { browserOn, type BrowserRules } from "./browser-model"
import { useStopWorkQuestion } from "./stop-work"

/** Saving reloads the engine, which stops what is running, so ask first as the Agents and Playbooks pages do. */
export function useAskedSave(beforeAsking?: () => void) {
  const language = useLanguage()
  const work = useRunningWork({ settled: true })
  const question = useStopWorkQuestion()
  return {
    confirm: (title: string, apply: () => void) => {
      void work.currentWork().then((current) => {
        if (nothingRunning(current)) return apply()
        beforeAsking?.()
        question.ask({ title, work: current, confirm: language.t("vxs.settings.playbooks.confirm"), onConfirm: apply })
      })
    },
    dialog: question.dialog,
  }
}

/**
 * The engine adds the instruction to check pages only while this is on (session/prompt.ts). Put `dialog()` once in the
 * page; `beforeAsking` runs before its question opens.
 */
export function useBrowserCheck(beforeAsking?: () => void) {
  const language = useLanguage()
  const serverSync = useServerSync()
  const asked = useAskedSave(beforeAsking)
  const config = () => serverSync().globalConfig()
  return {
    on: () => !!config()?.experimental?.browser_check,
    usable: () => {
      const permission = config()?.permission
      return (
        !!config() &&
        !config()?.locked?.includes("experimental") &&
        browserOn(typeof permission === "object" && permission ? (permission as BrowserRules) : {})
      )
    },
    set: (value: boolean) =>
      asked.confirm(
        language.t("vxs.settings.browser.checks"),
        () =>
          void serverSync()
            .updateConfig({ experimental: { browser_check: value } })
            .then(() =>
              showVxsToast({ title: language.t("vxs.settings.browser.saved"), variant: "pill", duration: 2400 }),
            )
            .catch((error: unknown) =>
              showVxsToast({
                title: language.t("vxs.settings.browser.failed"),
                description: formatServerError(error, language.t),
                dismissLabel: language.t("common.dismiss"),
              }),
            ),
      ),
    dialog: asked.dialog,
  }
}
