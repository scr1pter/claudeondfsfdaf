// Puts the measurements of every run into one table. Only keys and clicks count: macOS drops and joins moves on its own.
// --free=<runs> fails when one of them held input back, --tapless=<runs> when one of them ever had an active tap at the
// hardware end, --session=<runs> when one had a tap outside its task or kept it 500 ms after the right was gone.
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const out = path.join(process.env.RUNNER_TEMP, "tap-freeze")
const list = (name) => (process.argv.find((item) => item.startsWith(`--${name}=`))?.split("=")[1] ?? "").split(",").filter(Boolean)
const lines = (file) =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)] } catch { return [] }
  }) : []
const quick = (item) => !item.lost && item.ms <= 500

const runs = readdirSync(out).filter((name) => name.endsWith(".phases.jsonl")).map((name) => name.slice(0, -13)).sort()
const results = runs.map((run) => {
  const phases = lines(path.join(out, `${run}.phases.jsonl`))
  const meter = lines(path.join(out, `${run}.meter.jsonl`))
  const holder = ["first", "holder"].flatMap((name) => lines(path.join(out, `${run}.${name}.jsonl`)))
  // Whether a Vector tap stands in the path, at each change of the list that WindowServer keeps.
  const taps = meter.filter((item) => item.event === "taps").map((item) => {
    const tap = item.taps.find((entry) => entry.place === 0 && /^(TapHolder|VectorComputer)$/.test(entry.name))
    return { at: item.at, state: tap ? (tap.enabled ? "on" : "off") : "none" }
  })
  const rows = phases.map((phase, index) => {
    const end = phases[index + 1]?.at ?? phase.at + 5000
    // An event of the last three seconds may still be under way when the measurement ends.
    const last = index === phases.length - 1 ? end - 3000 : end
    const samples = meter.filter((item) => item.event === "sample" && item.kind !== "move" && item.sent >= phase.at && item.sent < last)
    const waits = samples.map((item) => (item.lost ? Infinity : item.ms)).sort((a, b) => a - b)
    const late = samples.filter((item) => !quick(item)).sort((a, b) => a.sent - b.sent)
    const before = taps.filter((item) => item.at < phase.at).at(-1)
    const states = [before ?? { state: "none" }, ...taps.filter((item) => item.at >= phase.at && item.at < end)]
      .map((item) => item.state).filter((state, position, all) => state !== all[position - 1])
    const counted = meter.filter((item) => item.event === "counted" && item.at >= phase.at && item.at < end)
    // Twenty keys and clicks a second are posted. Far fewer means that posting itself stood still.
    const starved = samples.length < ((last - phase.at) / 1000) * 20 * 0.25
    return {
      phase: phase.phase, posted: samples.length, quick: samples.filter(quick).length, lost: samples.filter((item) => item.lost).length,
      middle: waits[Math.floor(waits.length / 2)] ?? null, longest: waits.at(-1) ?? null,
      // From the start of the phase to the first and the last key or click that did not come through in time.
      firstLate: late.length ? late[0].sent - phase.at : null, lastLate: late.length ? late.at(-1).sent - phase.at : null,
      counted: counted.length ? counted.at(-1).session - counted[0].session : null, states,
      // A meter that says nothing at all proves nothing.
      frozen: counted.length || samples.length ? starved || samples.filter(quick).length / samples.length < 0.5 : null,
    }
  })
  const events = holder.filter((item) => !["facts", "message", "rights"].includes(item.event))
  const names = [...new Set(events.map((item) => item.event))].map((name) => `${name} x${events.filter((item) => item.event === name).length}`)
  const since = (name) => phases.find((item) => item.phase === name)?.at ?? Infinity
  const story = [
    ...holder.map((item) => ({ ...item, who: "owner" })),
    ...meter.filter((item) => item.event === "notice").map((item) => ({ ...item, who: "meter" })),
    ...taps.map((item) => ({ at: item.at, event: "tap", state: item.state, who: "macOS" })),
    ...lines(path.join(out, `${run}.probes.jsonl`)).map((item) => ({ at: item.at, event: "new process", now: item.probe?.permissions, who: "probe" })),
    ...phases.map((item) => ({ at: item.at, event: `===== ${item.phase}` })),
  ].filter((item) => item.at >= since("denied") - 1).sort((a, b) => a.at - b.at)
    .map(({ at, ...item }) => ({ t: Math.round(at - since("revoked")), ...item }))
  // A task that has its right loses the proof of its tap for no reason a person could see, and pauses.
  const lost = story.filter((item) => item.t < 0 && item.name === "input_detection" && item.alive === false).length
  const gone = taps.find((item) => item.at >= since("revoked") && item.state === "none")
  return { run, rows, names, story, lost, goneAfter: gone ? gone.at - since("revoked") : null }
})

const show = (value) => (value === null ? "-" : value === Infinity ? "never" : `${Math.round(value)} ms`)
const text = [
  "| run | phase | keys and clicks | within 500 ms | lost | middle | longest | late from | late until | keys counted by macOS | active tap | input |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ...results.flatMap((result) => result.rows.map((row) =>
    `| ${result.run} | ${row.phase} | ${row.posted} | ${row.quick} | ${row.lost} | ${show(row.middle)} | ${show(row.longest)} | ${show(row.firstLate)} | ${show(row.lastLate)} | ${row.counted ?? "-"} | ${row.states.join(" > ")} | ${row.frozen === null ? "not measured" : row.frozen ? "FROZEN" : "free"} |`)),
  "",
  ...results.map((result) => `- ${result.run}: tap gone ${show(result.goneAfter)} after the start of revoked; proof lost ${result.lost}x before; ${result.names.join(", ") || "no messages of the owner of the tap"}`),
  "",
  ...readdirSync(out).filter((name) => /\.(stale|fresh)\.json$/.test(name)).sort()
    .map((name) => `- ${name}: ${readFileSync(path.join(out, name), "utf8").trim()}`),
  ...readdirSync(out).filter((name) => /\.privileged-\d\.json$/.test(name)).sort().flatMap((name) => lines(path.join(out, name)).map((report) => {
    const names = (of) => report.checks.filter(of).map((check) => check.name).join(", ") || "none"
    return `- ${name}: ok ${names((check) => check.ok)}; failed ${names((check) => !check.ok && !check.skipped)}; skipped ${names((check) => check.skipped)}`
  })),
  "",
].join("\n")
console.log(text)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
for (const result of results) {
  console.log(`::group::${result.run}, milliseconds from the moment the right is taken away`)
  console.log(result.story.slice(0, 200).map((item) => JSON.stringify(item)).join("\n"))
  console.log("::endgroup::")
}
writeFileSync(path.join(out, "summary.json"), JSON.stringify(results, (_, value) => (value === Infinity ? "never" : value), 2))

for (const name of readdirSync(out).filter((name) => name.endsWith(".detect.jsonl")).sort())
  console.log(`${name}: from the begin of a task to the proof of its tap: ${lines(path.join(out, name)).filter((item) => item.event === "proven").map((item) => `${item.ms} ms`).join(", ") || "never"}`)
const checks = readdirSync(out).filter((name) => name.endsWith(".control.jsonl")).sort()
  .flatMap((name) => lines(path.join(out, name)).filter((item) => item.event === "check").map((item) => ({ ...item, run: name.slice(0, -14) })))
for (const item of checks) console.log(`${item.run}: ${item.ok ? "ok" : "NOT OK"} ${item.name} (${item.found})`)

const starts = readdirSync(out).filter((name) => name.endsWith(".detect.jsonl")).map((name) => ({ name, items: lines(path.join(out, name)) }))
const find = (run) => results.find((item) => item.run === run)
const row = (run, phase) => find(run)?.rows.find((item) => item.phase === phase)
const later = ["denied", "granted", "restarted", "begun", "revoked", "again", "ended"]
const problems = [
  ...results.filter((item) => item.rows.find((entry) => entry.phase === "free")?.frozen !== false)
    .map((item) => `${item.run}: no input arrived before any tap was there, so this run proves nothing.`),
  // Without a tap there is nothing to freeze, so such a run must not pass.
  ...results.filter((item) => item.run.startsWith("lab-") && !item.names.some((name) => name.startsWith("installed ")))
    .map((item) => `${item.run}: no tap was ever made, so this run proves nothing.`),
  ...list("free").filter((run) => later.some((phase) => row(run, phase)?.frozen !== false))
    .map((run) => `${run}: the input froze, or it was not measured.`),
  ...list("tapless").filter((run) => later.some((phase) => row(run, phase)?.states.join() !== "none"))
    .map((run) => `${run}: an active tap was there without a task.`),
  ...list("session").filter((run) => ["denied", "granted", "restarted"].some((phase) => row(run, phase)?.states.join() !== "none"))
    .map((run) => `${run}: an active tap was there before the task began.`),
  ...list("session").filter((run) => !row(run, "begun")?.states.includes("on"))
    .map((run) => `${run}: the task had no tap, so this run proves nothing.`),
  ...list("session").filter((run) => (find(run)?.goneAfter ?? Infinity) > 1000 || (row(run, "revoked")?.lastLate ?? 0) > 1000)
    .map((run) => `${run}: the tap or held input outlived the right.`),
]
problems.push(
  ...list("control").flatMap((run) => starts.filter((item) => item.name.startsWith(`${run}-`) && !item.items.some((entry) => entry.event === "proven"))
    .map((item) => `${item.name}: this start never proved a tap.`)),
  ...list("control").filter((run) => checks.filter((item) => item.run.startsWith(`${run}-`) && item.ok).length !== 8).map((run) => `${run}: a person's hand did not do all it must.`),
)
const reproduced = results.flatMap((item) => item.rows.filter((entry) => entry.phase !== "free" && entry.frozen).map((entry) => `${item.run} (${entry.phase})`))
const crashes = [homedir(), "/"].map((root) => path.join(root, "Library/Logs/DiagnosticReports")).filter(existsSync)
  .flatMap((folder) => readdirSync(folder).filter((name) => /^VectorComputer.*\.ips$/.test(name)).sort().map((name) => path.join(folder, name)))
for (const name of crashes) {
  const report = JSON.parse(readFileSync(name, "utf8").split("\n").slice(1).join("\n"))
  console.log(`::error::${name}: ${JSON.stringify({ exception: report.exception, termination: report.termination, said: report.asi })}`)
  for (const [index, thread] of report.threads.entries())
    console.log([`${index === report.faultingThread ? "ended by" : "beside"} thread ${index} ${thread.name ?? thread.queue ?? ""}`,
      ...thread.frames.slice(0, index === report.faultingThread ? 40 : 12).map((frame) => `    ${report.usedImages[frame.imageIndex]?.name} ${frame.symbol ?? frame.imageOffset}`)].join("\n"))
}
console.log(reproduced.length ? `::notice::Input froze in: ${reproduced.join(", ")}` : "::warning::No run froze the input.")
for (const problem of problems) console.log(`::error::${problem}`)
process.exit(problems.length ? 1 : 0)
