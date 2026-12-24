import {
  composer,
  expect,
  harness,
  lastUserText,
  newSession,
  openProject,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"

test("a prompt in the opened project gets the scripted reply", async ({ page, model }) => {
  await model.text("Pong from the scripted model.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Say pong")
  await waitForReply(page, "Pong from the scripted model.")

  const chats = await model.chats()
  expect(chats.map((hit) => hit.source)).toEqual(["queue"])
  expect(lastUserText(chats[0].body)).toContain("Say pong")
})

// Every other test waits until the engine has read the repository (openProject). This one must not, or a first message
// lost in that moment would go unseen.
test("a message typed the moment the repository opens is sent once, to that repository", async ({ page, model }) => {
  await model.text("Pong from the scripted model.")
  await openProject(page, undefined, { settle: false })
  await newSession(page)
  await composer(page).click()
  await page.keyboard.type("Say pong at once")
  await page.keyboard.press("Enter")
  await waitForReply(page, "Pong from the scripted model.")

  await expect(page.locator('[data-component="user-message"]')).toHaveCount(1)
  await expect(page.locator('[data-component="user-message"]')).toContainText("Say pong at once")
  const sent = (await model.chats()).map((hit) => lastUserText(hit.body)).filter((text) => text.includes("Say pong"))
  expect(sent).toHaveLength(1)
  const session = await fetch(`${harness().engine}/session/${new URL(page.url()).pathname.split("/").at(-1)}`)
  expect(((await session.json()) as { directory: string }).directory).toBe(harness().project)
})
