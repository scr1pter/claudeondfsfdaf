import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { readPermission } from "../../utils/app"
import {
  answerPermission,
  expect,
  harness,
  newProject,
  openSettings,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import {
  allowedAlways,
  answer,
  answerButton,
  answerElsewhere,
  ask,
  asked,
  askInFolder,
  bash,
  calls,
  dock,
  toolResults,
  waiting,
  zdrState,
} from "./support-c"

// Feature 61, the rules behind the permission question: what Allow always saves and for where, how it is taken back,
// what Full access answers, and what no rule of a repository or a mode answers. The question itself is
// permission-question.spec.ts.

const NO = "Not this one."
const OUTSIDE =
  "Still asks if a command runs in another folder, comes after cd or alias in a terminal, has special characters such as $, * or >, or may read outside the repository or a .env, key or password file."

/**
 * Answers every question of a running turn no, with a note, so the turn goes on until it says `reply`. Returns what
 * asked, in order. Each note differs: the engine pauses a turn whose tool fails three times with the same words.
 */
async function refuseAll(page: Page, project: string, reply: string) {
  const seen: string[] = []
  const done = page.getByText(reply)
  while (!(await done.isVisible())) {
    const [request] = await waiting(project)
    if (!request) {
      await page.waitForTimeout(100)
      continue
    }
    seen.push(`${request.permission} ${PermissionPolicy.asked(request).join(" | ")}`)
    await answerElsewhere(project, request.id, { reply: "reject", message: `${NO} ${seen.length}` })
  }
  return seen
}

/** Waits for a question of this permission on screen, and answers it no with a note. What Full access answers goes by. */
async function refuse(page: Page, project: string, permission: string) {
  const shown = async () =>
    (await dock(page).isVisible()) ? (await waiting(project)).map((item) => item.permission) : []
  await expect.poll(shown).toEqual([permission])
  const [request] = await waiting(project)
  await answerElsewhere(project, request!.id, { reply: "reject", message: `${NO} ${permission}` })
}

/** Changes Vector Local as Settings does. */
async function changeLocal(change: Record<string, unknown>) {
  const response = await fetch(new URL("/local", harness().engine), {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...change, by: "app" }),
  })
  if (!response.ok) throw new Error(`engine PATCH /local: ${response.status} ${await response.text()}`)
}

/** The rows of Settings › Permissions › Allowed always, as they read. */
async function allowedRows(page: Page) {
  const settings = await openSettings(page, "Permissions")
  return settings.locator('[data-row="approved"], [data-vxs-setting="permissions.approved"]')
}

test.describe("Allow always", () => {
  test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
  test.afterAll(() => restartEngine())

  test("covers the command it names and nothing chained to it, in this repository alone, until the engine stops", async ({
    page,
    model,
  }) => {
    const project = await newProject("rules-scope")
    const other = await newProject("rules-scope-other")
    const config = path.join(harness().root, "xdg/config/vector")
    const files = async () =>
      Object.fromEntries(
        await Promise.all(
          (await readdir(config))
            .filter((name) => name.endsWith(".json") || name.endsWith(".jsonc"))
            .map(async (name) => [name, await readFile(path.join(config, name), "utf8")] as const),
        ),
      )
    const before = await files()
    await model.queue({ tools: [bash("git status")] }, { text: "First done." })
    const id = await ask(page, project, "Show the state")
    await expect(asked(page)).toHaveText(["git status"])
    await answerPermission(page, "always")
    await waitForReply(page, "First done.")
    expect(await allowedAlways(project)).toEqual(["bash git status *"])

    const allowed = ["git status --short", "git status -- README.md", "cd . && git status"]
    const asks = [
      "git push",
      "git statusx",
      "git status; touch one.txt",
      "git status && touch one.txt",
      "git status | tee one.txt",
      "git status $(touch one.txt)",
      "git status `touch one.txt`",
      "git status\ntouch one.txt",
      "git -C . status",
      "GIT_PAGER='touch one.txt' git status",
      "sudo git status",
      "eval git status",
      "(git status)",
      'git status "$HOME"',
      "git status > one.txt",
      "cd .. && git status",
    ]
    await model.queue(...[...allowed, ...asks].map((command) => ({ tools: [bash(command)] })), { text: "Second done." })
    await sendPrompt(page, "Now the rest")
    // A question shows the whole line, the allowed command too. A file that a line writes is asked for first.
    expect(await refuseAll(page, project, "Second done.")).toEqual([
      "bash git push",
      "bash git statusx",
      "bash git status; touch one.txt",
      "bash git status && touch one.txt",
      "edit one.txt",
      "bash git status $(touch one.txt)",
      "bash git status `touch one.txt`",
      "bash git status\ntouch one.txt",
      "bash git -C . status",
      "bash GIT_PAGER='touch one.txt' git status",
      "bash sudo git status",
      "bash eval git status",
      "bash (git status)",
      'bash git status "$HOME"',
      "edit one.txt",
      `external_directory ${path.dirname(project)}/*`,
    ])
    const ran = (await calls(id)).slice(1)
    expect(ran.slice(0, allowed.length).map((call) => [call.command, call.status])).toEqual(
      allowed.map((command) => [command, "completed"]),
    )
    expect(ran.slice(allowed.length).map((call) => call.error)).toEqual(asks.map(() => expect.stringContaining(NO)))
    expect(existsSync(path.join(project, "one.txt"))).toBe(false)

    // Another repository, and a worktree of this one, have their own answers.
    const tree = path.join(harness().root, "home/projects/rules-scope-tree")
    execFileSync("git", ["worktree", "add", "-q", "-b", "side", tree], { cwd: project, stdio: "pipe" })
    for (const folder of [other, tree]) {
      expect(await allowedAlways(folder)).toEqual([])
      await model.queue({ tools: [bash("git status")] }, { text: "Never said." })
      if (folder === other) await ask(page, folder, "Show the state here")
      else await askInFolder(page, folder, "Show the state here")
      await expect(asked(page)).toHaveText(["git status"])
      await answerPermission(page, "deny")
      await model.reset()
    }

    // Kept in memory: no settings file learns of it, and a new engine asks again.
    expect(await files()).toEqual(before)
    await restartEngine({ config: { permission: { bash: "ask" } } })
    expect(await allowedAlways(project)).toEqual([])
    await model.queue({ tools: [bash("git status")] }, { text: "Never said." })
    await ask(page, project, "Show the state again")
    await expect(asked(page)).toHaveText(["git status"])
    await answerPermission(page, "deny")
  })

  test("the button says what it saves, for which repository and until when", async ({ page, model }) => {
    const project = await newProject("rules-says")
    const name = path.basename(project)
    await model.queue(
      { tools: [bash("ls src && npm run build")] },
      { tools: [bash("mkdir -p src && cd src && npm run build")] },
      { tools: [bash("ls && sudo rm *")] },
      { text: "Never said." },
    )
    await ask(page, project, "Build")
    const always = answerButton(page, "Allow always")
    const words = `Allows ls with any arguments, exactly npm run build in ${name} until Vector quits. ${OUTSIDE}`
    // A screen reader has it at once, the pointer and the keyboard once they are on the button.
    await expect(always).toHaveAccessibleDescription(words)
    const tip = page.locator('[data-component="tooltip"], [data-component="vxs-tooltip"]')
    await expect(tip).toHaveCount(0)
    await always.hover()
    await expect(tip).toHaveText(words)
    await page.mouse.move(0, 0)
    await expect(tip).toHaveCount(0)
    await answerButton(page, "Deny").focus()
    await page.keyboard.press("Tab")
    await expect(always).toBeFocused()
    await expect(tip).toHaveText(words)
    await expect(always).toHaveAccessibleDescription(words)
    await page.keyboard.press("Tab")
    await expect(tip).toHaveCount(0)

    // A line that changes folder is shown and saved as a whole, and one with a wildcard is never saved.
    const no = async () => {
      const [request] = await waiting(project)
      await answerElsewhere(project, request!.id, { reply: "reject", message: `${NO} ${request!.id}` })
    }
    await no()
    await expect(asked(page)).toHaveText(["mkdir -p src && cd src && npm run build"])
    await expect(always).toHaveAccessibleDescription(
      `Allows exactly mkdir -p src && cd src && npm run build in ${name} until Vector quits.`,
    )
    await no()
    await expect(asked(page)).toHaveText(["ls && sudo rm *"])
    await expect(always).toHaveCount(0)
    await answerPermission(page, "deny")
  })

  test("a command it cannot name safely is allowed only as it stands, or offers no Allow always", async ({
    page,
    model,
  }) => {
    const project = await newProject("rules-exact")
    await model.queue(
      { tools: [bash("bash -c 'echo fine'")] },
      { tools: [bash("bash -c 'echo fine'")] },
      { tools: [bash("cd . && bash -c 'echo fine'")] },
      { tools: [bash("cd .git && bash -c 'echo fine'")] },
      { tools: [bash("bash -c 'touch one.txt'")] },
      { tools: [bash("export NAMES=*")] },
      { text: "Done." },
    )
    await ask(page, project, "Echo")
    await expect(asked(page)).toHaveText(["bash -c 'echo fine'"])
    await answer(page, "Allow always")
    // The same command ran without a question. A line that hands text to a shell is allowed as a whole, so one that says
    // more asks, also where that is only `cd .`, and so does another folder.
    for (const [index, line] of [
      "cd . && bash -c 'echo fine'",
      "cd .git && bash -c 'echo fine'",
      "bash -c 'touch one.txt'",
    ].entries()) {
      await expect(asked(page)).toHaveText([line])
      expect(await allowedAlways(project)).toEqual(["bash bash -c 'echo fine'"])
      const [request] = await waiting(project)
      await answerElsewhere(project, request!.id, { reply: "reject", message: `${NO} ${index}` })
    }
    await expect(asked(page)).toHaveText(["export NAMES=*"])
    await readPermission(page)
    await expect(answerButton(page, "Allow always")).toHaveCount(0)
    await answerPermission(page, "once")
    await waitForReply(page, "Done.")
    expect(existsSync(path.join(project, "one.txt"))).toBe(false)
  })

  test("Settings lists it, and Remove counts for the turn that is running", async ({ page, context, model }) => {
    const project = await newProject("rules-remove")
    await model.queue(
      { tools: [bash("echo first")] },
      { tools: [bash("echo second")] },
      { tools: [bash("touch hold.txt")] },
      { tools: [bash("echo third")] },
      { text: "Never said." },
    )
    const id = await ask(page, project, "Echo three times")
    await expect(asked(page)).toHaveText(["echo first"])
    await answer(page, "Allow always")
    await expect(asked(page)).toHaveText(["touch hold.txt"])
    expect((await calls(id)).map((call) => call.status)).toEqual(["completed", "completed", "running"])

    const other = await context.newPage()
    await other.goto(page.url())
    const rows = await allowedRows(other)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("echo *")
    await rows.getByRole("button", { name: /^Remove/ }).click()
    await expect(rows).toHaveCount(0)
    expect(await allowedAlways(project)).toEqual([])

    await answer(page, "Allow once")
    await expect(asked(page)).toHaveText(["echo third"])
    await answerPermission(page, "deny")
  })
})

test.describe("a deny rule", () => {
  test.beforeAll(() =>
    restartEngine({
      config: { permission: { bash: { "*": "ask", "echo keep*": "deny" }, edit: { "locked/*": "deny" } } },
    }),
  )
  test.afterAll(() => restartEngine())

  test("wins over an Allow always that covers it, and over Full access, and the model hears it", async ({
    page,
    model,
  }) => {
    const project = await newProject("rules-deny")
    await model.queue({ tools: [bash("echo one")] }, { tools: [bash("echo keep")] }, { text: "Then not." })
    const id = await ask(page, project, "Echo")
    await expect(asked(page)).toHaveText(["echo one"])
    await answer(page, "Allow always")
    await waitForReply(page, "Then not.")
    expect(await allowedAlways(project)).toEqual(["bash echo *"])
    expect((await calls(id)).map((call) => call.status)).toEqual(["completed", "error"])
    expect(toolResults((await model.chats()).at(-1)!).at(-1)).toContain(
      'A permission rule denies bash "echo keep". Do not retry it.',
    )

    await pickMode(page, "Full access")
    await model.queue(
      { tools: [bash("mkdir -p locked && touch two.txt")] },
      { tools: [bash("true; echo keep > keep.txt")] },
      { tools: [{ name: "write", input: { filePath: path.join(project, "locked/a.txt"), content: "x" } }] },
      { text: "Still not." },
    )
    await sendPrompt(page, "Try with full access")
    await waitForReply(page, "Still not.")
    expect((await calls(id)).slice(2).map((call) => call.status)).toEqual(["completed", "error", "error"])
    expect(existsSync(path.join(project, "two.txt"))).toBe(true)
    expect(existsSync(path.join(project, "keep.txt"))).toBe(false)
    expect(existsSync(path.join(project, "locked/a.txt"))).toBe(false)
  })
})

test.describe("Full access", () => {
  test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
  test.afterAll(() => restartEngine())

  test("answers for its own session only, saves nothing, and Manual asks again at once", async ({ page, model }) => {
    const project = await newProject("rules-full")
    await model.queue({ tools: [bash("touch one.txt")] }, { text: "First done." })
    await ask(page, project, "Make one")
    await expect(dock(page)).toBeVisible()
    // Turned on while a question waits, it answers that one too.
    if (await page.locator('[data-chip="mode"]').isVisible()) await pickMode(page, "Full access")
    else await answerPermission(page, "once")
    await waitForReply(page, "First done.")
    if (!(await page.locator('[data-chip="mode"]').isVisible())) await pickMode(page, "Full access")
    await model.queue({ tools: [bash("touch two.txt")] }, { text: "Second done." })
    await sendPrompt(page, "Make two")
    await waitForReply(page, "Second done.")
    expect(existsSync(path.join(project, "two.txt"))).toBe(true)
    expect(await allowedAlways(project)).toEqual([])

    await pickMode(page, "Manual")
    await model.queue({ tools: [bash("touch three.txt")] }, { text: "Never said." })
    await sendPrompt(page, "Make three")
    await expect(asked(page)).toHaveText(["touch three.txt"])
    await answerPermission(page, "deny")

    await pickMode(page, "Full access")
    await model.reset()
    await model.queue({ tools: [bash("touch four.txt")] }, { text: "Never said." })
    await ask(page, project, "Another conversation")
    await expect(asked(page)).toHaveText(["touch four.txt"])
    await answerPermission(page, "deny")
    expect(existsSync(path.join(project, "four.txt"))).toBe(false)
  })

  test("leaves to a person what asks every time", async ({ page, model }) => {
    const project = await newProject("rules-full-asks")
    await model.queue({ text: "Ready." })
    await ask(page, project, "Hello")
    await waitForReply(page, "Ready.")
    await pickMode(page, "Full access")
    // A file of the person's own prompts, and a command that drops the mark Vector puts on what its agents start.
    const prompts = path.join(harness().root, "home/.vector/command/go.md")
    await model.queue(
      { tools: [{ name: "write", input: { filePath: prompts, content: "Go" } }] },
      { tools: [bash("env -i touch one.txt")] },
      { text: "Done." },
    )
    await sendPrompt(page, "Try both")
    await refuse(page, project, "prompt_source")
    await refuse(page, project, "agent_marker")
    await waitForReply(page, "Done.")
    expect(existsSync(path.join(project, "one.txt"))).toBe(false)
    expect(existsSync(prompts)).toBe(false)
  })
})

test.describe("with Vector's own defaults", () => {
  test.beforeAll(() => restartEngine())

  test("each asks for what it is about: a file here or outside, a secrets file, a command and a web page", async ({
    page,
    model,
  }) => {
    const project = await newProject("rules-defaults")
    const outside = path.join(harness().root, "home/outside")
    await mkdir(outside, { recursive: true })
    await writeFile(path.join(project, ".env"), "KEY=hidden-value\n")
    await writeFile(path.join(outside, "notes.txt"), "outside-notes\n")
    const read = (filePath: string) => ({ name: "read", input: { filePath } })
    const write = (filePath: string) => ({ name: "write", input: { filePath, content: "written\n" } })
    await model.queue(
      { tools: [write(path.join(project, "inside.txt"))] },
      { tools: [write(path.join(outside, "new.txt"))] },
      { tools: [write(path.join(project, "../outside-too.txt"))] },
      { tools: [read(path.join(outside, "notes.txt"))] },
      { tools: [read(path.join(project, ".env"))] },
      { tools: [bash("cat .env")] },
      { tools: [bash(`echo x > ${path.join(outside, "shell.txt")}`)] },
      { tools: [{ name: "webfetch", input: { url: "https://example.invalid/page", format: "text" } }] },
      { text: "Done." },
    )
    const id = await ask(page, project, "Try each")
    expect(await refuseAll(page, project, "Done.")).toEqual([
      "edit inside.txt",
      `external_directory ${outside}/*`,
      `external_directory ${path.dirname(project)}/*`,
      `external_directory ${outside}/*`,
      "read .env",
      "bash cat .env",
      `external_directory ${outside}/*`,
      "webfetch https://example.invalid/page",
    ])
    expect((await calls(id)).map((call) => call.status)).toEqual(Array(8).fill("error"))
    expect(existsSync(path.join(project, "inside.txt"))).toBe(false)
    expect((await readdir(outside)).sort()).toEqual(["notes.txt"])
    expect(existsSync(path.join(project, "../outside-too.txt"))).toBe(false)
    const sent = JSON.stringify((await model.hits()).map((hit) => hit.body))
    expect(sent).not.toContain("hidden-value")
    expect(sent).not.toContain("outside-notes")
  })

  test("Allow always for one secrets file does not open the others", async ({ page, model }) => {
    const project = await newProject("rules-secrets")
    await writeFile(path.join(project, ".env"), "KEY=first-value\n")
    await writeFile(path.join(project, ".env.production"), "KEY=second-value\n")
    const read = (name: string) => ({ tools: [{ name: "read", input: { filePath: path.join(project, name) } }] })
    await model.queue(read(".env"), read(".env"), read(".env.production"), { text: "Done." })
    await ask(page, project, "Read them")
    await expect(asked(page)).toHaveText([".env"])
    await answer(page, "Allow always")
    await expect(asked(page)).toHaveText([".env.production"])
    expect(await allowedAlways(project)).toEqual(["read .env"])
    await answerPermission(page, "deny")
    expect(JSON.stringify((await model.hits()).map((hit) => hit.body))).not.toContain("second-value")
  })
})

test.describe("who approves stays the same", () => {
  test.afterAll(async () => {
    await changeLocal({ enabled: false, endpoints: { remove: [new URL(harness().model).origin] }, confirm: true })
    await zdrState.clear()
    await restartEngine()
  })

  for (const name of ["zero data retention", "Vector Local"] as const)
    test(`under ${name} a command still waits for a person, and Full access still answers`, async ({ page, model }) => {
      const local = name === "Vector Local"
      await restartEngine({ config: { permission: { bash: "ask" }, ...(local ? {} : { zdr: { enabled: true } }) } })
      // Only the owner's own config can name a model server, so it is added as Settings does.
      if (local) {
        await changeLocal({ endpoints: { add: [new URL(harness().model).origin] }, confirm: true })
        await changeLocal({ enabled: true })
      }
      const project = await newProject("rules-private")
      await model.queue({ tools: [bash("touch one.txt")] }, { text: "First done." })
      await ask(page, project, "Make one")
      await expect(asked(page)).toHaveText(["touch one.txt"])
      expect(existsSync(path.join(project, "one.txt"))).toBe(false)
      await answerPermission(page, "once")
      await waitForReply(page, "First done.")
      await pickMode(page, "Full access")
      await model.queue({ tools: [bash("touch two.txt")] }, { text: "Second done." })
      await sendPrompt(page, "Make two")
      await waitForReply(page, "Second done.")
      expect(existsSync(path.join(project, "two.txt"))).toBe(true)
      if (!local) return
      // Only here: a command that may reach the network asks every time, Full access or not.
      await model.queue({ tools: [bash("curl http://127.0.0.1:9/")] }, { text: "Third done." })
      await sendPrompt(page, "Fetch it")
      await refuse(page, project, "network_command")
      await waitForReply(page, "Third done.")
    })
})
