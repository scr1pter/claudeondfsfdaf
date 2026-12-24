// The desktop app's main process for the agents-b specs, without Electron: the real scheduler that runs Automations,
// the real tray menu and background-mode decision, the real coding-agent detection, and the real agent workspaces that
// run Vector or a coding agent in a worktree, served on a loopback port so the page's window.api (support.ts) and the
// specs reach them. electron.ts, preloaded by Bun, stands in for Electron itself. The wiring between them is what the
// desktop app's index.ts does at startup (createTray's handlers, the scheduler's change and finish listeners, the
// window-all-closed decision).
//
//   bun --preload ./electron.ts ./sidecar.ts <engine URL>    prints {"port":<n>} once it listens on 127.0.0.1
import {
  backgroundModeStatus,
  requestQuit,
  runsInProgress,
  setBackgroundModePreference,
  watchWithoutWindows,
} from "../../../../../desktop/src/main/background-mode"
import { agentCommands, detectExternalAgents, listAgentModels } from "../../../../../desktop/src/main/external-agents"
import { desktopRunCount, engineEventSource, startKeepAwake } from "../../../../../desktop/src/main/keep-awake"
import { saveRepoRule } from "../../../../../desktop/src/main/repo-rules"
import { createScheduledAgents } from "../../../../../desktop/src/main/scheduled-agents"
import {
  createTray,
  forgetNotices,
  noticeShown,
  notifyScheduledRunFinished,
  updateTray,
} from "../../../../../desktop/src/main/tray"
// The stand-in itself, already loaded by --preload, for what it records: the desktop's modules get the same objects as
// "electron".
import { Notification, Tray, app } from "./electron"

const engine = { url: process.argv[2] ?? "", username: null, password: null }
if (!engine.url) throw new Error("Usage: sidecar.ts <engine URL>")

// The computer's clock as the scheduler reads it. A spec moves it to stand for the clock changing, or for days that
// passed while Vector was closed.
const clock = { offset: 0 }
const scheduler = createScheduledAgents({ now: () => new Date(Date.now() + clock.offset) })
const opened = { count: 0 }
const windows = { open: true }

// Follows the engine's event stream as the desktop app does, so the sessions with a turn running are counted.
const keepAwake = startKeepAwake({
  source: engineEventSource({ url: engine.url, username: "vector", password: "" }),
  blocker: { start: () => 0, stop: () => {} },
})
const workState = () => {
  const sessions = keepAwake.sessions()
  return {
    ...scheduler.workState(),
    agents: sessions.working + desktopRunCount(),
    agentsWaiting: sessions.waiting,
    agentsWorking: runsInProgress(),
    noticeShown: noticeShown(),
  }
}
const withoutWindows = watchWithoutWindows({
  windowless: () => !windows.open,
  state: workState,
  quit: () => app.quit(),
  // The app looks every 10 seconds.
  everyMs: 500,
})

createTray({
  readState: workState,
  openVector: () => {
    opened.count += 1
    windows.open = true
  },
  runNext: () => {
    scheduler.runNext()
    void updateTray()
  },
  setAllPaused: (paused) => {
    scheduler.setAllPaused(paused)
    void updateTray()
  },
  quit: () => {
    requestQuit()
    app.quit()
  },
})
scheduler.onChanged(() => void updateTray())
scheduler.onRunFinished((record) => {
  notifyScheduledRunFinished(record)
  void updateTray()
  if (!windows.open) void withoutWindows.settle()
})
scheduler.start(async () => engine)

const trayNow = async () => {
  await updateTray()
  const tray = Tray.created.at(-1)
  return {
    tooltip: tray?.tooltip ?? "",
    items: (tray?.menu ?? []).map((item) => ({ label: item.label, enabled: item.enabled !== false, type: item.type })),
  }
}

type Body = { args?: unknown[]; [key: string]: unknown }
const routes: Record<string, (body: Body) => unknown> = {
  "/scheduled/list": (body) => scheduler.list(...((body.args ?? []) as Parameters<typeof scheduler.list>)),
  "/scheduled/create": (body) => scheduler.create(...((body.args ?? []) as Parameters<typeof scheduler.create>)),
  "/scheduled/cancel": (body) => scheduler.cancel(...((body.args ?? []) as Parameters<typeof scheduler.cancel>)),
  "/scheduled/setPaused": (body) =>
    scheduler.setPaused(...((body.args ?? []) as Parameters<typeof scheduler.setPaused>)),
  "/scheduled/remove": (body) => scheduler.remove(...((body.args ?? []) as Parameters<typeof scheduler.remove>)),
  // What the scheduler's own timer does every 20 seconds, now. Answers once every run it started has settled.
  "/scheduled/tick": () => scheduler.tick().then(() => scheduler.list()),
  "/scheduled/work": () => scheduler.workState(),
  "/clock": (body) => {
    clock.offset = Number(body.offset ?? 0)
    return { now: new Date(Date.now() + clock.offset).toISOString() }
  },
  "/tray": () => trayNow(),
  "/tray/click": async (body) => {
    const tray = Tray.created.at(-1)
    if (body.label === "icon") {
      tray?.handlers.get("click")?.()
      return trayNow()
    }
    const item = tray?.menu.find((entry) => entry.label === body.label)
    if (!item) throw new Error(`The tray menu has no item "${String(body.label)}"`)
    if (item.enabled === false) throw new Error(`The tray menu item "${String(body.label)}" is disabled`)
    item.click?.()
    return trayNow()
  },
  "/tray/notifications": () => Notification.shown,
  // Clicks the newest one.
  "/tray/notifications/click": () => Notification.created.at(-1)?.handlers.get("click")?.(),
  "/app": () => ({ quitCalls: app.quitCalls, opened: opened.count }),
  // The desktop app's window-all-closed handler: it asks background mode whether to stay running, and quits if not.
  "/app/window-all-closed": async () => {
    windows.open = false
    forgetNotices()
    const status = await backgroundModeStatus(workState())
    await withoutWindows.settle()
    await updateTray()
    return { ...status, quitCalls: app.quitCalls }
  },
  "/background/preference": (body) =>
    setBackgroundModePreference(body.value as Parameters<typeof setBackgroundModePreference>[0]),
  "/external/detect": (body) => detectExternalAgents(...((body.args ?? []) as Parameters<typeof detectExternalAgents>)),
  "/external/models": (body) => listAgentModels(...((body.args ?? []) as Parameters<typeof listAgentModels>)),
  // As the desktop's IPC handler asks it: the engine says whether zero data retention lets the agent open to sign in.
  "/external/commands": async (body) => {
    const { engineZeroDataRetention } = await import("../../../../../desktop/src/main/parallel-workspaces")
    return agentCommands(body.args?.[0], { zeroDataRetention: () => engineZeroDataRetention(engine) })
  },
  // A repository rule, saved as the desktop's repo-rules IPC handler saves it.
  "/rules/save": (body) => saveRepoRule(...((body.args ?? []) as Parameters<typeof saveRepoRule>)),
  ...Object.fromEntries(
    ["list", "create", "refresh", "run", "followUp", "setRuntimeModel", "stop", "discard", "remove", "mainDiff"].map(
      (name) => [`/parallel/${name}`, (body: Body) => parallel(name, body.args ?? [])],
    ),
  ),
}

// window.api.parallelWorkspaces, as the desktop app's parallel-workspaces IPC handlers answer it: the launcher's agent
// workspaces, run by the user's own coding agent or by Vector. The module, with the git, store and engine work it
// brings, loads on first use, since only the coding agents need it.
async function parallel(name: string, args: unknown[]) {
  const workspaces = await import("../../../../../desktop/src/main/parallel-workspaces")
  const calls: Record<string, () => unknown> = {
    list: () => workspaces.listParallelWorkspaces(...(args as Parameters<typeof workspaces.listParallelWorkspaces>)),
    create: () => workspaces.createParallelWorkspace(...(args as Parameters<typeof workspaces.createParallelWorkspace>)),
    refresh: () =>
      workspaces.refreshParallelWorkspace(...(args as Parameters<typeof workspaces.refreshParallelWorkspace>)),
    run: () => workspaces.runParallelWorkspace(String(args[0]), engine, args[1] as number | undefined),
    followUp: () => workspaces.followUpParallelWorkspace(String(args[0]), engine, String(args[1])),
    setRuntimeModel: () =>
      workspaces.setParallelWorkspaceRuntimeModel(
        ...(args as Parameters<typeof workspaces.setParallelWorkspaceRuntimeModel>),
      ),
    stop: () => workspaces.stopParallelWorkspace(...(args as Parameters<typeof workspaces.stopParallelWorkspace>)),
    discard: () =>
      workspaces.discardParallelWorkspace(...(args as Parameters<typeof workspaces.discardParallelWorkspace>)),
    remove: () =>
      workspaces.removeParallelWorkspaceRecord(...(args as Parameters<typeof workspaces.removeParallelWorkspaceRecord>)),
    mainDiff: () => workspaces.mainWorkingTreeDiff(...(args as Parameters<typeof workspaces.mainWorkingTreeDiff>)),
  }
  return calls[name]()
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    const route = routes[new URL(request.url).pathname]
    if (!route) return new Response("not found", { status: 404, headers: cors })
    const text = await request.text()
    return Promise.resolve()
      .then(() => route(text ? JSON.parse(text) : {}))
      .then(
        (value) => Response.json({ value: value ?? null }, { headers: cors }),
        (error: unknown) => {
          // Kept in the stand-in's output, which the spec saves with its results.
          console.error(`${new URL(request.url).pathname}:`, error)
          return Response.json(
            { error: error instanceof Error ? error.message : String(error) },
            { status: 500, headers: cors },
          )
        },
      )
  },
})
console.log(JSON.stringify({ port: server.port }))
