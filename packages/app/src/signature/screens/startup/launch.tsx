// "Still starting…": what the app draws while it waits for a server. At launch the page's own launch screen
// (features/launch), which looks the same, covers it and speaks for it, so the line stays out until that is gone; it is
// seen after switching servers.
import { useLanguage } from "@/context/language"
import { StartupScreen } from "./startup-screen"

export function StartupLaunch() {
  const language = useLanguage()
  return (
    <StartupScreen name="launch">
      <p data-part="note" role="status">
        {language.t("vxs.startup.launch")}
      </p>
    </StartupScreen>
  )
}
