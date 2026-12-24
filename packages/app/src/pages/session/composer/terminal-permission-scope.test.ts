import { describe, expect, test } from "bun:test"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import {
  commandPermissionScope,
  shownPatterns,
  terminalPermissionScope,
  unsandboxedPermissionScope,
} from "./terminal-permission-scope"

describe("terminal permission scope", () => {
  test("names the terminal and shows the text exactly as it would be typed, with Enter", () => {
    expect(
      terminalPermissionScope({
        permission: "terminal_input",
        metadata: { id: "pty_1", title: "zsh", text: "git push --force\nrm -rf build", enter: true },
      }),
    ).toEqual({
      terminal: "zsh (pty_1)",
      action: undefined,
      signal: undefined,
      rename: undefined,
      text: "git push --force\nrm -rf build",
      enter: true,
      keys: [],
    })
  })

  test("shows the keys a keys call would press", () => {
    expect(
      terminalPermissionScope({
        permission: "terminal_input",
        metadata: { id: "pty_2", title: "claude", keys: ["up", "enter", 3] },
      }),
    ).toEqual({
      terminal: "claude (pty_2)",
      action: undefined,
      signal: undefined,
      rename: undefined,
      text: undefined,
      enter: false,
      keys: ["up", "enter"],
    })
  })

  test("names what a read, wait, resize or close would do to a terminal the agent did not open", () => {
    for (const action of ["read", "wait", "resize", "close"] as const)
      expect(
        terminalPermissionScope({ permission: "terminal", metadata: { action, id: "pty_3", title: " dev server " } }),
      ).toEqual({
        terminal: "dev server (pty_3)",
        action,
        signal: undefined,
        rename: undefined,
        text: undefined,
        enter: false,
        keys: [],
      })
    expect(
      terminalPermissionScope({ permission: "terminal", metadata: { action: "type", id: "pty_3", text: "ls" } }),
    ).toEqual({
      terminal: "pty_3",
      action: undefined,
      signal: undefined,
      rename: undefined,
      text: undefined,
      enter: false,
      keys: [],
    })
  })

  test("names the signal a signal would send and the title a rename would set", () => {
    for (const signal of ["interrupt", "terminate", "kill"] as const)
      expect(
        terminalPermissionScope({ permission: "terminal", metadata: { action: "signal", id: "pty_4", signal } }),
      ).toEqual({
        terminal: "pty_4",
        action: "signal",
        signal,
        rename: undefined,
        text: undefined,
        enter: false,
        keys: [],
      })
    expect(
      terminalPermissionScope({ permission: "terminal", metadata: { action: "signal", id: "pty_4", signal: "hup" } }),
    ).toEqual({
      terminal: "pty_4",
      action: "signal",
      signal: undefined,
      rename: undefined,
      text: undefined,
      enter: false,
      keys: [],
    })
    expect(
      terminalPermissionScope({
        permission: "terminal",
        metadata: { action: "rename", id: "pty_4", title: "zsh", rename: " dev server " },
      }),
    ).toEqual({
      terminal: "zsh (pty_4)",
      action: "rename",
      rename: "dev server",
      signal: undefined,
      text: undefined,
      enter: false,
      keys: [],
    })
  })

  test("ignores other permissions and metadata that says nothing", () => {
    expect(terminalPermissionScope({ permission: "bash", metadata: { id: "pty_1", text: "ls" } })).toBeUndefined()
    expect(terminalPermissionScope({ permission: "terminal_input", metadata: { id: 1, text: 2 } })).toBeUndefined()
  })

  test("an empty line is still shown, so Enter alone is never approved blind", () => {
    expect(
      terminalPermissionScope({ permission: "terminal_input", metadata: { text: "", enter: true } }),
    ).toMatchObject({ text: "", enter: true })
  })

  test("an ask to run outside the shell sandbox shows the command and why, not only the platform", () => {
    expect(
      unsandboxedPermissionScope({
        permission: "unsandboxed_shell",
        metadata: { command: "npm test", platform: "linux", reason: "bwrap is not installed." },
      }),
    ).toEqual({ command: "npm test", reason: "bwrap is not installed." })
    expect(
      unsandboxedPermissionScope({
        permission: "unsandboxed_terminal",
        metadata: { command: "zsh", platform: "darwin", reason: "Terminals run outside the shell sandbox." },
      }),
    ).toEqual({ command: "zsh", reason: "Terminals run outside the shell sandbox." })
    expect(unsandboxedPermissionScope({ permission: "bash", metadata: { command: "ls" } })).toBeUndefined()
    expect(unsandboxedPermissionScope({ permission: "unsandboxed_shell", metadata: { command: 1 } })).toBeUndefined()
  })

  test("a command ask shows the whole line and where it runs, not only what its rules match", () => {
    const metadata = { command: " cd src && touch g ", workdir: "app" }
    expect(commandPermissionScope({ permission: "bash", metadata })).toEqual({
      command: "cd src && touch g",
      workdir: "app",
      reason: undefined,
    })
    expect(commandPermissionScope({ permission: "bash", metadata: { command: "" } })).toBeUndefined()
    expect(commandPermissionScope({ permission: "edit", metadata })).toBeUndefined()
  })

  test("a command after computer use is one command, with the reason it asks and without the engine's marker", () => {
    const reason = PermissionPolicy.AFTER_SCREEN_COMMAND_REASON
    const mark = PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX
    expect(commandPermissionScope({ permission: "bash", metadata: { command: "git push", reason } })).toEqual({
      command: "git push",
      workdir: undefined,
      reason,
    })
    expect(shownPatterns({ permission: "bash", patterns: ["git push", `${mark}git push`] })).toEqual(["git push"])
    expect(shownPatterns({ permission: "bash", patterns: [`${mark}cd .`] })).toEqual(["cd ."])
    // Another tool's own words stay as they are.
    expect(shownPatterns({ permission: "grep", patterns: [`${mark}x`, "x"] })).toEqual([`${mark}x`, "x"])
  })
})
