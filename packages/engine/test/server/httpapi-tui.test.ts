import { afterEach, describe, expect, test } from "bun:test"
import { GlobalBus, type GlobalEvent } from "@/bus/global"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

// The TUI remote-control routes publish a command for the attached TUI to run. Each test reads the commands they
// published, as the TUI's tui.command.execute listener receives them.

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

async function published(directory: string, route: string, body?: unknown) {
  const commands: unknown[] = []
  const listener = (event: GlobalEvent) => {
    if (event.directory === directory && event.payload?.type === "tui.command.execute")
      commands.push(event.payload.properties.command)
  }
  GlobalBus.on("event", listener)
  try {
    const response = await Server.Default().app.request(route, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vector-directory": directory },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, commands }
  } finally {
    GlobalBus.off("event", listener)
  }
}

describe("TUI remote-control HttpApi", () => {
  test("open-themes opens the theme picker, not the session list", async () => {
    await using tmp = await tmpdir({ git: true })

    expect(await published(tmp.path, "/tui/open-themes")).toEqual({ status: 200, commands: ["theme.switch"] })
    expect(await published(tmp.path, "/tui/open-sessions")).toEqual({ status: 200, commands: ["session.list"] })
  })

  test("execute-command runs legacy keybind names and the TUI's own command names, and refuses an empty one", async () => {
    await using tmp = await tmpdir({ git: true })
    const execute = (command: string) => published(tmp.path, "/tui/execute-command", { command })

    expect(await execute("session_new")).toEqual({ status: 200, commands: ["session.new"] })
    expect(await execute("agent_cycle")).toEqual({ status: 200, commands: ["agent.cycle"] })
    // A legacy keybind name the TUI maps, beyond the few the route used to know.
    expect(await execute("theme_list")).toEqual({ status: 200, commands: ["theme.switch"] })
    // The TUI's own names pass through as /tui/publish passes them.
    expect(await execute("session.new")).toEqual({ status: 200, commands: ["session.new"] })
    expect(await execute("theme.switch")).toEqual({ status: 200, commands: ["theme.switch"] })
    // An object's own property names are not legacy names.
    expect(await execute("constructor")).toEqual({ status: 200, commands: ["constructor"] })
    expect(await execute(" ")).toEqual({ status: 400, commands: [] })
  })
})
