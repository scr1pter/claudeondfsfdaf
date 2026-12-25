import path from "node:path"
import type { Request } from "@playwright/test"
import {
  expect,
  harness,
  newProject,
  newSession,
  openProject,
  pickMode,
  openSettings,
  sendPrompt,
  setSwitch,
  settingsRow,
  test,
  waitForReply,
} from "../helpers"
import { JUDGE_BRIEF, judgeHits } from "./support"

// Second opinion (feature 41) is a Vector Codium perk: Settings > General offers it under LLM-as-a-judge only while
// vectordev.ai says the signed-in account's plan includes it (platform.vectorAccount.codium, which only the desktop
// app's Vector account provides). This web build has no Vector account, so the row is never offered and the composer
// never sends `secondOpinion`; the judge then runs on the worker's own model. The cross-lab judge choice itself needs a
// Codium plan and its catalog from vectordev.ai, which no loopback fake here provides (see the report).

test("signed out, Second opinion is not offered and the judge stays on the worker's model", async ({ page, model }) => {
  const project = await newProject("second-opinion")
  // Thorough work, which the judge's default scope ("Large tasks") checks.
  const ask = "Be thorough: add a helper to util.ts that doubles a number"
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "write",
          input: { filePath: path.join(project, "util.ts"), content: "export const double = (n: number) => n * 2\n" },
        },
      ],
    },
    { match: ask, text: "Added the helper." },
    { match: JUDGE_BRIEF, text: "VERDICT: PASS" },
  )
  await openProject(page, project)
  const settings = await openSettings(page, "General")
  await setSwitch(settings, "LLM-as-a-judge", true)
  await expect(settingsRow(settings, "Tasks the judge checks")).toBeVisible()
  await expect(settingsRow(settings, "Second opinion")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()

  const bodies: Record<string, unknown>[] = []
  page.on("request", (request: Request) => {
    if (
      request.method() === "POST" &&
      request.url().startsWith(harness().engine) &&
      /\/prompt_async/.test(request.url())
    )
      bodies.push(request.postDataJSON())
  })
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Added the helper.")
  expect(bodies).toHaveLength(1)
  expect(bodies[0].judge).toBe("thorough")
  expect(bodies[0]).not.toHaveProperty("secondOpinion")
  const judges = await judgeHits(model)
  expect(judges).toHaveLength(1)
  expect(judges[0].body.model).toBe("test-model")
})
