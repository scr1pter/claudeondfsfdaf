import { describe, expect, test } from "bun:test"
import type { CommandOption } from "@/context/command"
import type { Prompt } from "@/context/prompt"
import { Hands } from "@vectordevai/schema/hands"
import { signature } from "../i18n"
import { ENGINE_DESCRIPTIONS, paletteGlyph, slashCatalogue } from "./slash-catalogue"
import { rankSlash, releadPrompt, slashRows, slashSend, type SlashRow } from "./slash-model"

const option = (id: string, slash?: string, description?: string): CommandOption => ({
  id,
  title: id,
  slash,
  description,
})
const appOptions = slashCatalogue.flatMap((entry) =>
  "app" in entry.source ? [option(entry.source.app, entry.trigger)] : [],
)
const engine = ["init", "review", "vectorscope"].map((name) => ({
  name,
  description: ENGINE_DESCRIPTIONS[name],
  source: "command" as const,
}))

const rows = (input: Partial<Parameters<typeof slashRows>[0]> = {}) =>
  slashRows({
    entries: slashCatalogue,
    options: appOptions,
    engine,
    notes: {},
    t: (key) => signature[key],
    ...input,
  })
const triggers = (list: readonly SlashRow[]) => list.map((row) => row.trigger)

describe("slashRows", () => {
  test("lists the board's rows in its groups and order", () => {
    const list = rows()
    expect(triggers(list.filter((row) => row.group === "computer"))).toEqual(["hands", "cloud", "browser"])
    expect(triggers(list.filter((row) => row.group === "plan"))).toEqual(["plan", "vectorscope", "review", "workflow"])
    expect(triggers(list.filter((row) => row.group === "yours"))).toEqual([])
    expect(triggers(list).slice(7)).toEqual([
      ...["compact", "fork", "share", "undo", "redo", "new", "context", "terminal"],
      ...["mcp", "plugins", "codespace", "open", "model", "init"],
    ])
    expect(list.find((row) => row.trigger === "review")).toMatchObject({
      description: "Review the current changes",
      badge: "Skill",
      glyph: "review",
    })
  })

  test("leaves out a row whose command is not registered or whose engine command is not listed", () => {
    const list = triggers(
      rows({
        options: appOptions.filter((item) => item.id !== "vxs.cloud"),
        engine: engine.filter((item) => item.name !== "vectorscope"),
      }),
    )
    expect(list).not.toContain("cloud")
    expect(list).not.toContain("vectorscope")
    expect(list).toContain("browser")
  })

  test("a user's command wins the name and is theirs, with no glyph, note or key", () => {
    const list = rows({
      engine: [
        ...engine.filter((item) => item.name !== "review"),
        { name: "review", description: "My own review", source: "command" },
        { name: "plan", description: "Our planning steps", source: "skill" },
        { name: "tickets", source: "mcp" },
      ],
      notes: { plan: { text: "Off", blocked: true } },
    })
    expect(list.filter((row) => row.group === "yours").map((row) => [row.trigger, row.badge])).toEqual([
      ["review", "Custom"],
      ["plan", "Skill"],
      ["tickets", "MCP"],
    ])
    expect(list.filter((row) => row.trigger === "plan")).toHaveLength(1)
    const plan = list.find((row) => row.trigger === "plan")
    expect(plan?.id).toBe("custom.plan")
    expect([plan?.glyph, plan?.note, plan?.key, plan?.blocked]).toEqual([undefined, undefined, undefined, undefined])
  })

  test("a user's words are one line of at most 200 characters", () => {
    const list = rows({
      engine: [{ name: "long", description: `first\nsecond\u202e\t${"x".repeat(400)}`, source: "command" }],
    })
    const words = list.find((row) => row.trigger === "long")!.description!
    expect(words.startsWith("first second xxx")).toBe(true)
    expect(words).toHaveLength(200)
  })

  test("another command with a / name joins the end of This session, except the ones the new shell leaves out", () => {
    const list = rows({
      options: [
        ...appOptions,
        option("something.new", "something", "Does something"),
        option("suggested.something.new", "something"),
        option("agent.cycle", "agent"),
        option("workspace.toggle", "workspace"),
        option("other.compact", "compact"),
      ],
    })
    expect(triggers(list.filter((row) => row.group === "session")).at(-1)).toBe("something")
    expect(list.filter((row) => row.trigger === "something")).toHaveLength(1)
    expect(list.filter((row) => row.trigger === "compact")).toHaveLength(1)
    expect(triggers(list)).not.toContain("agent")
    expect(triggers(list)).not.toContain("workspace")
  })

  test("a note stands on its row and can block it", () => {
    const row = rows({ notes: { hands: { text: "Off — set it up", blocked: false } } })[0]
    expect([row.note, row.blocked]).toEqual(["Off — set it up", false])
  })
})

test("the iOS Simulator and On-call wait for after the release", () => {
  expect(JSON.stringify(slashCatalogue)).not.toMatch(/simulator|on-?call/i)
})

describe("the engine's own descriptions", () => {
  // Vector's /init, /review and /vectorscope are told from a user's by these words.
  test("are the ones in packages/engine/src/command/index.ts", async () => {
    const file = await Bun.file(new URL("../../../../engine/src/command/index.ts", import.meta.url)).text()
    for (const [name, words] of Object.entries(ENGINE_DESCRIPTIONS)) {
      const block = file.slice(file.indexOf(`name: Default.${name.toUpperCase()},`))
      expect(block.match(/description:\s*"([^"]+)"/)?.[1]).toBe(words)
    }
  })
})

describe("rankSlash", () => {
  test("no text keeps every row in order", () => {
    expect(rankSlash(rows(), "")).toEqual(rows())
  })

  test("/co puts the names that start with it first, then the words that do, group by group", () => {
    const list = rankSlash(rows(), "co")
    expect(triggers(list.filter((row) => row.group === "computer"))).toEqual(["hands", "cloud", "browser"])
    expect(triggers(list.filter((row) => row.group === "session")).slice(0, 3)).toEqual([
      "compact",
      "context",
      "codespace",
    ])
    expect(list[0].trigger).toBe("compact")
  })

  test("the first row is what was typed in full, not a row whose words say it", () => {
    expect(rankSlash(rows(), "open")[0].trigger).toBe("open")
    expect(triggers(rankSlash(rows(), "open"))).toContain("browser")
    const clash = rows({ engine: [...engine, { name: "mcp-tickets", source: "mcp" }] })
    expect(rankSlash(clash, "mcp")[0].trigger).toBe("mcp")
  })

  test("a heading's rows stay together", () => {
    const groups = rankSlash(rows(), "o").map((row) => row.group)
    expect(groups.filter((group, index) => group !== groups[index - 1])).toHaveLength(new Set(groups).size)
  })

  test("the computer row answers to the words people use for it", () => {
    expect(triggers(rankSlash(rows(), "mouse"))).toEqual(["hands"])
  })

  test("nothing matches", () => {
    expect(rankSlash(rows(), "zzzz")).toEqual([])
  })
})

describe("More commands", () => {
  const extra: CommandOption[] = [
    { id: "theme.cycle", title: "Next theme", category: "Appearance" },
    { id: "copy.link", title: "Copy session link", description: "Put its address on the clipboard" },
  ]
  const list = rows({
    options: [
      ...appOptions,
      ...extra,
      { id: "secret", title: "Hidden theme", hidden: true },
      { id: "suggested.theme.cycle", title: "Next theme" },
      { id: "theme.again", title: "Next theme" },
      { id: "input.focus", title: "Focus input" },
      { id: "vxs.vectorscope", title: "Review with Vectorscope" },
    ],
  })

  test("nothing typed shows the catalogue alone", () => {
    expect(rankSlash(list, "")).toEqual(rows())
  })

  test("typing finds every other command by its title, description or category, once", () => {
    const found = (query: string) => rankSlash(list, query).filter((row) => row.group === "more")
    expect(found("theme").map((row) => row.id)).toEqual(["theme.cycle"])
    expect(found("appear").map((row) => row.id)).toEqual(["theme.cycle"])
    expect(found("clipboard").map((row) => row.id)).toEqual(["copy.link"])
    // /vectorscope is that command already.
    expect(found("vectorscope")).toEqual([])
    // Only its shortcut makes sense.
    expect(found("focus")).toEqual([])
  })

  test("they come after the catalogue's rows, even with a closer match", () => {
    const groups = rankSlash(list, "co").map((row) => row.group)
    expect(groups.at(-1)).toBe("more")
    expect(groups.indexOf("more")).toBe(groups.length - 1)
  })

  test("a command's own name goes before a title, and a user's command before both", () => {
    const options = [
      ...appOptions,
      { id: "prompt.mode.shell", title: "Terminal" },
      { id: "settings.open", title: "Open settings" },
    ]
    const send = (text: string, list: SlashRow[]) =>
      slashSend({ text, mode: "normal", rows: list, entries: slashCatalogue })
    expect(send("/terminal", rows({ options }))).toMatchObject({ kind: "run", row: { trigger: "terminal" } })
    expect(send("/open settings", rows({ options }))).toMatchObject({ kind: "run", row: { id: "settings.open" } })
    const own = rows({ options, engine: [...engine, { name: "open", description: "Ours", source: "command" }] })
    expect(send("/open settings", own)).toEqual({ kind: "pass" })
  })

  test("a whole title typed out runs it, and part of one is an ordinary message", () => {
    const send = (text: string) => slashSend({ text, mode: "normal", rows: list, entries: slashCatalogue })
    expect(send("/copy Session link")).toMatchObject({ kind: "run", row: { id: "copy.link" }, text: "" })
    expect(send("/copy session link please")).toEqual({ kind: "pass" })
    expect(slashSend({ text: "/theme", mode: "normal", rows: list, entries: slashCatalogue })).toEqual({ kind: "pass" })
  })
})

describe("slashSend", () => {
  const send = (text: string, mode: "normal" | "shell" = "normal", list = rows()) =>
    slashSend({ text, mode, rows: list, entries: slashCatalogue })

  test("ordinary text, paths, unknown names and the terminal go as today", () => {
    for (const text of ["hello", "/usr/bin is missing", "/", "/unknown thing", "see /compact", ""])
      expect(send(text)).toEqual({ kind: "pass" })
    expect(send("/compact", "shell")).toEqual({ kind: "pass" })
  })

  test("a prompt command runs with the words after it, on one line or many", () => {
    expect(send("/computer open Xcode and run the tests")).toMatchObject({
      kind: "run",
      row: { trigger: "hands" },
      text: "open Xcode and run the tests",
    })
    expect(send("/hands open Xcode")).toMatchObject({
      kind: "run",
      row: { id: "vxs.computer" },
      text: "open Xcode",
    })
    expect(send("/plan\nadd dark mode\nthen test it")).toMatchObject({
      kind: "run",
      text: "add dark mode\nthen test it",
    })
    expect(send("/browser")).toMatchObject({ kind: "run", row: { trigger: "browser" }, text: "" })
  })

  test("a capital letter does not send the command's name as words", () => {
    expect(send("/Hands open Notes")).toMatchObject({ kind: "run", row: { id: "vxs.computer" }, text: "open Notes" })
    expect(send("/COMPUTER open Notes")).toMatchObject({ kind: "run", row: { id: "vxs.computer" }, text: "open Notes" })
    expect(send("/Compact now")).toEqual({ kind: "stays", trigger: "compact", why: "text" })
    const absent = rows({ options: appOptions.filter((item) => item.id !== "vxs.computer") })
    expect(send("/Hands open Notes", "normal", absent)).toEqual({ kind: "stays", trigger: "hands", why: "absent" })
    // One of the person's own that is written that way is theirs.
    const own = rows({ engine: [...engine, { name: "Hands", description: "Ours", source: "command" }] })
    expect(send("/Hands up", "normal", own)).toEqual({ kind: "pass" })
    expect(send("/hands open Notes", "normal", own)).toMatchObject({ kind: "run", row: { id: "vxs.computer" } })
  })

  test("a command that takes no words runs alone and keeps the draft with them", () => {
    expect(send(" /compact ")).toMatchObject({ kind: "run", row: { id: "session.compact" }, text: "" })
    expect(send("/compact now")).toEqual({ kind: "stays", trigger: "compact", why: "text" })
  })

  test("the engine's commands, workflows and the user's go as today", () => {
    for (const text of ["/review main", "/init", "/workflow nightly"]) expect(send(text)).toEqual({ kind: "pass" })
    const list = rows({ engine: [...engine, { name: "plan", description: "Ours", source: "command" }] })
    expect(send("/plan the week", "normal", list)).toEqual({ kind: "pass" })
  })

  test("a command that is not in the menu now sends nothing", () => {
    const list = rows({ options: appOptions.filter((item) => item.id !== "vxs.computer") })
    for (const text of ["/hands", "/computer open Notes"])
      expect(send(text, "normal", list)).toEqual({ kind: "stays", trigger: "hands", why: "absent" })
  })

  test("a user's own /hands leaves Vector's row the name /computer", () => {
    const list = rows({ engine: [...engine, { name: "hands", description: "Ours", source: "command" }] })
    expect(send("/hands x", "normal", list)).toEqual({ kind: "pass" })
    expect(send("/computer x", "normal", list)).toMatchObject({ kind: "run", row: { id: "vxs.computer" }, text: "x" })
  })

  test("a user's own /computer keeps its name", () => {
    const list = rows({ engine: [...engine, { name: "computer", description: "Ours", source: "command" }] })
    expect(send("/computer x", "normal", list)).toEqual({ kind: "pass" })
    expect(send("/hands x", "normal", list)).toMatchObject({ kind: "run", row: { id: "vxs.computer" } })
  })
})

test("the palette draws a command's own glyph", () => {
  expect(paletteGlyph("vxs.computer")).toBe("hands")
  expect(paletteGlyph("vector.preview.open")).toBe("window")
  expect(paletteGlyph("panels.open.preview")).toBe("window")
  expect(paletteGlyph("session.compact")).toBeUndefined()
  expect(paletteGlyph("nothing")).toBeUndefined()
})

describe("releadPrompt", () => {
  const text = (content: string, start = 0) => ({ type: "text" as const, content, start, end: start + content.length })
  const image = { type: "image" as const, id: "i", filename: "a.png", mime: "image/png", dataUrl: "data:" }
  const pill = `@${Hands.MENTION}`
  const words = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")
  /** Every part says where it really stands. */
  const placed = (prompt: Prompt) =>
    prompt.every((part) => part.type === "image" || words(prompt).slice(part.start, part.end) === part.content)

  test("/computer turns into a pill before the words", () => {
    const stripped = releadPrompt([text("/computer open Xcode\nand run"), image], { strip: true })
    const draft = releadPrompt(stripped, { lead: "hands" })
    expect(draft.map((part) => part.type)).toEqual(["computer", "text", "image"])
    expect(words(draft)).toBe(`${pill} open Xcode\nand run`)
    expect(placed(draft)).toBe(true)
  })

  test("a second pill is never added", () => {
    const once = releadPrompt([text("open Notes")], { lead: "hands" })
    expect(releadPrompt(once, { lead: "hands" })).toEqual(once)
  })

  test("mentions after the command keep their place in the words", () => {
    const file = { type: "file" as const, path: "a.ts", content: "@a.ts", start: 6, end: 11 }
    const draft = releadPrompt([text("/plan "), file, text(" better", 11)], { strip: true })
    expect(draft.map((part) => part.type)).toEqual(["file", "text"])
    expect(words(draft)).toBe("@a.ts better")
    expect(placed(draft)).toBe(true)
  })

  test("a command alone leaves an empty draft and its attachments", () => {
    expect(releadPrompt([text("/plan"), image], { strip: true })).toEqual([text(""), image])
    // A row picked before anything is typed after the slash.
    expect(releadPrompt([text("/"), image], { strip: true })).toEqual([text(""), image])
  })

  test("a command goes before what is written", () => {
    const draft = releadPrompt([text("staged only")], { lead: "/vectorscope " })
    expect(draft).toEqual([text("/vectorscope staged only")])
  })
})
