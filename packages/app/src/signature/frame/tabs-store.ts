// Settings › Appearance › "Show open sessions as tabs". Off by default, which changes nothing.
import { createSignal } from "solid-js"

const KEY = "vector.shell.session-tabs.v1"
const [shown, setShown] = createSignal(typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "true")

export function useShellSessionTabs() {
  return {
    shown,
    setShown: (value: boolean) => {
      localStorage.setItem(KEY, String(value))
      setShown(value)
    },
  }
}
