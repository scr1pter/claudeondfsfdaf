// Settings › Browser › Links: where a link in the chat or in tool output opens. "system" (your default browser) is
// today's behaviour and the default; holding ⌘ (Ctrl elsewhere) picks the other one for that click.
import { createSignal } from "solid-js"

const KEY = "vector.shell.open-links.v1"
export type LinkTarget = "vector" | "system"

const read = (): LinkTarget => {
  if (typeof localStorage === "undefined") return "system"
  return localStorage.getItem(KEY) === "vector" ? "vector" : "system"
}
const [target, setTarget] = createSignal<LinkTarget>(read())

export function linkTarget(chosen: LinkTarget, other: boolean): LinkTarget {
  if (!other) return chosen
  return chosen === "vector" ? "system" : "vector"
}

export function useShellLinks() {
  return {
    target,
    setTarget: (value: LinkTarget) => {
      localStorage.setItem(KEY, value)
      setTarget(value)
    },
  }
}
