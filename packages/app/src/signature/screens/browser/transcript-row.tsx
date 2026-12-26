// A browser call in the chat (blend 6.D, "Transcript browser row"): what Vector did and where, opening to the picture it
// took and what the page answered. Only in the new design: today's chat keeps its generic row.
import { BasicTool, GenericTool } from "@vectordevai/session-ui/basic-tool"
import { ToolRegistry, type ToolProps } from "@vectordevai/session-ui/message-part"
import { useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { createMemo, Show, untrack } from "solid-js"
import { unwrap } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { plain, rowCall } from "./steps"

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
    // A call still being written has no input to name it by.
    if (!id || (props.status !== "completed" && props.status !== "running")) return
    return untrack(() => {
      // Read as it is, past the store's own reading of every part, which takes most of the time.
      const parts = unwrap(sync().data.part)
      return rowCall(unwrap(sync().data.message[id] ?? []), (message) => parts[message] ?? [], input)
    })
  })
  const said = () => {
    if (props.status === "pending") return ""
    const verb = call()?.verb
    return verb
      ? [language.t(verb), plain(call()?.target ?? "")].filter(Boolean).join(" ")
      : language.t("vxs.browser.row.undone")
  }
  /** The call waits for the person's answer: it has not happened, and the ask over the message box says what it is. */
  const asked = () =>
    (sync().data.permission[props.sessionID ?? ""] ?? []).some((item) =>
      sync().data.part[item.tool?.messageID ?? ""]?.some(
        (part) =>
          part.type === "tool" && part.callID === item.tool?.callID && unwrap(part.state.input) === unwrap(props.input),
      ),
    )
  const output = () => call()?.output.trim()
  const opens = () => !!call()?.shot || !!output()
  return (
    <Show when={props.status !== "completed" || call()} fallback={<GenericTool {...props} />}>
      <Show when={!asked()}>
        <BasicTool
          {...props}
          icon="window-cursor"
          trigger={{
            title: language.t("vxs.browser.label"),
            subtitleClass: "vxs-browser-said",
            subtitle: [said(), call()?.where].filter(Boolean).join(" · "),
          }}
          hideDetails={props.hideDetails || !opens()}
          still={!opens()}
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
    </Show>
  )
}
