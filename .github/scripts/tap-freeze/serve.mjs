// Starts the real helper the way desktop main does: its verified caller, one duplex channel on descriptor 3. It says
// hello and asks for the rights twice a second. SIGUSR2 begins a foreground task in session mode; in idle mode there is none.
// detect begins five paused tasks one after the other, as desktop main begins each, and measures until the tap is proven.
import { spawn } from "node:child_process"
import { appendFileSync, writeFileSync } from "node:fs"

const [caller, mode, file] = process.argv.slice(2)
if (process.env.GITHUB_ACTIONS !== "true" || !caller || !["idle", "session", "detect"].includes(mode) || !file) process.exit(2)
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
let id = 0
const send = (op, args = {}) => {
  const body = Buffer.from(JSON.stringify({ id: ++id, op, ...args }))
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length)
  sent.set(id, op)
  if (!channel.destroyed) channel.write(Buffer.concat([head, body]))
}

let rights = ""
let rest = Buffer.alloc(0)
channel.on("data", (bytes) => {
  rest = Buffer.concat([rest, bytes])
  while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) {
    const size = rest.readUInt32BE(0)
    const message = JSON.parse(rest.subarray(4, 4 + size).toString())
    rest = rest.subarray(4 + size)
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

function finish() {
  channel.destroy()
  child.kill("SIGKILL")
  process.exit(0)
}
setTimeout(finish, mode === "detect" ? 20_000 : 60_000)
