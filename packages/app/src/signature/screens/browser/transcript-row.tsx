// A browser call in the chat (blend 6.D, "Transcript browser row"): what Vector did and where, opening to the picture it
// took and what the page answered. Only in the new design: today's chat keeps its generic row.
import type { ToolPart } from "@vectordevai/sdk/v2"
import { BasicTool, GenericTool } from "@vectordevai/session-ui/basic-tool"
import { ToolRegistry, type ToolProps } from "@vectordevai/session-ui/message-part"
import { useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { createMemo, Show, untrack } from "solid-js"
import { unwrap } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { browserCall, isBrowserTool } from "./steps"

let registered = false
export function registerBrowserRow() {
  if (registered) return
  registered = true
  ToolRegistry.register({ name: "browser", render: BrowserRow })
}

function BrowserRow(props: ToolProps) {
  const vxs = useSignatureAppearance()
  return (
    <Show when={vxs()} fallback={<GenericTool {...props} />}>
      <Row {...props} />
    </Show>
  )
}

function Row(props: ToolProps) {
  const sync = useSync()
  const language = useLanguage()
  // The row is handed a call's input but not the call, which knows whether it was done and what its handles were named.
  // Read again only when this call moves on: a long session has many of these rows, and its parts change all the time.
  const call = createMemo(() => {
    const input = unwrap(props.input)
    const id = props.sessionID
    if (!id || props.status !== "completed") return
    return untrack(() => {
      const calls = (sync().data.message[id] ?? [])
        .flatMap((message) => sync().data.part[message.id] ?? [])
        .filter((part): part is ToolPart => part.type === "tool" && isBrowserTool(part))
      const at = calls.findLastIndex((part) => unwrap(part.state.input) === input)
      const part = calls[at]
      return part && browserCall(part, calls.slice(0, at))
    })
  })
  const done = () => {
    const verb = call()?.verb
    return verb ? [language.t(verb), call()?.target].filter(Boolean).join(" ") : language.t("vxs.browser.row.undone")
  }
  const output = () => call()?.output.trim()
  return (
    <Show when={props.status !== "completed" || call()} fallback={<GenericTool {...props} />}>
      <BasicTool
        {...props}
        icon="window-cursor"
        trigger={{
          title: language.t("vxs.browser.label"),
          subtitleClass: "vxs-browser-said",
          subtitle: [done(), call()?.where].filter(Boolean).join(" · "),
        }}
        hideDetails={props.hideDetails || (!call()?.shot && !output())}
      >
        <div data-vxs-part="browser-call">
          <Show when={call()?.shot}>
            {(shot) => <img src={shot()} alt={language.t("vxs.browser.row.shot")} draggable={false} />}
          </Show>
          <Show when={output()}>
            {(text) => (
              <pre tabIndex={0} aria-label={language.t("vxs.browser.row.output")}>
                {text()}
              </pre>
            )}
          </Show>
        </div>
      </BasicTool>
    </Show>
  )
}
