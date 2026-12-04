/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui"
import { testRender, useRenderer } from "@opentui/solid"
import { onCleanup, onMount } from "solid-js"
import { tmpdir } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createEventSource, createFetch, directory, json } from "../fixture/tui-sdk"
import { ArgsProvider } from "../../src/context/args"
import { ExitProvider } from "../../src/context/exit"
import { KVProvider } from "../../src/context/kv"
import { PermissionProvider } from "../../src/context/permission"
import { ProjectProvider } from "../../src/context/project"
import { RouteProvider } from "../../src/context/route"
import { SDKProvider } from "../../src/context/sdk"
import { SyncProvider, useSync } from "../../src/context/sync"
import { ThemeProvider } from "../../src/context/theme"
import { TuiConfigProvider } from "../../src/config"
import { VectorKeymapProvider, registerVectorKeymap } from "../../src/keymap"
import { DialogProvider } from "../../src/ui/dialog"
import { Toast, ToastProvider } from "../../src/ui/toast"
import type { PromptInfo } from "../../src/component/prompt/history"
import { DialogMessage } from "../../src/routes/session/dialog-message"

const sessionID = "ses_dialog_revert"
const messageID = "msg_dialog_revert"
const session = { id: sessionID, title: "revert", time: { created: 0, updated: 0 }, version: "1.15.13", directory }
const user = {
  id: messageID,
  sessionID,
  role: "user" as const,
  agent: "build",
  model: { providerID: "test", modelID: "model" },
  time: { created: 1 },
}
const WORKFLOW = "Workflow runs cannot be reverted; resume them with the workflow tool."

// A message's Revert never read the server's answer: a refused revert looked done and refilled the composer with the
// message, ready to be sent again.
test("a message's Revert refills the composer only once the server reverted, and shows a refusal", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const events: string[] = []
  const answer = { refuse: true }
  const calls = createFetch((url) => {
    if (url.pathname === `/session/${sessionID}`) return json(session)
    if (url.pathname === `/session/${sessionID}/message`)
      return json([
        {
          info: user,
          parts: [{ id: "prt_dialog_revert", sessionID, messageID, type: "text", text: "fix the bug" }],
        },
      ])
    if (url.pathname === `/session/${sessionID}/todo` || url.pathname === `/session/${sessionID}/diff`) return json([])
    if (url.pathname !== `/session/${sessionID}/revert`) return undefined
    events.push("revert")
    if (answer.refuse) return json({ _tag: "ConflictError", resource: "workflow", message: WORKFLOW }, { status: 409 })
    return json(session)
  })
  const sync: { current?: ReturnType<typeof useSync> } = {}

  function Probe() {
    const current = useSync()
    onMount(() => {
      sync.current = current
    })
    return <box />
  }

  function Harness() {
    const renderer = useRenderer()
    const keymap = createDefaultOpenTuiKeymap(renderer)
    const config = createTuiResolvedConfig({})
    onCleanup(registerVectorKeymap(keymap, renderer, config))
    return (
      <TestTuiContexts paths={{ state: tmp.path }}>
        <VectorKeymapProvider keymap={keymap}>
          <TuiConfigProvider config={config}>
            <ArgsProvider>
              <KVProvider>
                <ThemeProvider mode="dark">
                  <ToastProvider>
                    <DialogProvider>
                      <SDKProvider
                        url="http://test"
                        directory={directory}
                        fetch={calls.fetch}
                        events={createEventSource().source}
                      >
                        <PermissionProvider>
                          <ProjectProvider>
                            <ExitProvider exit={() => {}}>
                              <SyncProvider>
                                <RouteProvider>
                                  <Probe />
                                  <DialogMessage
                                    sessionID={sessionID}
                                    messageID={messageID}
                                    setPrompt={(prompt: PromptInfo) => events.push(`prompt ${prompt.input}`)}
                                  />
                                  <Toast />
                                </RouteProvider>
                              </SyncProvider>
                            </ExitProvider>
                          </ProjectProvider>
                        </PermissionProvider>
                      </SDKProvider>
                    </DialogProvider>
                  </ToastProvider>
                </ThemeProvider>
              </KVProvider>
            </ArgsProvider>
          </TuiConfigProvider>
        </VectorKeymapProvider>
      </TestTuiContexts>
    )
  }

  const app = await testRender(() => <Harness />, { kittyKeyboard: true, width: 100, height: 30 })
  const until = async (done: () => boolean, what: string) => {
    const deadline = Date.now() + 4000
    for (;;) {
      await app.renderOnce()
      if (done()) return
      if (Date.now() > deadline) throw new Error(`${what} never happened: ${app.captureCharFrame()}`)
      await Bun.sleep(10)
    }
  }
  try {
    await until(() => sync.current?.status === "complete", "sync")
    await sync.current!.session.sync(sessionID)
    await until(() => app.captureCharFrame().includes("Revert"), "the Revert option")

    app.mockInput.pressEnter()
    await until(() => app.captureCharFrame().includes("Workflow runs cannot be reverted"), "the refusal toast")
    expect(events).toEqual(["revert"])

    answer.refuse = false
    app.mockInput.pressEnter()
    await until(() => events.length === 3, "the second revert")
    expect(events).toEqual(["revert", "revert", "prompt fix the bug"])
  } finally {
    app.renderer.destroy()
  }
})
