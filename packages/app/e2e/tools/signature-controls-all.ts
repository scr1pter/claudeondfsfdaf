// The button check on every board and every state, split over machines, with one report at the end.
//
//   bun e2e/tools/signature-controls-all.ts --shard 1/4 --url http://127.0.0.1:3219 --out DIR    # one per machine
//   bun e2e/tools/signature-controls-all.ts --join DIR1 DIR2 DIR3 DIR4 --out DIR                 # one report
//
//   --shard    which part this machine does (default 1/1). A board stays whole: its states share their controls.
//   --boards   only these boards, a comma list (default: every board with a states file)
//   --frame    "only": just Chat's first screen, with the sidebar, the header and all they open. "skip": everything
//              else, and Chat's other states too take that screen as done elsewhere. Without it, one run does both.
//   --side     how many boards stand side by side (default 1), each with its own --jobs
//   --depth, --jobs   as in signature-controls.ts
//
// Both lists are compared in every state. A control is used once: when another state of the board shows the same one,
// or the app's Chat screen has it too (the sidebar, the header), it is not used again. A state that is finished is
// kept in DIR, so the same command goes on where it stopped. A state that cannot run does not stop the others; it is
// in the report, and so is a state no machine has done. Start with a new DIR after a change to the app.
//
// Each state runs in a process of its own. One that shows no sign of life for two minutes is ended and started again,
// three times at the most: now and then a browser or the line to it stands still for good, without an error.
//
// Exit code as in signature-controls.ts; 2 when a state is not done.

import { chromium } from "@playwright/test"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join, relative, resolve } from "node:path"
import {
  boardStages,
  checkControls,
  exitCode,
  printReport,
  wantedControls,
  type Problem,
  type Report,
  type Stage,
} from "./signature-controls"
import { DEFAULT_URL } from "./signature-shot"
import { expandStates, loadBoardStates, type State } from "./signature-states/types"

type Done = { id: string; minutes: number; report?: Report; failed?: string; used: [string, string][] }

const fileOf = (id: string) => `${id.replace(/[^\w.=-]+/g, "_")}.json`

/** Boards to machines, the longest first and each to the machine with the least to do. The same on every machine. */
export function splitBoards(boards: { name: string; states: number }[], machines: number): string[][] {
  // A first state costs far more than the next ones, which mostly show the same controls.
  const parts = Array.from({ length: machines }, () => ({ load: 0, names: [] as string[] }))
  for (const board of boards.toSorted((a, b) => b.states - a.states || a.name.localeCompare(b.name))) {
    const least = parts.reduce((best, part) => (part.load < best.load ? part : best))
    least.names.push(board.name)
    least.load += 4 + board.states
  }
  return parts.map((part) => part.names)
}

/** One line for each thing that is wrong, however many states show it. */
export function joinProblems(reports: Report[]) {
  const found = new Map<string, { problem: Problem; states: string[] }>()
  for (const report of reports)
    for (const problem of report.problems.filter((item) => !item.wanted)) {
      const key = [
        report.id.split(":")[0],
        problem.problem,
        problem.control.role,
        problem.control.name,
        problem.how,
        problem.why,
      ].join("|")
      const known = found.get(key)
      if (known) known.states.push(report.id)
      else found.set(key, { problem, states: [report.id] })
    }
  return Array.from(found.values())
}

async function plan(names?: string[]) {
  const all = readdirSync(join(import.meta.dir, "signature-states"))
    .filter((file) => /^[A-Z].*\.ts$/.test(file))
    .map((file) => file.slice(0, -3))
    .sort()
  const unknown = names?.find((name) => !all.includes(name))
  if (unknown) throw new Error(`no states file for the board ${unknown} (there are: ${all.join(", ")})`)
  return Promise.all((names ?? all).map(async (name) => ({ name, list: expandStates(await loadBoardStates(name)) })))
}

function write(out: string, done: Done[], wanted: string[]) {
  const reports = done.flatMap((item) => (item.report ? [item.report] : []))
  const failed = done.filter((item) => item.failed)
  const open = wanted.filter((id) => !done.some((item) => item.id === id))
  const problems = joinProblems(reports)
  const line = (item: (typeof problems)[number]) => {
    const control = item.problem.control
    return `- ${item.states[0]}${item.states.length > 1 ? ` and ${item.states.length - 1} more states` : ""}: ${control.role} "${control.name}"${control.rect.width ? ` at ${Math.round(control.rect.x)},${Math.round(control.rect.y)}` : ""}${item.problem.how ? `, ${item.problem.how}` : ""}: ${item.problem.why}`
  }
  const part = (title: string, kind: Problem["problem"]) => {
    const lines = problems.filter((item) => item.problem.problem === kind).map(line)
    return lines.length ? [`## ${title} (${lines.length})`, "", ...lines, ""] : []
  }
  const count = (report: Report, kind: Problem["problem"]) =>
    report.problems.filter((item) => item.problem === kind && !item.wanted).length
  writeFileSync(
    join(out, "report.md"),
    [
      "# Button check, all boards",
      "",
      `${reports.length} of ${wanted.length} states checked, ${reports.reduce((sum, report) => sum + report.results.length, 0)} uses.`,
      "",
      ...(failed.length
        ? [`## Could not run (${failed.length})`, "", ...failed.map((item) => `- ${item.id}: ${item.failed}`), ""]
        : []),
      ...(open.length ? [`## Not done (${open.length})`, "", ...open.map((id) => `- ${id}`), ""] : []),
      ...part("Dead", "dead"),
      ...part("The keyboard loses its place", "focus"),
      ...part("Missing", "missing"),
      ...part("Extra", "extra"),
      ...part("Different", "different"),
      ...part("Not judged: try by hand", "unsure"),
      "## Every state",
      "",
      "| State | Board | App | Same | Dead | Focus | Missing | Extra | Different | Not judged | Minutes |",
      "|---|---|---|---|---|---|---|---|---|---|---|",
      ...done.flatMap((item) => {
        const report = item.report
        if (!report) return []
        const numbers = [
          report.board ?? "",
          report.app,
          report.same,
          ...(["dead", "focus", "missing", "extra", "different", "unsure"] as const).map((kind) => count(report, kind)),
          item.minutes.toFixed(1),
        ]
        return [`| ${[item.id, ...numbers].join(" | ")} |`]
      }),
      "",
    ].join("\n"),
  )
  console.log(
    `${problems.filter((item) => item.problem.problem === "dead").length} dead, ${problems.filter((item) => item.problem.problem === "missing").length} missing, ${failed.length} states could not run, ${open.length} not done. ${join(out, "report.md")}`,
  )
  return failed.length || open.length ? 2 : exitCode(reports)
}

type Task = {
  board: string
  id: string
  baseURL: string
  out: string
  jobs: number
  depth: number
  listOnly: boolean
  before: [string, string][]
  /** Where the answer goes. */ note: string
}
type Answer = { report: Report; seen: [string, string][] } | { failed: string }

/** One state, in a process of its own. Every page it opens and every use it ends is a sign of life on stdout. */
async function one(task: Task) {
  const state = expandStates(await loadBoardStates(task.board)).find((item) => item.id === task.id)!
  const beat = () => void process.stdout.write(".")
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
  const stages = await boardStages(browser, task.board, state, task.baseURL, task.out)
  const alive = (stage: Stage): Stage => ({
    open: async (visit) => {
      await stage.open((page, origin) => {
        beat()
        return visit(page, origin)
      })
      beat()
    },
  })
  const seen = new Map(task.before)
  const report = await checkControls({
    id: state.id,
    app: alive(stages.app),
    board: stages.board && alive(stages.board),
    region: { x: 0, y: 0, ...state.viewport },
    wanted: await wantedControls(task.board),
    jobs: task.jobs,
    depth: task.depth,
    before: seen,
    listOnly: task.listOnly,
    progress: (count, all) => {
      beat()
      if (count % 20 === 0) console.error(`${state.id}: ${count} of ${all} uses`)
    },
  })
  return { report, seen: Array.from(seen) } satisfies Answer
}

async function main(argv: string[]) {
  const flags = ["--shard", "--boards", "--url", "--out", "--depth", "--jobs", "--frame", "--side"]
  const strange = argv.find((item) => item.startsWith("--") && ![...flags, "--join"].includes(item))
  if (strange) throw new Error(`unknown option ${strange}`)
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  if (!value("--out")) throw new Error("--out DIR is needed, outside the repository")
  const out = resolve(value("--out")!)
  if (!relative(resolve(import.meta.dir, "../../../.."), out).startsWith(".."))
    throw new Error(`write outside the repository: ${out}`)
  const boards = await plan(value("--boards")?.split(","))
  mkdirSync(join(out, "states"), { recursive: true })
  mkdirSync(join(out, "work"), { recursive: true })
  const read = (dir: string) =>
    readdirSync(join(dir, "states"))
      .filter((file) => file.endsWith(".json"))
      .map((file) => JSON.parse(readFileSync(join(dir, "states", file), "utf8")) as Done)

  if (argv.includes("--join")) {
    const dirs = argv.slice(argv.indexOf("--join") + 1)
    const end = dirs.findIndex((item) => item.startsWith("--"))
    const parts = (end < 0 ? dirs : dirs.slice(0, end)).flatMap((dir) => read(resolve(dir)))
    return write(
      out,
      parts.toSorted((a, b) => a.id.localeCompare(b.id)),
      boards.flatMap((board) => board.list.map((state) => state.id)),
    )
  }

  const [part, machines] = (value("--shard") ?? "1/1").split("/").map(Number)
  if (!part || !machines || part > machines) throw new Error("--shard takes n/m, for example 2/4")
  const mine = splitBoards(
    boards.map((board) => ({ name: board.name, states: board.list.length })),
    machines,
  )[part - 1]!
  const screen = value("--frame")
  if (screen && screen !== "only" && screen !== "skip") throw new Error("--frame takes only or skip")
  // "skip" only has to know Chat's screen, so the board need not be among those asked for.
  const chat = (
    boards.find((board) => board.name === "Chat") ?? (screen === "skip" ? (await plan(["Chat"]))[0] : undefined)
  )?.list[0]
  if (screen === "only" && !chat) throw new Error("--frame only needs the board Chat")
  const todo = boards
    .filter((board) => mine.includes(board.name))
    .map((board) => ({
      name: board.name,
      list: board.list.filter((state) => !screen || (state === chat) === (screen === "only")),
    }))
    .filter((board) => board.list.length)
  console.log(
    `Machine ${part} of ${machines}: ${todo.map((board) => `${board.name} (${board.list.length})`).join(", ") || "nothing to do"}`,
  )
  const baseURL = value("--url") ?? DEFAULT_URL
  const alive = await fetch(baseURL).then(
    (response) => response.ok,
    () => false,
  )
  if (!alive) throw new Error(`no app at ${baseURL} (HOW-TO.md, "The button check", has the command)`)
  const jobs = Number(value("--jobs") ?? Math.max(1, Math.min(8, Math.ceil(availableParallelism() * 1.5))))
  const depth = Number(value("--depth") ?? 1)
  const side = Number(value("--side") ?? 1)
  if (![jobs, side].every((item) => Number.isInteger(item) && item > 0) || !Number.isInteger(depth) || depth < 0)
    throw new Error("--jobs, --side and --depth take whole numbers")

  const check = async (board: string, state: State, before: Map<string, string>, listOnly = false) => {
    const note = join(out, "work", fileOf(`${state.id}${listOnly ? "-list" : ""}`))
    const task: Task = { board, id: state.id, baseURL, out, jobs, depth, listOnly, before: Array.from(before), note }
    writeFileSync(`${note}.task`, JSON.stringify(task))
    for (let turn = 1; turn <= 3; turn++) {
      rmSync(note, { force: true })
      const child = Bun.spawn(["bun", import.meta.path, "--one", `${note}.task`], {
        stdout: "pipe",
        stderr: "inherit",
        detached: true,
      })
      const beat = { at: Date.now() }
      const timer = setInterval(() => {
        if (Date.now() - beat.at < 120_000) return
        console.error(`${state.id}: no sign of life for two minutes, ended (try ${turn})`)
        // The browser too: the child leads a group of its own.
        process.kill(-child.pid, "SIGKILL")
        clearInterval(timer)
      }, 2000)
      for await (const _ of child.stdout) beat.at = Date.now()
      clearInterval(timer)
      await child.exited
      if (!existsSync(note)) continue
      const answer = JSON.parse(readFileSync(note, "utf8")) as Answer
      if ("failed" in answer && turn < 2) continue
      return answer
    }
    return { failed: "it stood still three times" } satisfies Answer
  }
  // What Chat's own screen shows is used by the machine that has Chat; the others only need to know it.
  const frame = new Map<string, string>()
  if (chat && screen !== "only" && (screen === "skip" || todo.some((board) => board.name !== "Chat"))) {
    const answer = await check("Chat", chat, frame, true)
    if ("failed" in answer) throw new Error(`Chat's first screen could not be listed: ${answer.failed}`)
    for (const [key, place] of answer.seen) frame.set(key, place)
  }
  const done: Done[] = []
  const waiting = todo.slice()
  const line = async (): Promise<void> => {
    const board = waiting.shift()
    if (!board) return
    const before = new Map(board.name === "Chat" && screen !== "skip" ? [] : frame)
    for (const state of board.list) {
      const file = join(out, "states", fileOf(state.id))
      const kept = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Done) : undefined
      if (kept && !kept.failed) {
        for (const [key, place] of kept.used) before.set(key, place)
        done.push(kept)
        continue
      }
      const start = Date.now()
      const result = await check(board.name, state, before)
      const used = "seen" in result ? result.seen.filter(([key]) => !before.has(key)) : []
      for (const [key, place] of used) before.set(key, place)
      const item: Done = {
        id: state.id,
        minutes: (Date.now() - start) / 60_000,
        ...("failed" in result ? { failed: result.failed } : { report: result.report }),
        used,
      }
      writeFileSync(file, JSON.stringify(item))
      done.push(item)
      console.log(item.report ? printReport(item.report) : `${state.id}: could not run: ${item.failed}`)
      console.log(`  ${item.minutes.toFixed(1)} minutes`)
    }
    return line()
  }
  await Promise.all(Array.from({ length: side }, line))
  return write(
    out,
    done,
    todo.flatMap((board) => board.list.map((state) => state.id)),
  )
}

if (import.meta.main && process.argv[2] === "--one") {
  const task = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as Task
  const answer: Answer = await one(task).catch((error) => ({
    failed: String(error instanceof Error ? error.message : error).split("\n")[0]!,
  }))
  writeFileSync(task.note, JSON.stringify(answer))
  process.exit(0)
}

if (import.meta.main)
  process.exit(
    await main(process.argv.slice(2)).catch((error) => {
      console.error(String(error instanceof Error ? error.message : error))
      return 2
    }),
  )
