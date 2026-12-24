/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui"
import { useRenderer } from "@opentui/solid"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { createSignal, onCleanup, Show } from "solid-js"
import { directory, mount } from "../cli/cmd/tui/sync-fixture"
import { tmpdir } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"
import { TuiConfigProvider } from "../../src/config"
import { LocationProvider } from "../../src/context/location"
import { ThemeProvider } from "../../src/context/theme"
import { VectorKeymapProvider, registerVectorKeymap } from "../../src/keymap"
import { PermissionPrompt } from "../../src/routes/session/permission"

// The permission prompt as the session view renders it, with the tool call it is about in the real sync store.

test("a command and what Allow always saves show the characters that would hide or reorder part of them", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const command = 'echo "a\u202Egnp.exe"\necho x\u200By'
  const request: PermissionRequest = {
    id: "per_a",
    sessionID: "ses_a",
    permission: "bash",
    patterns: [command],
    always: ["ls *", "sudo a\u202Eb"],
    metadata: {},
    tool: { messageID: "msg_a", callID: "call_a" },
  }
  const [shown, setShown] = createSignal(false)
  function Harness() {
    const renderer = useRenderer()
    const keymap = createDefaultOpenTuiKeymap(renderer)
    const config = createTuiResolvedConfig({})
    onCleanup(registerVectorKeymap(keymap, renderer, config))
    return (
      <VectorKeymapProvider keymap={keymap}>
        <TuiConfigProvider config={config}>
          <ThemeProvider mode="dark">
            <Show when={shown()}>
              <LocationProvider>
                <PermissionPrompt request={request} />
              </LocationProvider>
            </Show>
          </ThemeProvider>
        </TuiConfigProvider>
      </VectorKeymapProvider>
    )
  }
  const { app, emit } = await mount(undefined, tmp.path, undefined, undefined, () => <Harness />)
  const frame = async (text: string) => {
    const start = Date.now()
    while (Date.now() - start < 4000) {
      await app.renderOnce()
      if (app.captureCharFrame().includes(text)) return
      await Bun.sleep(10)
    }
    throw new Error(`Frame missing ${text}: ${app.captureCharFrame()}`)
  }
  try {
    emit({
      directory,
      project: "proj_test",
      payload: {
        id: "evt_part",
        type: "message.part.updated",
        properties: {
          sessionID: "ses_a",
          time: 1,
          part: {
            id: "prt_a",
            sessionID: "ses_a",
            messageID: "msg_a",
            type: "tool",
            callID: "call_a",
            tool: "bash",
            state: { status: "running", input: { command }, time: { start: 1 } },
          },
        },
      },
    })
    setShown(true)
    await frame('$ echo "a\\u{202e}gnp.exe"')
    expect(app.captureCharFrame()).toContain("echo x\\u{200b}y")
    app.mockInput.pressArrow("right")
    app.mockInput.pressEnter()
    await frame("- sudo a\\u{202e}b")
    expect(app.captureCharFrame()).toContain("Still asks if a command may read outside")
  } finally {
    app.renderer.destroy()
  }
})
