import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  terminal,
  test,
  waitForReply,
} from "../helpers"
import { allText, openSessionID, sessionMessages, token, toolNames } from "./support"

// Feature 37, Plan mode: the composer's Mode menu sends a request to the plan agent, which may read and plan but not
// change the project's files (its plan under .vector/plans aside); Manual sends the same request to the agent that
// edits. Plan mode lasts for the page only.

/** Picks a mode from the composer's Mode menu and checks the menu's button now names it. */
async function pickMode(page: Page, mode: "Manual" | "Plan" | "Full access") {
  const trigger = page.locator('[data-action="prompt-mode"]')
  await trigger.click()
  const name = new RegExp(`^${mode}`)
  await page
    .getByRole("group", { name: "Mode" })
    .getByRole("button", { name })
    .or(page.getByRole("menu", { name: "Mode", exact: true }).getByRole("menuitemradio", { name }))
    .click()
  await expect(trigger).toHaveText(mode)
}

/** The agent the engine recorded for each prompt the session holds, oldest first. */
async function promptAgents(id: string) {
  return (await sessionMessages(id))
    .filter((message) => message.info.role === "user")
    .map((message) => message.info.agent)
}

/** The state the engine recorded for each call of `tool` in the session, oldest first. */
async function toolStates(id: string, tool: string) {
  return (await sessionMessages(id)).flatMap((message) =>
    message.parts.filter((part) => part.type === "tool" && part.tool === tool).map((part) => part.state),
  )
}

test.describe("Plan mode", () => {
  test.describe("the old design", () => {
    test.use({ design: "old" })

    test("the plan agent refuses a file edit that Manual then makes, and may write its own plan file", async ({
      page,
      model,
    }) => {
      const project = await newProject("plan-mode")
      const planned = token("planned")
      const plan = token("plan-file")
      const manual = token("manual")
      const blocked = path.join(project, "blocked.txt")
      const planFile = path.join(project, ".vector", "plans", "feature.md")
      await model.queue(
        { match: planned, tools: [{ name: "write", input: { filePath: blocked, content: "blocked\n" } }] },
        { match: planned, text: "Planned without writing." },
        {
          match: plan,
          tools: [{ name: "write", input: { filePath: planFile, content: "# Plan\n\n1. Add blocked.txt\n" } }],
        },
        { match: plan, text: "Plan saved." },
        { match: manual, tools: [{ name: "write", input: { filePath: blocked, content: "written\n" } }] },
        { match: manual, text: "Wrote blocked.txt." },
      )
      await openProject(page, project)
      await newSession(page)
      await pickMode(page, "Plan")

      await sendPrompt(page, `Create blocked.txt ${planned}`)
      await waitForReply(page, "Planned without writing.")
      expect(existsSync(blocked), "Plan mode let the agent write blocked.txt").toBe(false)
      const id = await openSessionID(page)
      expect((await toolStates(id, "write"))[0]?.status).toBe("error")
      // The request reached the model as the plan agent's, with its read-only reminder.
      const first = (await model.chats())[0]
      expect(allText(first)).toContain("Plan mode ACTIVE")

      await sendPrompt(page, `Write the plan down ${plan}`)
      await waitForReply(page, "Plan saved.")
      // A later message in the same planning stretch points back to that reminder.
      const second = (await model.chats()).find((hit) => lastUserText(hit.body).includes(plan))!
      expect(lastUserText(second.body)).toContain("Plan mode is still active")
      expect(await readFile(planFile, "utf8")).toBe("# Plan\n\n1. Add blocked.txt\n")

      await pickMode(page, "Manual")
      await sendPrompt(page, `Create blocked.txt now ${manual}`)
      await waitForReply(page, "Wrote blocked.txt.")
      expect(await readFile(blocked, "utf8")).toBe("written\n")
      const agents = await promptAgents(id)
      expect(agents.slice(0, 2)).toEqual(["plan", "plan"])
      expect(agents[2]).not.toBe("plan")
      // The Manual request's own message says planning is over; the plan reminders stay only on the earlier messages.
      const last = lastUserText((await model.chats()).at(-1)!.body)
      expect(last).toContain("Your operational mode has changed from plan to build.")
      expect(last).not.toContain("Plan mode ACTIVE")
    })
  })

  // The new design's Plan mode asks for a plan of steps, for its Plan pane: while the person plans, the engine offers
  // the agent only tools that read and plan_write, which saves the plan and a readable copy of it.
  test.describe("the new design", () => {
    test.use({ design: "new" })

    test("the plan agent has no way to edit a file that Manual then makes, and saves its plan for the person to approve", async ({
      page,
      model,
    }) => {
      const project = await newProject("plan-mode")
      const planned = token("planned")
      const plan = token("plan-steps")
      const manual = token("manual")
      const blocked = path.join(project, "blocked.txt")
      const plans = path.join(project, ".vector", "plans")
      const steps = [{ title: "Write the file", files: [{ path: "blocked.txt", isNew: true }] }]
      await model.queue(
        { match: planned, tools: [{ name: "write", input: { filePath: blocked, content: "blocked\n" } }] },
        { match: planned, text: "Planned without writing." },
        { match: plan, tools: [{ name: "plan_write", input: { title: "Add blocked.txt", steps } }] },
        { match: plan, text: "Plan saved." },
        { match: manual, tools: [{ name: "write", input: { filePath: blocked, content: "written\n" } }] },
        { match: manual, text: "Wrote blocked.txt." },
      )
      await openProject(page, project)
      await newSession(page)
      await pickMode(page, "Plan")

      await sendPrompt(page, `Create blocked.txt ${planned}`)
      await waitForReply(page, "Planned without writing.")
      expect(existsSync(blocked), "Plan mode let the agent write blocked.txt").toBe(false)
      const id = await openSessionID(page)
      expect((await toolStates(id, "write")).map((state) => state?.status)).not.toContain("completed")
      // The request reached the model as the plan agent's, with its read-only reminder and no tool that writes files;
      // the call it made all the same was answered with that.
      const [first, answered] = await model.chats()
      expect(allText(first)).toContain("Plan mode ACTIVE")
      expect(toolNames(first)).toContain("plan_write")
      expect(toolNames(first)).toContain("read")
      expect(toolNames(first).filter((name) => ["write", "edit", "apply_patch"].includes(name))).toEqual([])
      expect(allText(answered)).toContain("The write tool is not offered for this request.")

      const ready = page.getByRole("region", { name: "Plan ready", exact: true })
      await expect(ready).toHaveCount(0)
      await sendPrompt(page, `Write the plan down ${plan}`)
      await waitForReply(page, "Plan saved.")
      // A later message in the same planning stretch points back to that reminder.
      const second = (await model.chats()).find((hit) => lastUserText(hit.body).includes(plan))!
      expect(lastUserText(second.body)).toContain("Plan mode is still active")
      expect((await toolStates(id, "plan_write")).map((state) => state?.status)).toEqual(["completed"])
      // The plan waits for the person, and its copy is the only file the planning made.
      await expect(ready).toBeVisible()
      const copies = (await readdir(plans)).filter((name) => name.endsWith(".md"))
      expect(copies).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}-add-blocked-txt\.md$/)])
      const copy = await readFile(path.join(plans, copies[0]), "utf8")
      expect(copy).toContain("# Add blocked.txt\n")
      expect(copy).toContain("1. **Write the file**")
      expect(copy).toContain("`blocked.txt` (new)")
      expect(existsSync(blocked), "saving the plan wrote blocked.txt").toBe(false)

      await pickMode(page, "Manual")
      await sendPrompt(page, `Create blocked.txt now ${manual}`)
      await waitForReply(page, "Wrote blocked.txt.")
      expect(await readFile(blocked, "utf8")).toBe("written\n")
      const agents = await promptAgents(id)
      expect(agents.slice(0, 2)).toEqual(["plan", "plan"])
      expect(agents[2]).not.toBe("plan")
      // The Manual request's own message says planning is over; the plan reminders stay only on the earlier messages.
      const last = lastUserText((await model.chats()).at(-1)!.body)
      expect(last).toContain("Your operational mode has changed from plan to build.")
      expect(last).not.toContain("Plan mode ACTIVE")
    })
  })

  test("the plan agent's shell commands do not change files either", async ({ page, model }) => {
    const project = await newProject("plan-mode-shell")
    const ask = token("plan-shell")
    const file = path.join(project, "from-shell.txt")
    await model.queue(
      {
        match: ask,
        tools: [
          { name: "bash", input: { command: "echo planned > from-shell.txt", description: "Write from-shell.txt" } },
        ],
      },
      { match: ask, text: "Shell step done." },
    )
    await openProject(page, project)
    await newSession(page)
    await pickMode(page, "Plan")
    await sendPrompt(page, `Plan it, then write from-shell.txt ${ask}`)
    await waitForReply(page, "Shell step done.")
    // Plan mode reads "Plan and explain only — no file changes" in the Mode menu.
    expect(existsSync(file), "a shell command in Plan mode wrote from-shell.txt").toBe(false)
  })

  test("Plan mode keeps ! from opening the shell, and a reload starts in Manual again", async ({ page }) => {
    const project = await newProject("plan-mode-keys")
    await openProject(page, project)
    await newSession(page)
    const trigger = page.locator('[data-action="prompt-mode"]')
    await expect(trigger).toHaveText("Manual")

    // In Manual, "!" at the start of an empty composer turns it into the shell.
    await composer(page).click()
    await page.keyboard.type("!")
    await expect(terminal(page)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(terminal(page)).toHaveCount(0)
    await expect(composer(page)).toBeVisible()

    await pickMode(page, "Plan")
    await composer(page).click()
    await page.keyboard.type("!")
    await expect(terminal(page)).toHaveCount(0)
    await expect(composer(page)).toContainText("!")
    await page.keyboard.press("Backspace")

    await page.reload()
    await expect(composer(page)).toBeVisible()
    await expect(page.locator('[data-action="prompt-mode"]')).toHaveText("Manual")
  })
})
