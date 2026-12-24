// Signing in to Vector from the first run: the "Get set up" card, the sidebar's account row and Connect a model share
// this. The sign-in itself is the desktop app's, which opens the browser; Vector learns of it through the account
// bridge (sidebar/footer/account.ts), so nothing here waits for it.
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { showToast } from "@/utils/toast"

export function useSignIn() {
  const language = useLanguage()
  const platform = usePlatform()
  const failed = (message?: string) =>
    showToast({
      variant: "error",
      title: language.t("vxs.new.setup.model.signIn"),
      description: message ?? language.t("freeModels.start.signInFailed"),
    })

  return {
    /** `told`: whether the caller shows the desktop's own reason already, so it is not said twice. */
    start: (told?: () => boolean) => {
      // Outside the desktop app the engine itself is signed in, so this says how.
      if (!platform.vectorAccount)
        return void showToast({
          title: language.t("vxs.new.setup.model.signIn"),
          description: language.t("freeModels.start.signInEngine"),
        })
      void platform.vectorAccount
        .start()
        .then((status) => status.error && !told?.() && failed(status.error))
        .catch(() => failed())
    },
    cancel: () => void platform.vectorAccount?.cancel().catch(() => undefined),
  }
}
