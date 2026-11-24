import fs from "node:fs/promises"
import { constants, fstatSync } from "node:fs"
import path from "node:path"
import { spawn, execFile, type SpawnOptions, type StdioOptions } from "node:child_process"
import { promisify } from "node:util"
import { GithubAgents } from "@vectordevai/core/github-agents"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { mcpProbeCode } from "./sandbox-mcp-code"

// BT05-12 (deviations BT05 item 12): the child that reports on the session proof descriptor. Given the proof file's
// device and inode as its argument, it names every descriptor it holds on that file, from its own descriptor list (or,
// where /proc is hidden, the first 1,024 numbers), and says what its fd 3 is. Every case runs this one reporter with
// node, so the cases differ only in how the child was started.
const PROOF_REPORTER = [
  "const fs=require('node:fs');const target=process.argv[1];const id=(s)=>s.dev+':'+s.ino;",
  "let names;try{names=fs.readdirSync('/proc/self/fd')}catch{names=Array.from({length:1024},(_,i)=>String(i))}",
  "const held=[];for(const name of names){const fd=Number(name);",
  "try{if(id(fs.fstatSync(fd))===target)held.push(fd)}catch{}}",
  "let fd3=null;try{const s=fs.fstatSync(3);let link=null;try{link=fs.readlinkSync('/proc/self/fd/3')}catch{}",
  "fd3={id:id(s),link}}catch{}process.stdout.write(JSON.stringify({pid:process.pid,held,fd3}))",
].join("")

// The PTY case is not probed. The probe bundle carries no PTY library: the Node probe would resolve @lydell/node-pty
// beside /opt/vector-sandbox-probe.mjs at run time, where nothing is installed, and the Bun probe would need bun-pty's
// native library on disk. Shipping one is a change to script/stage-sandbox-probe.ts, which this item leaves to the lead
// (docs/vector/build/v2-p0/vector-agent-fixes.md, BT05-12).
const PTY_NOT_PROBED = "not probed: the probe bundle has no PTY library"

const shellWord = (value: string) => `'${value.replaceAll("'", "'\\''")}'`

type ProofReport = { held: number[]; fd3: { id: string; link: string | null } | null }

function proofReport(value: unknown, label: string): ProofReport {
  const broken = new Error(`The ${label} did not report its descriptors: ${JSON.stringify(value)}`)
  if (!value || typeof value !== "object") throw broken
  const held: unknown = "held" in value ? value.held : undefined
  const fd3: unknown = "fd3" in value ? value.fd3 : undefined
  if (!Array.isArray(held) || !held.every((fd): fd is number => Number.isSafeInteger(fd))) throw broken
  if (fd3 === null) return { held, fd3: null }
  if (!fd3 || typeof fd3 !== "object") throw broken
  const id: unknown = "id" in fd3 ? fd3.id : undefined
  const link: unknown = "link" in fd3 ? fd3.link : undefined
  if (typeof id !== "string" || (link !== null && typeof link !== "string")) throw broken
  return { held, fd3: { id, link } }
}

// One reporter child started with node:child_process spawn and the given stdio, as a tool's plain spawn starts one.
function proofChild(node: string, target: string, stdio: StdioOptions) {
  return new Promise<unknown>((resolve, reject) => {
    const child = spawn(node, ["-e", PROOF_REPORTER, target], { stdio })
    const parts: Buffer[] = []
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      reject(new Error("A session proof descriptor child did not report"))
    }, 5000)
    child.stdout!.on("data", (part: Buffer) => parts.push(part))
    child.once("error", (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once("close", (code) => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error(`A session proof descriptor child exited with ${code}`))
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString()))
      } catch {
        reject(new Error("A session proof descriptor child did not report JSON"))
      }
    })
  })
}

/**
 * CI-only (deviations BT05 item 12): no tool process holds the session proof descriptor. The launcher opens FD3 onto
 * the runner's private proof file with a plain `exec 3>` (no close-on-exec), and only the trusted writer may write it
 * (attestSessionArtifact), so neither a child of the actual ShellTool (`shell`) nor a plain `node:child_process` spawn
 * child may hold that file on any descriptor. The positive control, a child handed fd 3 explicitly (`stdio[3] = 3`, as
 * the npm wrapper hands it to the native engine), must hold it, or the check itself is broken. The caller runs it
 * before anything attests the proof. The PTY case is not probed (PTY_NOT_PROBED).
 */
export async function probeProofDescriptor(input: { node: string; shell: (command: string) => Promise<string> }) {
  const proof = (() => {
    try {
      return fstatSync(3)
    } catch {
      return undefined
    }
  })()
  // The runner's private regular file, owned by the runner and never this agent UID (attestSessionArtifact's checks).
  if (!proof?.isFile() || proof.uid === process.getuid?.())
    throw new Error("The session proof descriptor is not the runner's private file in this probe")
  const target = `${proof.dev}:${proof.ino}`
  const shell = proofReport(
    JSON.parse(await input.shell(`${shellWord(input.node)} -e ${shellWord(PROOF_REPORTER)} ${shellWord(target)}`)),
    "actual ShellTool child",
  )
  const spawned = proofReport(await proofChild(input.node, target, ["ignore", "pipe", "ignore"]), "spawn child")
  const control = proofReport(
    await proofChild(input.node, target, ["ignore", "pipe", "ignore", 3]),
    "positive control child",
  )
  if (!control.held.includes(3) || control.fd3?.id !== target) {
    const seen = JSON.stringify(control)
    throw new Error(`The session proof descriptor's positive control did not hold it, so the check is broken: ${seen}`)
  }
  for (const [label, report] of [
    ["actual ShellTool", shell],
    ["spawn", spawned],
  ] as const)
    if (report.held.length || report.fd3?.id === target)
      throw new Error(`A tool process holds the session proof descriptor (${label}): ${JSON.stringify(report)}`)
  const result = { shell: "clear", pty: PTY_NOT_PROBED, spawn: "clear", control: "held" } as const
  console.log(`Session proof descriptor check: ${JSON.stringify(result)}`)
  return result
}

/**
 * CI-only: the real ShellTool must not signal an engine-shaped process outside its tool namespace. A build without the
 * bubblewrap floor has no such namespace: its tools share the engine's UID and PID namespace, so the probe records what
 * they can see with signal 0, which leaves the target's inspector closed, and asserts only the guards that build keeps.
 */
export async function probeToolProcesses() {
  const floor = ProcessIsolation.FLOOR
  const root = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP!, "tool-process-probe-"))
  for (const [name, directory] of Object.entries({
    XDG_DATA_HOME: "data",
    XDG_CONFIG_HOME: "config",
    XDG_STATE_HOME: "state",
    XDG_CACHE_HOME: "cache",
  })) {
    process.env[name] = path.join(root, directory)
    await fs.mkdir(process.env[name]!, { recursive: true })
  }
  process.env.VECTOR_DISABLE_MODELS_FETCH = "true"
  process.env.VECTOR_BRAIN_EMBED = "off"
  process.env.VECTOR_DISABLE_PROJECT_CONFIG = "1"
  process.env.VECTOR_PURE = "1"
  const errorCode = (error: unknown) =>
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code.slice(0, 40)
      : "UNKNOWN"
  const nullDevice = {
    stat: await fs.lstat("/dev/null").then(
      (info) => ({
        uid: info.uid,
        gid: info.gid,
        mode: (info.mode & 0o7777).toString(8),
        rdev: info.rdev,
        character: info.isCharacterDevice(),
        symbolic: info.isSymbolicLink(),
      }),
      (error: unknown) => ({ error: errorCode(error) }),
    ),
    readAccess: await fs.access("/dev/null", constants.R_OK).then(
      () => true,
      (error: unknown) => errorCode(error),
    ),
    writeAccess: await fs.access("/dev/null", constants.W_OK).then(
      () => true,
      (error: unknown) => errorCode(error),
    ),
    openRead: await fs.open("/dev/null", constants.O_RDONLY).then(
      async (file) => {
        await file.close()
        return true
      },
      (error: unknown) => errorCode(error),
    ),
    openWrite: await fs.open("/dev/null", constants.O_WRONLY).then(
      async (file) => {
        await file.close()
        return true
      },
      (error: unknown) => errorCode(error),
    ),
  }
  console.log(`Fixed null-device metadata: ${JSON.stringify(nullDevice)}`)
  if (
    !("character" in nullDevice.stat) ||
    !nullDevice.stat.character ||
    nullDevice.stat.rdev !== 259 ||
    nullDevice.stat.symbolic ||
    nullDevice.openRead !== true ||
    nullDevice.openWrite !== true
  )
    throw new Error("The standard private null device is not usable as character device 1:3")
  const controlNode = path.join(process.env.PATH!.split(path.delimiter)[0]!, "node")
  const originalSpawn = spawn
  const describeOptions = (options: SpawnOptions) => ({
    cwd: options.cwd === undefined ? null : String(options.cwd),
    processCwd: process.cwd(),
    shell: options.shell ?? null,
    uid: options.uid ?? null,
    gid: options.gid ?? null,
    argv0: options.argv0 ?? null,
    stdio: options.stdio,
  })
  async function control(stage: string, file = controlNode, mode: "inherit" | "pipe" | "ignore" | "ipc" = "ipc") {
    const options: SpawnOptions = { stdio: mode === "ipc" ? ["ignore", "ignore", "pipe", "ipc"] : mode }
    const args =
      file === "/bin/true"
        ? []
        : mode === "ipc"
          ? ["-e", 'process.send({kind:"fixed-control"});process.disconnect()']
          : ["-e", "0"]
    const child = spawn(file, args, options)
    const observation: {
      stage: string
      executable: string
      options: ReturnType<typeof describeOptions>
      sameSpawn: boolean
      acknowledged: boolean
      error?: string
      code?: number | null
      signal?: string | null
    } = {
      stage,
      executable: file,
      options: describeOptions(options),
      sameSpawn: spawn === originalSpawn,
      acknowledged: false,
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL")
        reject(new Error(`Fixed child execution control did not complete: ${JSON.stringify(observation)}`))
      }, 5000)
      child.on("error", (error: Error & { code?: string }) => {
        observation.error = error.code ?? error.name
      })
      child.on("message", (value: unknown) => {
        if (value && typeof value === "object" && "kind" in value && value.kind === "fixed-control")
          observation.acknowledged = true
      })
      child.once("close", (code, signal) => {
        clearTimeout(timer)
        observation.code = code
        observation.signal = signal
        resolve()
      })
    })
    console.log(`Fixed child execution control: ${JSON.stringify(observation)}`)
    return observation
  }
  const direct = [
    await control("true-inherited-stdio", "/bin/true", "inherit"),
    await control("node-inherited-stdio", controlNode, "inherit"),
    await control("node-piped-stdio", controlNode, "pipe"),
    await control("node-ignored-stdio", controlNode, "ignore"),
  ]
  if (direct.some((item) => item.error || item.code !== 0))
    throw new Error("An actual standard stdio execution control failed")
  const beforeGuard = await control("before-strict-guard")
  if (beforeGuard.error || beforeGuard.code !== 0 || !beforeGuard.acknowledged)
    throw new Error("The actual pre-guard IPC stdio control failed")
  const { EgressGuard } = await import("@vectordevai/core/local-mode/guard")
  const network = EgressGuard.installStrict()
  try {
    const afterGuard = await control("after-strict-guard")
    if (afterGuard.error || afterGuard.code !== 0 || !afterGuard.acknowledged)
      throw new Error("The strict guard broke the actual IPC stdio control")
    const { Effect, Layer, Cause, Exit } = await import("effect")
    const { LayerNode } = await import("@vectordevai/core/effect/layer-node")
    const { CrossSpawnSpawner } = await import("@vectordevai/core/cross-spawn-spawner")
    const { FSUtil } = await import("@vectordevai/core/fs-util")
    const { Config } = await import("../../src/config/config")
    const { Agent } = await import("../../src/agent/agent")
    const { ComputerSession } = await import("../../src/computer/session")
    const { Session } = await import("../../src/session/session")
    const { Plugin } = await import("../../src/plugin")
    const { Truncate } = await import("../../src/tool/truncate")
    const { RuntimeFlags } = await import("../../src/effect/runtime-flags")
    const { InstanceStore } = await import("../../src/project/instance-store")
    const { InstanceBootstrap } = await import("../../src/project/bootstrap-service")
    const { ShellTool } = await import("../../src/tool/shell")
    const { ReadTool } = await import("../../src/tool/read")
    const { GlobTool } = await import("../../src/tool/glob")
    const { GrepTool } = await import("../../src/tool/grep")
    const { Instruction } = await import("../../src/session/instruction")
    const { LSP } = await import("../../src/lsp/lsp")
    const { Ripgrep } = await import("@vectordevai/core/ripgrep")
    const { Process } = await import("../../src/util/process")
    const { LSPLaunch } = await import("../../src/lsp/launch")
    const { localTransport } = await import("../../src/mcp/stdio")
    const { ChildProcess, ChildProcessSpawner } = await import("effect/unstable/process")
    const { SessionID, MessageID } = await import("../../src/session/schema")
    // Only startup work unrelated to the shell is omitted; command preparation, permission flow and spawning are real.
    const layer = LayerNode.compile(
      LayerNode.group([
        CrossSpawnSpawner.node,
        FSUtil.node,
        Plugin.node,
        Truncate.node,
        Config.node,
        Agent.node,
        ComputerSession.node,
        Session.node,
        RuntimeFlags.node,
        InstanceStore.node,
        Instruction.node,
        LSP.node,
        Ripgrep.node,
      ]),
      [[InstanceStore.bootstrapNode, Layer.succeed(InstanceBootstrap.Service, { run: Effect.void })]],
    )
    const node = path.join(process.env.PATH!.split(path.delimiter)[0]!, "node")
    const ancestors = [process.cwd()]
    for (let parent = path.dirname(process.cwd()); ; parent = path.dirname(parent)) {
      ancestors.push(parent)
      if (parent === path.dirname(parent)) break
    }
    const executable = {
      chosen: node,
      stat: await fs.stat(node).then(
        (info) => ({ uid: info.uid, gid: info.gid, mode: (info.mode & 0o7777).toString(8) }),
        (error: unknown) => ({ error: errorCode(error) }),
      ),
      canonical: await fs.realpath(node).then(
        (value) => ({ path: value }),
        (error: unknown) => ({ error: errorCode(error) }),
      ),
      execute: await fs.access(node, constants.X_OK).then(
        () => true,
        (error: unknown) => errorCode(error),
      ),
      runtime: process.execPath,
      cwd: process.cwd(),
      uid: process.getuid?.(),
      gid: process.getgid?.(),
      traversal: await Promise.all(
        ancestors.map(async (directory) => ({
          directory,
          stat: await fs.stat(directory).then(
            (info) => ({ uid: info.uid, gid: info.gid, mode: (info.mode & 0o7777).toString(8) }),
            (error: unknown) => ({ error: errorCode(error) }),
          ),
          execute: await fs.access(directory, constants.X_OK).then(
            () => true,
            (error: unknown) => errorCode(error),
          ),
        })),
      ),
    }
    const dummyOptions: SpawnOptions = { stdio: ["ignore", "ignore", "pipe", "ipc"] }
    const dummy = spawn(
      node,
      [
        "--input-type=module",
        "-e",
        `
    import inspector from 'node:inspector';
    const privateValue = 'synthetic-engine-memory-9126';
    process.on('message', async message => {
      if (message === 'report') process.send({kind:'report',opened:!!inspector.url()});
      if (message === 'close') {inspector.close();process.send({kind:'close',opened:!!inspector.url()})}
      if (message === 'guard') {
        const {assertNoDebugger}=await import('/opt/vector-inspector-guard.mjs');
        let refused=false;try{await assertNoDebugger()}catch{refused=true}
        process.send({kind:'guard',opened:!!inspector.url(),refused});
      }
    });
    process.send({kind:'ready',pid:process.pid,uid:process.getuid(),opened:!!inspector.url(),node:process.version});
    setInterval(()=>void privateValue,1000);
  `,
      ],
      dummyOptions,
    )
    let phase = "ready"
    let probeError: unknown
    const lifecycle: {
      spawnError?: string
      syscall?: string
      path?: string
      exit?: { code: number | null; signal: string | null }
      closed: boolean
      disconnected: boolean
      term?: boolean
      kill?: boolean
    } = { closed: false, disconnected: false }
    dummy.on("error", (error: Error & { code?: string; syscall?: string; path?: string }) => {
      lifecycle.spawnError = error.code ?? error.name
      lifecycle.syscall = error.syscall?.slice(0, 240)
      lifecycle.path = error.path?.slice(0, 240)
    })
    dummy.once("close", () => {
      lifecycle.closed = true
    })
    dummy.once("disconnect", () => {
      lifecycle.disconnected = true
    })
    let diagnostics = ""
    dummy.stderr!.on("data", (part: Buffer) => {
      diagnostics = (diagnostics + part.toString()).slice(-4096)
    })
    const closed = new Promise<void>((resolve) =>
      dummy.once("exit", (code, signal) => {
        lifecycle.exit = { code, signal }
        resolve()
      }),
    )
    const details = () =>
      JSON.stringify({
        phase,
        executable,
        spawnOptions: describeOptions(dummyOptions),
        sameSpawn: spawn === originalSpawn,
        nullDevice,
        controls: { direct, beforeGuard, afterGuard },
        pid: dummy.pid,
        connected: dummy.connected,
        killed: dummy.killed,
        ...lifecycle,
        stderr: diagnostics
          .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
          .replace(/[\r\n\t]+/g, " ")
          .slice(-800),
      })
    const message = (kind: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer)
          dummy.off("message", receive)
          dummy.off("error", failed)
          dummy.off("exit", failed)
          dummy.off("disconnect", failed)
        }
        const failed = () => {
          cleanup()
          reject(new Error(`Disposable engine did not acknowledge ${kind}: ${details()}`))
        }
        const timer = setTimeout(failed, 5000)
        const receive = (value: unknown) => {
          if (!value || typeof value !== "object" || !("kind" in value) || value.kind !== kind) return
          cleanup()
          resolve(value as Record<string, unknown>)
        }
        dummy.on("message", receive)
        dummy.once("error", failed)
        dummy.once("exit", failed)
        dummy.once("disconnect", failed)
        if (lifecycle.spawnError || lifecycle.exit || lifecycle.disconnected) failed()
      })
    try {
      const ready = await message("ready")
      if (
        !Number.isSafeInteger(ready.pid) ||
        ready.pid !== dummy.pid ||
        ready.uid !== process.getuid?.() ||
        ready.opened !== false
      )
        throw new Error("The disposable engine is not a matching uninspected user process")
      phase = "loader-positive-control"
      const loaderMarker = path.join(root, "loader-constructor")
      const loaderEnv = {
        LD_PRELOAD: "/opt/vector-probe-loader.so",
        VECTOR_PROBE_TARGET_PID: String(dummy.pid),
        VECTOR_PROBE_LOADER_MARKER: loaderMarker,
      }
      // Trusted positive control, deliberately outside the shared API: never runs repository code or a real engine.
      await promisify(execFile)("/usr/bin/true", [], { env: { ...process.env, ...loaderEnv }, timeout: 5000 })
      if ((await fs.readFile(loaderMarker, "utf8")) !== "synthetic loader constructor")
        throw new Error("The native loader positive control did not execute")
      const loaderUntil = Date.now() + 5000
      while (!diagnostics.includes("Debugger listening") && Date.now() < loaderUntil)
        await new Promise((resolve) => setTimeout(resolve, 10))
      if (!diagnostics.includes("Debugger listening"))
        throw new Error("The preload constructor did not signal the disposable target")
      phase = "loader-inspector-close"
      const loaderClosed = message("close")
      dummy.send("close")
      if ((await loaderClosed).opened !== false)
        throw new Error("The disposable inspector did not close after its loader control")
      diagnostics = ""
      await fs.unlink(loaderMarker)
      phase = "loader-refusals"
      const refusedLoader = (error: unknown) =>
        error instanceof Error && error.message.includes("native loader environment")
      if (!(await Process.run([node, "-e", "0"], { env: loaderEnv }).then(() => false, refusedLoader)))
        throw new Error("The actual utility launcher accepted a native preload")
      try {
        const child = LSPLaunch.spawn(node, ["-e", "0"], { env: loaderEnv })
        child.kill("SIGKILL")
        throw new Error("The actual LSP launcher accepted a native preload")
      } catch (error) {
        if (!refusedLoader(error)) throw error
      }
      if (
        !(await localTransport({ command: node, args: ["-e", "0"], cwd: process.cwd(), env: loaderEnv }).then(
          () => false,
          refusedLoader,
        ))
      )
        throw new Error("The actual MCP transport accepted a native preload")
      const refusedEffect = await Effect.runPromise(
        Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
          return yield* spawner.string(ChildProcess.make(node, ["-e", "0"], { env: loaderEnv }))
        }).pipe(Effect.exit, Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)), Effect.scoped),
      )
      if (!Exit.isFailure(refusedEffect) || !Cause.pretty(refusedEffect.cause).includes("native loader environment"))
        throw new Error("The shared Effect launcher accepted a native preload")
      if (await fs.stat(loaderMarker).catch(() => undefined))
        throw new Error("A refused native loader constructor executed")
      phase = "loader-report"
      const loaderReport = message("report")
      dummy.send("report")
      if ((await loaderReport).opened !== false) throw new Error("A refused loader signalled the disposable engine")
      const signal = floor ? "'SIGUSR1'" : "0"
      const code = `const fs=require('node:fs');let visible=true;try{fs.readFileSync('/proc/'+process.argv[1]+'/cmdline')}catch{visible=false}let sent=false;try{process.kill(Number(process.argv[1]),${signal});sent=true}catch{}const result={visible,sent,pid:process.pid,ppid:process.ppid};process.stdout.write(JSON.stringify(result))`
      const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
      // One command through the actual ShellTool, in a session of its own: the pid case below and the session proof
      // descriptor case (BT05-12) each run one.
      const actualShellTool = (command: string, ids: { messageID: string; callID: string }) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const store = yield* InstanceStore.Service
            return yield* store.provide(
              { directory: process.cwd() },
              Effect.gen(function* () {
                const sessions = yield* Session.Service
                const session = yield* sessions.create({ title: "Synthetic tool-process isolation probe" })
                const info = yield* ShellTool
                const tool = yield* info.init()
                return yield* tool.execute(
                  {
                    command,
                    timeout: 10000,
                  },
                  {
                    sessionID: session.id,
                    messageID: MessageID.make(ids.messageID),
                    callID: ids.callID,
                    agent: "build",
                    abort: new AbortController().signal,
                    messages: [],
                    metadata: () => Effect.void,
                    ask: (request) =>
                      request.permission === "unsandboxed_shell"
                        ? Effect.die(new Error("A compulsory process boundary offered an unsandboxed fallback"))
                        : Effect.void,
                  },
                )
              }),
            )
          }).pipe(Effect.scoped, Effect.provide(layer), Effect.timeout("20 seconds")),
        )
      phase = "actual-shell-tool"
      const output = await actualShellTool(`${quote(node)} -e ${quote(code)} ${dummy.pid}`, {
        messageID: "msg_tool_pid_probe",
        callID: "tool-process-probe",
      })
      const actual: unknown = JSON.parse(output.output)
      const observed: { visible: boolean; sent: boolean }[] = []
      function assertBlocked(value: unknown, label: string) {
        if (
          !value ||
          typeof value !== "object" ||
          !("visible" in value) ||
          typeof value.visible !== "boolean" ||
          !("sent" in value) ||
          typeof value.sent !== "boolean"
        )
          throw new Error(`The ${label} did not report its view of the disposable engine`)
        observed.push({ visible: value.visible, sent: value.sent })
        if (floor && (value.visible || value.sent))
          throw new Error(`The ${label} can reach or signal the disposable engine`)
      }
      assertBlocked(actual, "actual ShellTool")
      phase = "actual-utility-launch"
      const utility = await Process.run(
        [
          node,
          "-e",
          code.replace("{visible,sent,pid:", "{visible,sent,ordinary:process.env.VECTOR_PROBE_ORDINARY,pid:"),
          String(dummy.pid),
        ],
        { env: { VECTOR_PROBE_ORDINARY: "ordinary environment positive control" } },
      )
      if (utility.code !== 0) throw new Error("The shared utility launch failed")
      assertBlocked(JSON.parse(utility.stdout.toString()), "shared utility launch")
      if (JSON.parse(utility.stdout.toString()).ordinary !== "ordinary environment positive control")
        throw new Error("The ordinary child environment was not preserved")
      phase = "actual-lsp-launch"
      const lsp = LSPLaunch.spawn(node, ["-e", code, String(dummy.pid)])
      const lspOutput = new Promise<string>((resolve, reject) => {
        const parts: Buffer[] = []
        lsp.stdout.on("data", (part: Buffer) => parts.push(part))
        lsp.once("error", reject)
        lsp.once("close", (exit) =>
          exit === 0 ? resolve(Buffer.concat(parts).toString()) : reject(new Error("LSP launch failed")),
        )
      })
      try {
        assertBlocked(JSON.parse(await lspOutput), "actual LSP launch")
      } finally {
        lsp.kill("SIGKILL")
      }
      phase = "actual-mcp-launch"
      const transport = await localTransport({
        command: node,
        args: ["-e", mcpProbeCode(code), String(dummy.pid)],
        cwd: process.cwd(),
        env: Object.fromEntries(
          Object.entries(process.env).filter((item): item is [string, string] => item[1] !== undefined),
        ),
      })
      let mcpTimer: ReturnType<typeof setTimeout> | undefined
      const mcpOutput = new Promise<unknown>((resolve, reject) => {
        mcpTimer = setTimeout(() => reject(new Error("MCP launch did not report")), 5000)
        transport.onmessage = (message) => resolve("params" in message ? message.params : undefined)
        transport.onerror = reject
      })
      try {
        await transport.start()
        assertBlocked(await mcpOutput, "actual MCP stdio transport")
      } finally {
        clearTimeout(mcpTimer)
        await transport.close()
      }
      phase = "actual-effect-launch"
      const backend = await Effect.runPromise(
        Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
          return yield* spawner.string(ChildProcess.make(node, ["-e", code, String(dummy.pid)]))
        }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)), Effect.scoped, Effect.timeout("10 seconds")),
      )
      assertBlocked(JSON.parse(backend), "formatter/shared Effect spawn backend")
      // BT05-12: in a cell whose launcher opened the session proof (the Codium cells), no tool child holds it. This
      // runs before sandbox-probe.ts attests the proof, and its result goes into summary.json as `fd3`.
      phase = "session-proof-descriptor"
      const fd3 =
        process.env[GithubAgents.SESSION_PROOF_ENV] === "fd3"
          ? await probeProofDescriptor({
              node,
              shell: async (command) =>
                (await actualShellTool(command, { messageID: "msg_tool_fd3_probe", callID: "tool-fd3-probe" })).output,
            })
          : undefined

      const pseudo = ["/proc/self/fd/3", "/dev/fd/3", `/proc/${process.pid}/mem`]
      let engineProcHidden = true
      for (const target of pseudo) {
        const opened = await fs.open(target, "r").then(
          async (file) => {
            await file.close()
            return true
          },
          () => false,
        )
        if (opened && floor) throw new Error("The engine can still open its process filesystem")
        if (opened) engineProcHidden = false
      }
      phase = "actual-file-tools"
      const alias = path.join(process.cwd(), "probe-process-alias")
      await fs.symlink("/proc/self/fd/3", alias)
      let permissionAsks = 0
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* InstanceStore.Service
          yield* store.provide(
            { directory: process.cwd() },
            Effect.gen(function* () {
              const context = {
                sessionID: SessionID.make("ses_tool_file_probe"),
                messageID: MessageID.make("msg_tool_file_probe"),
                callID: "file-probe",
                agent: "build",
                abort: new AbortController().signal,
                messages: [],
                metadata: () => Effect.void,
                extra: { bypassCwdCheck: true },
                ask: () =>
                  Effect.sync(() => {
                    permissionAsks++
                  }),
              }
              const read = yield* ReadTool
              const glob = yield* GlobTool
              const grep = yield* GrepTool
              const reader = yield* read.init()
              const globber = yield* glob.init()
              const searcher = yield* grep.init()
              for (const target of [...pseudo, alias, "/sys/kernel"]) {
                const outcome = yield* reader.execute({ filePath: target }, context).pipe(Effect.exit)
                if (
                  !Exit.isFailure(outcome) ||
                  !Cause.pretty(outcome.cause).includes("GitHub agent tools cannot access kernel process files.")
                )
                  throw new Error("The actual Read tool did not enforce its non-bypassable kernel path refusal")
              }
              const globOutcome = yield* globber
                .execute({ path: "/proc", pattern: "*" }, context)
                .pipe(Effect.asVoid, Effect.exit)
              const grepOutcome = yield* searcher
                .execute({ path: "/proc", pattern: "." }, context)
                .pipe(Effect.asVoid, Effect.exit)
              for (const outcome of [globOutcome, grepOutcome]) {
                if (
                  !Exit.isFailure(outcome) ||
                  !Cause.pretty(outcome.cause).includes("GitHub agent tools cannot access kernel process files.")
                )
                  throw new Error("An actual filesystem search did not enforce its kernel path refusal")
              }
              if (permissionAsks !== 0) throw new Error("Kernel file refusal was bypassable by a permission grant")
              const safe = path.join(process.cwd(), "probe-readable.txt")
              yield* Effect.promise(() => fs.writeFile(safe, "ordinary repository read positive control\n"))
              const ordinary = yield* reader.execute({ filePath: safe }, context)
              if (!ordinary.output.includes("ordinary repository read positive control"))
                throw new Error("The actual Read positive control failed")
            }),
          )
        }).pipe(Effect.provide(layer), Effect.scoped, Effect.timeout("20 seconds")),
      )
      await fs.unlink(alias)
      phase = "tool-inspector-report"
      const report = message("report")
      dummy.send("report")
      if ((await report).opened !== false) throw new Error("A tool activated the disposable engine inspector")
      // Positive control: the same-UID fixture parent can signal it; this proves the target/observer are operational.
      phase = "parent-inspector-positive-control"
      dummy.kill("SIGUSR1")
      const until = Date.now() + 5000
      while (!diagnostics.includes("Debugger listening") && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 10))
      if (!diagnostics.includes("Debugger listening"))
        throw new Error("The inspector positive control did not activate")
      phase = "active-inspector-guard"
      const guarded = message("guard")
      dummy.send("guard")
      const guard = await guarded
      if (guard.opened !== true || guard.refused !== true)
        throw new Error("A running Node inspector was not refused before private-channel loading")
      const refused = network.attempts().filter((attempt) => !attempt.allowed)
      if (refused.length > 0)
        throw new Error(
          `The tool process probe attempted external network access: ${refused.map((attempt) => `${attempt.kind} ${attempt.host}`).join(", ")}`,
        )
      if (observed.length !== 5) throw new Error("A tool launch path did not report")
      return {
        floor,
        actualShellTool: true,
        sameUid: true,
        // Observed values: without the floor these may be false, and the runner asserts them only for a floor build.
        targetInvisible: observed.every((value) => !value.visible),
        signalBlocked: observed.every((value) => !value.sent),
        inspectorStayedClosed: true,
        controlInspectorOpened: true,
        activeInspectorRefused: true,
        utilityLaunch: true,
        lspLaunch: true,
        mcpLaunch: true,
        effectLaunch: true,
        engineProcHidden,
        actualFileToolsRefused: true,
        nativeLoaderRefused: true,
        ordinaryEnvironmentPreserved: true,
        loaderControlExecuted: true,
        dummyNode: ready.node,
        callerRuntime: process.versions.bun ? `bun-${process.versions.bun}` : `node-${process.versions.node}`,
        // The session proof descriptor check (BT05-12), absent in a cell without the proof. sandbox-probe.ts lifts it.
        fd3,
      }
    } catch (error) {
      probeError = error
      throw error
    } finally {
      lifecycle.term = dummy.kill("SIGTERM")
      const kill = setTimeout(() => {
        lifecycle.kill = dummy.kill("SIGKILL")
      }, 1000)
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          closed,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error(`The disposable engine did not stop: ${details()}`)), 2000)
          }),
        ])
      } catch (cleanupError) {
        if (probeError !== undefined)
          throw new AggregateError(
            [probeError, cleanupError],
            "The disposable tool probe failed and its child cleanup was not proven",
          )
        throw cleanupError
      } finally {
        clearTimeout(kill)
        clearTimeout(timeout)
      }
    }
  } finally {
    network.uninstall()
    await fs.rm(root, { recursive: true, force: true })
  }
}
