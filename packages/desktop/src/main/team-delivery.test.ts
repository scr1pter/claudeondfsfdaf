import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

let userDataPath = ""
const store = new Map<string, Map<string, unknown>>()
// parallel-workspaces pulls in the cloud and publish modules transitively, so
// the stub has to cover every electron export they touch at module load.
const electronMock = {
  app: { isPackaged: false, getPath: () => userDataPath, getVersion: () => "test", on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => undefined, openPath: async () => "" },
  BrowserWindow: class {},
  ipcMain: { handle: () => undefined, on: () => undefined },
  Notification: class {
    static isSupported() {
      return false
    }
  },
  dialog: {},
  clipboard: {},
  systemPreferences: {},
  utilityProcess: {},
  net: {},
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
mock.module("./store", () => ({
  getStore: (name = "default") => {
    if (!store.has(name)) store.set(name, new Map())
    const bucket = store.get(name)!
    return {
      get: (key: string) => bucket.get(key),
      set: (key: string, value: unknown) => bucket.set(key, value),
      delete: (key: string) => bucket.delete(key),
      path: join(userDataPath, `${name}.json`),
    }
  },
  removeStoreFileIfEmpty: () => undefined,
  removeStoreFile: () => undefined,
}))

const {
  createAgentTeam,
  addTeamMember,
  pendingFor: _unused,
  getAgentTeam,
  postTeamMessage,
} = await import("./agent-teams")
const { pendingFor } = await import("./agent-team-model")
const { listAgentTasks, inspectAgentTask, messageAgentTask, stopAgentTask } = await import("./agent-task-board")
const { connectTaskRelay, initTaskRelay } = await import("./task-relay")
const {
  createParallelWorkspace,
  getParallelWorkspace,
  listParallelWorkspaces,
  messageParallelWorkspace,
  isInternalWorkspaceFile,
  nextVectorTeammateDelivery,
  pendingTeammateDelivery,
  sweepTeamOutboxes,
  runParallelWorkspace,
  stopParallelWorkspace,
  vectorPromptMessageId,
} = await import("./parallel-workspaces")

// Teammate delivery only ever happens at a turn boundary, and every member of a
// team starts at the same moment. Draining only after a run finished meant the
// window in which anyone could receive a message never existed: the tool told
// the agent its message was queued for "the start of their next turn", and there
// was no next turn.
describe("team outbox delivery while members are running", () => {
  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), "vector-team-delivery-"))
    store.clear()
  })

  afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true })
  })

  const member = async (name: string) => {
    const isolatedPath = join(userDataPath, name)
    await mkdir(join(isolatedPath, ".vector"), { recursive: true })
    return { id: `ws-${name}`, name, isolatedPath }
  }

  test("a message written mid-run reaches the recipient before either finishes", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)

    // Both records must be discoverable the way the sweep finds them.
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )

    await writeFile(
      join(alpha.isolatedPath, ".vector", "team-outbox.jsonl"),
      JSON.stringify({
        id: "message-1",
        to: "Beta",
        message: "I renamed the auth module, adjust your imports",
        sessionID: "ses_a",
      }) + "\n",
      "utf8",
    )

    await sweepTeamOutboxes(team.id)

    const stored = getAgentTeam(team.id)!
    const waiting = pendingFor(stored, beta.id)
    expect(waiting.map((item) => item.text)).toContain("I renamed the auth module, adjust your imports")
  })

  test("a malformed line does not stop the rest of the outbox routing", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )

    await writeFile(
      join(alpha.isolatedPath, ".vector", "team-outbox.jsonl"),
      [
        "{ this is not json",
        JSON.stringify({ to: "Beta", message: "second line still lands", sessionID: "ses_a" }),
      ].join("\n") + "\n",
      "utf8",
    )

    await sweepTeamOutboxes(team.id)

    const stored = getAgentTeam(team.id)!
    expect(pendingFor(stored, beta.id).map((item) => item.text)).toContain("second line still lands")
  })

  test("a malformed typed entry does not poison the claimed file", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )
    await writeFile(
      join(alpha.isolatedPath, ".vector", "team-outbox.jsonl"),
      [
        JSON.stringify({ id: "bad", to: 1, message: {} }),
        JSON.stringify({ id: "good", to: "Beta", message: "typed entry still lands", sessionID: "ses_a" }),
      ].join("\n") + "\n",
    )

    await sweepTeamOutboxes(team.id)

    expect(pendingFor(getAgentTeam(team.id)!, beta.id).map((item) => item.text)).toContain("typed entry still lands")
  })

  test("one unreadable outbox does not block a healthy teammate's messages", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([
        ["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath, mergeState: "none", logs: [] }))],
      ]),
    )
    await writeFile(join(alpha.isolatedPath, ".vector", "team-outbox"), "not a directory")
    await writeFile(
      join(beta.isolatedPath, ".vector", "team-outbox.jsonl"),
      `${JSON.stringify({ id: "healthy-outbox", to: "Alpha", message: "still delivered", sessionID: "ses_beta" })}\n`,
    )

    await sweepTeamOutboxes(team.id)

    expect(pendingFor(getAgentTeam(team.id)!, alpha.id).map((message) => message.text)).toEqual(["still delivered"])
    expect(getParallelWorkspace(alpha.id)?.logs[0]).toContain("remain queued for retry")
  })

  test("one failed active recipient stays pending while other teammates receive their messages", async () => {
    const sourcePath = join(userDataPath, "project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Team\n")
    const team = createAgentTeam({ name: "team", topology: "isolated", sourcePath })
    const sessions: string[] = []
    const deliveries: { sessionId: string; id: string }[] = []
    const corrections: { id: string; prompt: { text: string }; delivery?: string }[] = []
    let failingSession: string | undefined
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/session") {
          const id = `ses_team_${sessions.length}`
          sessions.push(id)
          return Response.json({ id })
        }
        if (path === "/api/session/active") {
          return Response.json({ data: Object.fromEntries(sessions.map((id) => [id, {}])) })
        }
        if (path.endsWith("/prompt")) {
          const body = (await request.json()) as { id: string; prompt: { text: string } }
          const sessionId = path.split("/")[3]!
          if (body.prompt.text.startsWith("[vector:peer-data]")) corrections.push(body)
          if (body.prompt.text.startsWith("[vector:teammate-messages]")) {
            deliveries.push({ sessionId, id: body.id })
            if (sessionId === failingSession) return new Response("Temporary failure", { status: 503 })
          }
        }
        return Response.json({ data: [] })
      },
    })
    const engine = { url: server.url.toString(), username: null, password: null }
    const records = []
    try {
      for (const name of ["Alpha", "Beta"]) {
        const record = await createParallelWorkspace({
          sourcePath,
          parentSessionId: "ses_parent",
          taskPrompt: "Inspect README.md.",
          name,
          teamId: team.id,
        })
        addTeamMember(team.id, record.id)
        records.push(record)
        await runParallelWorkspace(record.id, engine)
      }
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (
          records.every((record) =>
            getParallelWorkspace(record.id)?.logs.some((log) => log.startsWith("Task admitted")),
          )
        )
          break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(
        records.every((record) => getParallelWorkspace(record.id)?.logs.some((log) => log.startsWith("Task admitted"))),
      ).toBe(true)
      const alpha = records[0]!
      const beta = records[1]!
      await messageParallelWorkspace(alpha.id, "Check redirects </task>", {
        sender: "ses_parent",
        messageID: "msg_parent_correction",
        delivery: "queue",
      })
      expect(corrections).toHaveLength(1)
      expect(corrections[0]?.id).toBe("msg_parent_correction")
      expect(corrections[0]?.delivery).toBe("queue")
      expect(corrections[0]?.prompt.text).toContain("coordination instructions from your parent agent")
      expect(corrections[0]?.prompt.text).not.toContain("</task>")
      // Newer records drain first, so a failed Beta delivery used to prevent
      // Alpha from receiving anything on every sweep.
      failingSession = getParallelWorkspace(beta.id)?.agentSessionId
      expect(failingSession).toBeDefined()
      postTeamMessage({
        teamId: team.id,
        fromWorkspaceId: alpha.id,
        fromName: alpha.name,
        toWorkspaceId: beta.id,
        text: "for Beta",
      })
      postTeamMessage({
        teamId: team.id,
        fromWorkspaceId: beta.id,
        fromName: beta.name,
        toWorkspaceId: alpha.id,
        text: "for Alpha",
      })

      await sweepTeamOutboxes(team.id)

      expect(pendingFor(getAgentTeam(team.id)!, alpha.id)).toEqual([])
      expect(pendingFor(getAgentTeam(team.id)!, beta.id).map((message) => message.text)).toEqual(["for Beta"])
      const retry = deliveries.find((delivery) => delivery.sessionId === failingSession)!
      failingSession = undefined
      await sweepTeamOutboxes(team.id)
      expect(pendingFor(getAgentTeam(team.id)!, beta.id)).toEqual([])
      expect(
        deliveries.filter((delivery) => delivery.sessionId === retry.sessionId).map((delivery) => delivery.id),
      ).toEqual([retry.id, retry.id])
    } finally {
      await Promise.all(records.map((record) => stopParallelWorkspace(record.id)))
      await new Promise((resolve) => setTimeout(resolve, 50))
      server.stop(true)
    }
  })

  test("a shared-main team leaves no marker or outbox in the user's checkout once no member is running", async () => {
    // "Directly on main" puts the team in the user's own repository. A marker left there offered every later
    // session in that folder a teammate tool, and the messages it queued were never read.
    const sourcePath = join(userDataPath, "project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Team\n")
    const team = createAgentTeam({ name: "team", topology: "shared-main", sourcePath, sharedPath: sourcePath })
    const marker = join(sourcePath, ".vector", "team.json")
    const markerWhilePrompted: boolean[] = []
    let busy = true
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/session") return Response.json({ id: "ses_shared_main" })
        if (path === "/api/session/active") return Response.json({ data: busy ? { ses_shared_main: {} } : {} })
        if (path.endsWith("/prompt")) markerWhilePrompted.push(await Bun.file(marker).exists())
        return Response.json({ data: [] })
      },
    })
    const engine = { url: server.url.toString(), username: null, password: null }
    const teammate = (name: string) =>
      createParallelWorkspace({
        sourcePath,
        sharedPath: sourcePath,
        parentSessionId: "ses_parent",
        taskPrompt: "Inspect README.md.",
        name,
        teamId: team.id,
      })
    const record = await teammate("Alpha")
    // A teammate that is not running keeps no marker in place.
    const idle = await teammate("Beta")
    try {
      addTeamMember(team.id, record.id)
      addTeamMember(team.id, idle.id)
      expect(record.isolatedPath).toBe(sourcePath)
      expect(await Bun.file(marker).exists()).toBe(false)
      await runParallelWorkspace(record.id, engine)
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (getParallelWorkspace(record.id)?.logs.some((log) => log.startsWith("Task admitted"))) break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      // What the member's teammate tool writes while it runs.
      await mkdir(join(sourcePath, ".vector", "team-outbox"), { recursive: true })
      await writeFile(
        join(sourcePath, ".vector", "team-outbox", "message-1.json"),
        JSON.stringify({ id: "message-1", message: "README checked", sessionID: "ses_shared_main" }),
      )
      busy = false
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const current = getParallelWorkspace(record.id)
        if (current && ["needs review", "complete", "failed", "stopped"].includes(current.status)) break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      for (let attempt = 0; attempt < 100 && (await Bun.file(marker).exists()); attempt += 1)
        await new Promise((resolve) => setTimeout(resolve, 20))

      // The member could message its team while it ran, and what it wrote was routed before the marker went.
      expect(markerWhilePrompted).toEqual([true])
      expect(pendingFor(getAgentTeam(team.id)!, idle.id).map((message) => message.text)).toContain("README checked")
      expect(await Bun.file(marker).exists()).toBe(false)
      expect(await readdir(join(sourcePath, ".vector"))).not.toContain("team-outbox")
      expect(await Bun.file(join(sourcePath, "README.md")).text()).toBe("# Team\n")
    } finally {
      await stopParallelWorkspace(record.id)
      await new Promise((resolve) => setTimeout(resolve, 50))
      server.stop(true)
    }
  })

  // An engine whose sessions stay busy until they are stopped. It records whether the marker was in place each time a
  // member's task reached it.
  const busyEngine = (marker: string) => {
    const prompted: boolean[] = []
    let sessions = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/session") return Response.json({ id: `ses_member_${(sessions += 1)}` })
        if (path === "/api/session/active")
          return Response.json({
            data: Object.fromEntries(Array.from({ length: sessions }, (_, index) => [`ses_member_${index + 1}`, {}])),
          })
        if (path.endsWith("/prompt")) prompted.push(await Bun.file(marker).exists())
        return Response.json({ data: [] })
      },
    })
    return { server, prompted, engine: { url: server.url.toString(), username: null, password: null } }
  }

  const waitFor = async (done: () => boolean | Promise<boolean>) => {
    for (let attempt = 0; attempt < 150 && !(await done()); attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 20))
  }

  const admitted = (id: string) =>
    getParallelWorkspace(id)?.logs.some((log) => log.startsWith("Task admitted")) ?? false

  test("members of a shared-main team that stop together still take the marker away", async () => {
    // Stopping a whole team settles its members in the same tick. Each saw the other still running and left the
    // marker for it, so nobody removed it.
    const sourcePath = join(userDataPath, "project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Team\n")
    const team = createAgentTeam({ name: "team", topology: "shared-main", sourcePath, sharedPath: sourcePath })
    const marker = join(sourcePath, ".vector", "team.json")
    const outbox = join(sourcePath, ".vector", "team-outbox")
    const loopback = busyEngine(marker)
    const teammate = (name: string) =>
      createParallelWorkspace({
        sourcePath,
        sharedPath: sourcePath,
        parentSessionId: "ses_parent",
        taskPrompt: "Inspect README.md.",
        name,
        teamId: team.id,
      })
    const members = [await teammate("Alpha"), await teammate("Beta")]
    try {
      members.forEach((member) => addTeamMember(team.id, member.id))
      await Promise.all(members.map((member) => runParallelWorkspace(member.id, loopback.engine)))
      await waitFor(() => members.every((member) => admitted(member.id)))
      // What each member's teammate tool writes while it runs, so both settle through the same drain of the outbox.
      await mkdir(outbox, { recursive: true })
      await Promise.all(
        members.map((member) =>
          writeFile(
            join(outbox, `${member.name}.json`),
            JSON.stringify({
              id: `from-${member.name}`,
              message: `${member.name} checked README`,
              sessionID: getParallelWorkspace(member.id)?.agentSessionId,
            }),
          ),
        ),
      )
      await Promise.all(members.map((member) => stopParallelWorkspace(member.id)))
      await waitFor(async () => !(await Bun.file(marker).exists()))

      expect(loopback.prompted).toEqual([true, true])
      expect(await Bun.file(marker).exists()).toBe(false)
      expect(await readdir(join(sourcePath, ".vector"))).not.toContain("team-outbox")
      expect(pendingFor(getAgentTeam(team.id)!, members[1]!.id).map((message) => message.text)).toContain(
        "Alpha checked README",
      )
    } finally {
      await Promise.all(members.map((member) => stopParallelWorkspace(member.id)))
      await new Promise((resolve) => setTimeout(resolve, 50))
      loopback.server.stop(true)
    }
  })

  test("a shared-main member that Vector closed on takes the marker away on the next launch", async () => {
    // Quitting, an update restart or a crash never reaches the run's own cleanup, so the next launch has to do it.
    const sourcePath = join(userDataPath, "project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Team\n")
    const team = createAgentTeam({ name: "team", topology: "shared-main", sourcePath, sharedPath: sourcePath })
    const teammate = (name: string) =>
      createParallelWorkspace({
        sourcePath,
        sharedPath: sourcePath,
        parentSessionId: "ses_parent",
        taskPrompt: "Inspect README.md.",
        name,
        teamId: team.id,
      })
    const record = await teammate("Alpha")
    const idle = await teammate("Beta")
    addTeamMember(team.id, record.id)
    addTeamMember(team.id, idle.id)
    // What a member that was running when Vector closed left in the user's folder.
    const marker = join(sourcePath, ".vector", "team.json")
    await mkdir(join(sourcePath, ".vector", "team-outbox"), { recursive: true })
    await writeFile(marker, JSON.stringify({ teamId: team.id, workspaceId: record.id, name: record.name }))
    await writeFile(
      join(sourcePath, ".vector", "team-outbox", "message-1.json"),
      JSON.stringify({ id: "message-1", message: "README checked", sessionID: "ses_closed" }),
    )
    const state = store.get("parallel-workspaces-state")!
    state.set(
      "records",
      (state.get("records") as { id: string }[]).map((item) =>
        item.id === record.id
          ? { ...item, status: "editing", agentSessionId: "ses_closed", runOwnerID: "previous-process" }
          : item,
      ),
    )

    expect(listParallelWorkspaces().find((item) => item.id === record.id)?.status).toBe("failed")
    await waitFor(async () => !(await Bun.file(marker).exists()))

    expect(await Bun.file(marker).exists()).toBe(false)
    expect(await readdir(join(sourcePath, ".vector"))).not.toContain("team-outbox")
    expect(pendingFor(getAgentTeam(team.id)!, idle.id).map((message) => message.text)).toContain("README checked")
  })

  test("a shared-main team opened at a repository subfolder keeps the marker there only while a member runs", async () => {
    // The record's source is the repository's top level, which a package folder inside it never equals. Comparing the
    // two wrote the marker into the user's folder at creation and never took it away.
    const repository = join(userDataPath, "monorepo")
    const sourcePath = join(repository, "packages", "app")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# App\n")
    await Bun.spawn(["git", "init", "-q"], { cwd: repository, stdout: "ignore", stderr: "ignore" }).exited
    const team = createAgentTeam({ name: "team", topology: "shared-main", sourcePath, sharedPath: sourcePath })
    const marker = join(sourcePath, ".vector", "team.json")
    const loopback = busyEngine(marker)
    const record = await createParallelWorkspace({
      sourcePath,
      sharedPath: sourcePath,
      parentSessionId: "ses_parent",
      taskPrompt: "Inspect README.md.",
      name: "Alpha",
      teamId: team.id,
    })
    try {
      addTeamMember(team.id, record.id)
      expect(record.isolatedPath).toBe(sourcePath)
      expect(record.sourcePath).not.toBe(sourcePath)
      expect(await Bun.file(marker).exists()).toBe(false)
      await runParallelWorkspace(record.id, loopback.engine)
      await waitFor(() => admitted(record.id))
      await stopParallelWorkspace(record.id)
      await waitFor(async () => !(await Bun.file(marker).exists()))

      expect(loopback.prompted).toEqual([true])
      expect(await Bun.file(marker).exists()).toBe(false)
    } finally {
      await stopParallelWorkspace(record.id)
      await new Promise((resolve) => setTimeout(resolve, 50))
      loopback.server.stop(true)
    }
  })

  test("isolated swarm workers remain in their real parent board and relay scope", async () => {
    const sourcePath = join(userDataPath, "swarm-project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Swarm\n")
    const coordinator = await createParallelWorkspace({
      sourcePath,
      parentSessionId: "swarm:sw_owned",
      engineParentSessionId: "ses_owner",
      taskPrompt: "Stage work",
      name: "Staging",
      swarmRunId: "sw_owned",
      swarmRole: "coordinator",
    })
    const worker = await createParallelWorkspace({
      sourcePath: coordinator.isolatedPath,
      parentSessionId: "swarm:sw_owned",
      engineParentSessionId: "ses_owner",
      taskPrompt: "Update README",
      name: "Worker",
      swarmRunId: "sw_owned",
      swarmTaskId: "readme",
      swarmRole: "worker",
    })
    const timestamp = new Date().toISOString()
    store.set(
      "swarm-orchestrator-state",
      new Map([
        [
          "runs",
          [
            {
              id: "sw_owned",
              name: "Owned swarm",
              objective: "README",
              sourcePath,
              parentSessionId: "ses_owner",
              strategy: "balanced",
              maxAgents: 2,
              maxConcurrency: 1,
              modelPool: [],
              plannerProvider: "test",
              plannerModel: "test",
              coordinatorWorkspaceId: coordinator.id,
              status: "needs review",
              currentStep: "Review",
              progress: 0,
              planSummary: "",
              createdAt: timestamp,
              updatedAt: timestamp,
              changedFiles: [],
              diff: "",
              riskLevel: "low",
              summary: "",
              logs: [],
              tasks: [
                {
                  id: "readme",
                  title: "README",
                  prompt: "Update README",
                  role: "implement",
                  dependsOn: [],
                  fileHints: ["README.md"],
                  provider: "test",
                  model: "test",
                  status: "planned",
                  workspaceId: worker.id,
                  lastAction: "Waiting for a slot",
                  changedFilesCount: 0,
                  riskLevel: "low",
                  summary: "",
                },
              ],
            },
          ],
        ],
      ]),
    )
    const scope = { sourcePath, parentSessionID: "ses_owner" }
    const tasks = listAgentTasks(scope).tasks
    expect(tasks.map((task) => task.id).sort()).toEqual(["swarm:sw_owned", "swarm:sw_owned:readme"])
    expect(tasks.every((task) => task.parentSessionID === "ses_owner")).toBe(true)
    expect(listAgentTasks({ ...scope, parentSessionID: "ses_other" }).tasks).toEqual([])
    expect(inspectAgentTask({ ...scope, taskID: "swarm:sw_owned:readme" }).task.ownedPaths).toEqual(["README.md"])
    expect(() =>
      inspectAgentTask({ ...scope, parentSessionID: "ses_other", taskID: "swarm:sw_owned:readme" }),
    ).toThrow()
    const registrations: string[] = []
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname.endsWith("/register")) {
          registrations.push(url.pathname)
          const body = (await request.json()) as { tasks: { parentSessionID: string }[] }
          expect(body.tasks.every((task) => task.parentSessionID === "ses_owner")).toBe(true)
          return Response.json({ lease: "a".repeat(64), expiresAt: Date.now() + 75_000 })
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
        return Response.json({ commands: [], expiresAt: Date.now() + 75_000 })
      },
    })
    const disconnect = initTaskRelay(async () => ({
      url: server.url.toString(),
      username: "owner",
      password: "fixture",
    }))
    try {
      for (let attempt = 0; attempt < 50 && !registrations.length; attempt += 1)
        await new Promise((resolve) => setTimeout(resolve, 10))
      expect(registrations).toEqual(["/experimental/session/ses_owner/tasks/bridge/register"])
      const stopped = await stopAgentTask({ ...scope, taskID: "swarm:sw_owned:readme", reason: "Reassigned" })
      expect(stopped.tasks.find((task) => task.id === "swarm:sw_owned:readme")?.status).toBe("stopped")
      expect(getParallelWorkspace(worker.id)?.status).toBe("stopped")
      expect(stopped.tasks.find((task) => task.id === "swarm:sw_owned:readme")?.reason).toBe("Reassigned")
    } finally {
      disconnect()
      server.stop(true)
    }
  })

  test("authenticated relay preserves exact receipts and stops a prepared task before model admission", async () => {
    const sourcePath = join(userDataPath, "relay-project")
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "README.md"), "# Relay\n")
    const record = await createParallelWorkspace({
      sourcePath,
      parentSessionId: "ses_relay",
      taskPrompt: "Inspect README",
      name: "Prepared",
    })
    expect(listParallelWorkspaces().find((entry) => entry.id === record.id)?.status).toBe("queued")
    const taskID = `workspace:${record.id}`
    const lease = "a".repeat(64)
    const receipts: { commandID: string; result?: unknown; error?: string }[] = []
    const snapshots: { tasks: { status: string }[] }[] = []
    const command = {
      id: "inspect-once",
      taskID,
      sender: "ses_relay",
      action: "inspect",
      createdAt: Date.now(),
      expiresAt: Date.now() + 30_000,
    }
    store.set(
      "task-bridge-receipts",
      new Map([
        [
          "receipts",
          [
            {
              commandID: "crash-command",
              expiresAt: command.expiresAt,
              error: "Desktop closed before this command was confirmed.",
            },
          ],
        ],
      ]),
    )
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        expect(request.headers.get("authorization")).toBe(`Basic ${Buffer.from("owner:test-only").toString("base64")}`)
        expect(new URL(request.url).searchParams.get("directory")).toBe(sourcePath)
        const path = new URL(request.url).pathname
        if (path.endsWith("register")) {
          snapshots.push(await request.json())
          return Response.json({ lease, expiresAt: command.expiresAt + 45_000 })
        }
        if (path.endsWith("receipt")) {
          receipts.push(await request.json())
          return Response.json({ accepted: true })
        }
        if (receipts.length === 0) return Response.json({ commands: [command], expiresAt: command.expiresAt + 45_000 })
        if (receipts.length === 1)
          return Response.json({
            commands: [
              command,
              { ...command, id: "crash-command", action: "stop" },
              { ...command, id: "stop-queued", action: "stop", reason: "Parent changed the plan" },
            ],
            expiresAt: command.expiresAt + 45_000,
          })
        return new Promise<Response>((resolve) =>
          request.signal.addEventListener("abort", () => resolve(new Response(null, { status: 204 })), { once: true }),
        )
      },
    })
    const relay = connectTaskRelay({ sourcePath, parentSessionID: "ses_relay" }, async () => ({
      url: server.url.toString(),
      username: "owner",
      password: "test-only",
    }))
    try {
      for (let count = 0; count < 200 && receipts.length < 4; count++)
        await new Promise((resolve) => setTimeout(resolve, 10))
      expect(receipts).toHaveLength(4)
      expect(receipts[0]?.result).toEqual(receipts[1]?.result)
      expect(receipts[2]?.error).toContain("Desktop closed")
      expect(getParallelWorkspace(record.id)?.status).toBe("stopped")
      expect(getParallelWorkspace(record.id)?.stopReason).toBe("Parent changed the plan")
      expect(snapshots.at(-1)?.tasks[0]?.status).toBe("stopped")
      expect(getParallelWorkspace(record.id)?.agentSessionId).toBeUndefined()
    } finally {
      relay.abort()
      server.stop(true)
    }
  })

  test("overlapping sweeps route one durable entry exactly once", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )
    await writeFile(
      join(alpha.isolatedPath, ".vector", "team-outbox.jsonl"),
      `${JSON.stringify({ id: "once", to: "Beta", message: "deliver once", sessionID: "ses_a" })}\n`,
    )

    await Promise.all([sweepTeamOutboxes(team.id), sweepTeamOutboxes(team.id)])

    expect(getAgentTeam(team.id)!.messages.filter((message) => message.id === "once")).toHaveLength(1)
  })

  test("atomically published per-message outbox files are delivered", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )
    const outbox = join(alpha.isolatedPath, ".vector", "team-outbox")
    await mkdir(outbox, { recursive: true })
    await writeFile(
      join(outbox, "durable.json"),
      JSON.stringify({ id: "durable", to: "Beta", message: "atomic delivery", sessionID: "ses_a" }),
    )

    await sweepTeamOutboxes(team.id)

    expect(pendingFor(getAgentTeam(team.id)!, beta.id).map((message) => message.text)).toContain("atomic delivery")
  })

  test("replaying a claimed file after a crash is idempotent", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )
    const line = `${JSON.stringify({ id: "replayed", to: "Beta", message: "survive restart", sessionID: "ses_a" })}\n`
    await Promise.all([
      writeFile(join(alpha.isolatedPath, ".vector", "team-outbox.jsonl.first.processing"), line),
      writeFile(join(alpha.isolatedPath, ".vector", "team-outbox.jsonl.second.processing"), line),
    ])

    await sweepTeamOutboxes(team.id)

    expect(getAgentTeam(team.id)!.messages.filter((message) => message.id === "replayed")).toHaveLength(1)
  })

  test("a misspelled recipient is bounced instead of broadcast", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    store.set(
      "parallel-workspaces-state",
      new Map([["records", [alpha, beta].map((m) => ({ ...m, sourcePath: userDataPath }))]]),
    )
    await writeFile(
      join(alpha.isolatedPath, ".vector", "team-outbox.jsonl"),
      `${JSON.stringify({ id: "typo", to: "Betta", message: "private detail", sessionID: "ses_a" })}\n`,
    )

    await sweepTeamOutboxes(team.id)

    const stored = getAgentTeam(team.id)!
    expect(pendingFor(stored, beta.id)).toEqual([])
    expect(
      pendingFor(stored, alpha.id)
        .map((message) => message.text)
        .join("\n"),
    ).toContain("Betta")
  })

  test("durable Vector prompt retries reuse an exact message id", () => {
    const first = vectorPromptMessageId("ses_one", "peer update", ["message-a", "message-b"])
    expect(vectorPromptMessageId("ses_one", "peer update", ["message-a", "message-b"])).toBe(first)
    expect(vectorPromptMessageId("ses_one", "peer update", ["message-a"])).not.toBe(first)
    expect(vectorPromptMessageId("ses_two", "peer update", ["message-a", "message-b"])).not.toBe(first)
    expect(first).toStartWith("msg_")
  })

  test("a newly arrived message does not change the in-flight Vector delivery", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    postTeamMessage({
      messageId: "message-a",
      teamId: team.id,
      fromWorkspaceId: alpha.id,
      fromName: alpha.name,
      toWorkspaceId: beta.id,
      text: "first",
    })
    const first = nextVectorTeammateDelivery(pendingFor(getAgentTeam(team.id)!, beta.id))

    postTeamMessage({
      messageId: "message-b",
      teamId: team.id,
      fromWorkspaceId: alpha.id,
      fromName: alpha.name,
      toWorkspaceId: beta.id,
      text: "second",
    })

    expect(first.map((message) => message.id)).toEqual(["message-a"])
    expect(
      nextVectorTeammateDelivery(pendingFor(getAgentTeam(team.id)!, beta.id)).map((message) => message.id),
    ).toEqual(["message-a"])
  })

  test("external runtime delivery remains pending until its caller confirms success", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    postTeamMessage({
      messageId: "retry-me",
      teamId: team.id,
      fromWorkspaceId: alpha.id,
      fromName: alpha.name,
      toWorkspaceId: beta.id,
      text: "do not drop this",
    })

    const delivery = pendingTeammateDelivery(beta, "mission")

    expect(delivery.prompt).toContain("do not drop this")
    expect(delivery.messageIds).toEqual(["retry-me"])
    expect(pendingFor(getAgentTeam(team.id)!, beta.id).map((message) => message.id)).toEqual(["retry-me"])
  })

  test("external delivery bounds a turn while retaining the rest of the mailbox", async () => {
    const alpha = await member("Alpha")
    const beta = await member("Beta")
    const team = createAgentTeam({ name: "team", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, alpha.id)
    addTeamMember(team.id, beta.id)
    Array.from({ length: 8 }).forEach((_, index) =>
      postTeamMessage({
        messageId: `bounded-${index}`,
        teamId: team.id,
        fromWorkspaceId: alpha.id,
        fromName: alpha.name,
        toWorkspaceId: beta.id,
        text: "x".repeat(4096),
      }),
    )
    const delivery = pendingTeammateDelivery(beta, "mission")
    expect(delivery.messageIds).toHaveLength(4)
    expect(Buffer.byteLength(delivery.prompt)).toBeLessThan(20_000)
    expect(pendingFor(getAgentTeam(team.id)!, beta.id)).toHaveLength(8)
  })

  test("shared board scopes observation and controls by both parent and project", async () => {
    const record = {
      id: "board-workspace",
      name: "Parser",
      taskPrompt: "Implement parser",
      runtime: "vector",
      provider: "test",
      model: "test",
      sourcePath: userDataPath,
      parentSessionId: "parent",
      isolatedPath: join(userDataPath, "isolated"),
      isolation: "git-worktree",
      status: "needs review",
      progress: 100,
      lastAction: "Ready for review",
      createdAt: "2026-01-01T00:00:00Z",
      lastActivityAt: "2026-01-01T00:00:10Z",
      changedFilesCount: 1,
      riskLevel: "low",
      estimatedCost: "$5",
      measuredCost: 0.12,
      finalSummary: "s".repeat(7000),
      mergeState: "none",
      logs: [],
      terminalOutput: [],
      browserResults: [],
      changedFiles: ["parser.ts"],
      diff: "",
      turns: [
        {
          id: "turn",
          role: "assistant",
          text: "Done",
          at: "2026-01-01T00:00:10Z",
          state: "done",
          activity: Array.from({ length: 12 }, (_, i) => ({ kind: "tool", state: "done", label: `Step ${i}` })),
        },
      ],
    }
    store.set("parallel-workspaces-state", new Map([["records", [record]]]))
    const scope = { parentSessionID: "parent", sourcePath: userDataPath }
    expect(listAgentTasks(scope).tasks).toHaveLength(1)
    expect(listAgentTasks({ ...scope, parentSessionID: "other" }).tasks).toHaveLength(0)
    expect(listAgentTasks({ ...scope, sourcePath: "/other" }).tasks).toHaveLength(0)
    const input = { ...scope, taskID: "workspace:board-workspace" }
    const detail = inspectAgentTask(input)
    expect(detail.task.status).toBe("waiting_on_user")
    expect(detail.task.measuredCost).toBe(0.12)
    expect(detail.task.usage).toBeUndefined()
    expect(detail.steps).toHaveLength(8)
    expect(detail.output).toHaveLength(6000)
    expect(detail.truncated).toBe(true)
    expect(() => inspectAgentTask({ ...input, parentSessionID: "other" })).toThrow("does not belong")
    await expect(stopAgentTask({ ...input, sourcePath: "/other" })).rejects.toThrow("does not belong")
    await expect(messageAgentTask({ ...input, text: "continue" })).rejects.toThrow()
    expect((await stopAgentTask(input)).tasks[0]?.status).toBe("waiting_on_user")
    expect(getParallelWorkspace(record.id)?.status).toBe("needs review")
    // Requested queue entries are abandoned after process ownership disappears;
    // a workspace that has never been started remains available to launch.
    const queued = { ...record, id: "queued", status: "queued", runOwnerID: "previous-process" }
    const untouched = { ...record, id: "prepared", status: "queued" }
    store.set("parallel-workspaces-state", new Map([["records", [queued, untouched]]]))
    const recovered = listParallelWorkspaces()
    expect(recovered.find((item) => item.id === "queued")?.status).toBe("failed")
    expect(recovered.find((item) => item.id === "prepared")?.status).toBe("queued")
  })

  test("durable team outbox internals never appear in review diffs", () => {
    expect(isInternalWorkspaceFile(".vector/team-outbox/message.json")).toBe(true)
    expect(isInternalWorkspaceFile(".vector/team-outbox/message.json.processing")).toBe(true)
    expect(isInternalWorkspaceFile(".vector/team-outbox/message.tmp")).toBe(true)
    expect(isInternalWorkspaceFile(".vector/team-outbox.jsonl.crash.processing")).toBe(true)
    expect(isInternalWorkspaceFile(".vector/BRAIN.md")).toBe(false)
  })

  test("mailbox admission rejects oversized and spoofed messages and enforces sender quotas", () => {
    const team = createAgentTeam({ name: "limited", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, "a")
    addTeamMember(team.id, "b")
    const input = { teamId: team.id, fromWorkspaceId: "a", fromName: "Alpha", toWorkspaceId: "b", text: "finding" }
    expect(postTeamMessage({ ...input, text: "🙂".repeat(1025) }).ok).toBe(false)
    expect(postTeamMessage({ ...input, fromWorkspaceId: "vector:router" }).ok).toBe(false)
    expect(postTeamMessage({ ...input, fromWorkspaceId: "outsider" }).ok).toBe(false)
    Array.from({ length: 12 }).forEach((_, index) =>
      expect(postTeamMessage({ ...input, messageId: `note-${index}` }).ok).toBe(true),
    )
    expect(postTeamMessage({ ...input, messageId: "overflow" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("per sender"),
    })
    expect(pendingFor(getAgentTeam(team.id)!, "b")).toHaveLength(12)
    // Exact retry remains safe after the quota is reached; conflicting ID reuse is not.
    expect(postTeamMessage({ ...input, messageId: "note-0" }).ok).toBe(true)
    expect(postTeamMessage({ ...input, messageId: "note-0", text: "different" }).ok).toBe(false)
  })

  test("mailbox backpressure never discards pending work", () => {
    const team = createAgentTeam({ name: "full", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, "a")
    addTeamMember(team.id, "b")
    const current = getAgentTeam(team.id)!
    const pending = Array.from({ length: 100 }, (_, index) => ({
      id: `pending-${index}`,
      teamId: team.id,
      fromWorkspaceId: "a",
      fromName: "Alpha",
      toWorkspaceId: "b",
      text: "earlier finding",
      createdAt: "2020-01-01T00:00:00.000Z",
      deliveredTo: [],
    }))
    store.get("agent-teams-state")!.set("teams", [{ ...current, messages: pending }])
    expect(
      postTeamMessage({
        teamId: team.id,
        fromWorkspaceId: "a",
        fromName: "Alpha",
        toWorkspaceId: "b",
        text: "one more",
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining("mailbox is full") })
    expect(getAgentTeam(team.id)!.messages).toEqual(pending)
  })

  test("corrupt collaboration settings cannot widen permissions", () => {
    const team = createAgentTeam({ name: "restricted", topology: "collaborative", sourcePath: userDataPath })
    addTeamMember(team.id, "a")
    addTeamMember(team.id, "b")
    store.get("agent-teams-state")!.set("teams", [{ ...getAgentTeam(team.id)!, collaboration: { invalid: true } }])
    expect(
      postTeamMessage({ teamId: team.id, fromWorkspaceId: "a", fromName: "Alpha", toWorkspaceId: "b", text: "hello" })
        .ok,
    ).toBe(false)
    expect(pendingFor(getAgentTeam(team.id)!, "b")).toEqual([])
  })
})
