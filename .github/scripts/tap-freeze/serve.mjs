// Starts the real helper the way desktop main does: its verified caller, one duplex channel on descriptor 3. It says
// hello and asks for the rights twice a second. SIGUSR2 begins a foreground task in session mode; in idle mode there is none.
// control plays a person who takes over, presses Escape and presses the stop keys, and looks whether the task lets go.
// detect begins five paused tasks one after the other, as desktop main begins each, and measures until the tap is proven.
import { execFile, spawn } from "node:child_process"
import { appendFileSync, writeFileSync } from "node:fs"

const [caller, mode, file, lab] = process.argv.slice(2)
if (process.env.GITHUB_ACTIONS !== "true" || !caller || !["idle", "session", "detect", "control"].includes(mode) || !file) process.exit(2)
writeFileSync(file, "")
const log = (event, more = {}) => appendFileSync(file, `${JSON.stringify({ at: Date.now(), event, ...more })}\n`)

const child = spawn(caller, ["--stdio"], { stdio: ["ignore", "ignore", "inherit", "pipe"] })
const channel = child.stdio[3]
log("start", { pid: child.pid, mode })
child.on("close", (code, signal) => {
  log("closed", { code, signal })
  process.exit(0)
})
channel.on("error", (error) => log("channel", { code: error.code }))

const sent = new Map()
const waiting = new Set()
let id = 0
const send = (op, args = {}) => {
  const body = Buffer.from(JSON.stringify({ id: ++id, op, ...args }))
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length)
  sent.set(id, op)
  if (!channel.destroyed) channel.write(Buffer.concat([head, body]))
  return id
}
const next = (match) =>
  new Promise((resolve) => {
    const entry = (message) => match(message) && waiting.delete(entry) && resolve(message)
    waiting.add(entry)
    setTimeout(() => waiting.delete(entry) && resolve(undefined), 2000)
  })
const ask = (op, args) => {
  const mine = send(op, args)
  return next((message) => message.id === mine)
}

let rights = ""
let rest = Buffer.alloc(0)
channel.on("data", (bytes) => {
  rest = Buffer.concat([rest, bytes])
  while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) {
    const size = rest.readUInt32BE(0)
    const message = JSON.parse(rest.subarray(4, 4 + size).toString())
    rest = rest.subarray(4 + size)
    for (const entry of [...waiting]) entry(message)
    // Every posted event comes back as user_input; that it arrives is counted elsewhere.
    if (message.event === "user_input") continue
    const op = sent.get(message.id)
    sent.delete(message.id)
    if (op === "heartbeat" && message.ok) continue
    if (op === "permissions.status") {
      const now = `screen=${message.screen} accessibility=${message.accessibility} postEvent=${message.postEvent}`
      if (now !== rights) log("rights", { now })
      rights = now
      continue
    }
    if (mode === "detect") detect(op, message)
    log("message", { op, name: message.event, ok: message.ok, code: message.code, alive: message.alive, reason: message.reason })
  }
})

let tasks = 0
let begun = 0
const begin = (paused) =>
  send("session.begin", {
    sessionId: `tap-freeze-${++tasks}`, phaseRevision: 0, mode: "foreground", paused, approved: [], vectorPids: [],
    vectorWindowIds: [], overlayWindowIds: [], escStops: !paused, stopChord: "Control+Alt+Shift+Escape", heartbeatMs: 2000,
  })
function detect(op, message) {
  if (op === "hello" || op === "session.end") {
    if (tasks === 5) return finish()
    begun = performance.now()
    begin(true)
  }
  if (message.event !== "input_detection" || !message.alive || !begun) return
  log("proven", { task: tasks, ms: Math.round(performance.now() - begun) })
  begun = 0
  send("session.end")
}
send("hello", { protocol: { min: 1, max: 1 } })
setInterval(() => send("permissions.status"), 500)
process.on("SIGUSR2", () => {
  log("begin", { mode })
  if (mode !== "session") return
  begin(false)
  if (tasks === 1) setInterval(() => send("heartbeat"), 1000)
})

async function control() {
  setInterval(() => send("heartbeat"), 1000)
  const press = (what) => new Promise((resolve) => execFile(lab, ["press", what], (error, out) => resolve(error ? `error ${error.code}` : out.trim())))
  // Not a real step: with an empty key a task that may act answers something else than paused or stopped. A busy Mac
  // answers the proof of the tap late now and then, and the helper pauses for that moment; a hand's pause stays.
  const act = async (left = 5) => {
    const code = (await ask("input.key", { sessionId: `tap-freeze-${tasks}`, phaseRevision: 0, combo: "" }))?.code
    if (code !== "paused" || !left) return code
    await new Promise((resolve) => setTimeout(resolve, 200))
    return act(left - 1)
  }
  const start = async () => {
    await ask("session.end")
    const alive = next((message) => message.event === "input_detection" && message.alive)
    begin(false)
    return !!(await alive)
  }
  const check = (name, ok, found) => log("check", { name, ok, found })
  const free = await press("escape")
  check("without a task Escape reaches the apps", free === "down up", free)
  const proven = await start()
  const open = await act()
  check("a task may act once its tap is proven", proven && !["paused", "stopped", undefined].includes(open), open)
  await press("nudge")
  const nudged = await act()
  check("a hand that trembles takes nothing over", nudged === open, nudged)
  const moved = next((message) => message.event === "user_input" && message.kind === "pointer")
  await press("push")
  const pushed = await act()
  check("a push of the mouse pauses the task", pushed === "paused" && !!(await moved), pushed)
  await start()
  const seen = await press("key")
  const typed = await act()
  check("a key pauses the task and reaches the apps", typed === "paused" && seen === "down up", [typed, seen])
  await start()
  const escape = next((message) => message.event === "stop")
  const swallowed = await press("escape")
  const stopped = await act()
  check("Escape stops the task and reaches no app", (await escape)?.by === "esc" && stopped === "stopped" && !swallowed.includes("down"), [stopped, swallowed])
  await start()
  const chord = next((message) => message.event === "stop")
  await press("chord")
  const ended = await act()
  const by = (await chord)?.by
  check("the stop keys stop the task", by === "chord" && ended === "stopped", [ended, by])
  await ask("session.end")
  const after = await press("escape")
  check("after the task Escape reaches the apps again", after === "down up", after)
  finish()
}
if (mode === "control") next((message) => message.permissions).then(control)

function finish() {
  channel.destroy()
  child.kill("SIGKILL")
  process.exit(0)
}
setTimeout(finish, mode === "detect" ? 20_000 : 60_000)
