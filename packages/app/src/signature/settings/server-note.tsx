// The line under a page's title when what the page saves goes to another server than the window's. Apart from
// server-scope.tsx, which says it, because parts.tsx shows it and everything that uses a part would load the servers too.
import { createContext, Show, useContext, type Accessor } from "solid-js"
import { useLanguage } from "@/context/language"

/** That server's name. */
export const SettingsServerName = createContext<Accessor<string | undefined>>()

export function SettingsServerNote() {
  const language = useLanguage()
  const name = useContext(SettingsServerName)
  return (
    <Show when={name?.()}>
      {(name) => <p data-part="server">{language.t("vxs.settings.server", { name: name() })}</p>}
    </Show>
  )
}
