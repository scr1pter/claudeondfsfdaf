import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  expect,
  harness,
  newProject,
  openProject,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { allText, engineJSON, enterSession, openStatus, token, toolNames } from "./support"

// Feature 50, plugins from config: the `plugin` key of the user's config names plugin files (here file:// URLs) the
// engine loads at start. A legacy plugin is a module whose exports are functions returning hooks; its `tool` hook adds
// tools the model can call. The session header's Status popover would list the configured plugins (see the bug below). The plugin files are
// written into the run's temporary folder, never the checkout.

const STAMP = [
  'import { writeFile } from "node:fs/promises"',
  'import path from "node:path"',
  "",
  "export default async function acceptanceStamp() {",
  "  return {",
  "    tool: {",
  "      acceptance_stamp: {",
  '        description: "Write a stamp file in the project, for the acceptance suite.",',
  '        args: { note: { type: "string", description: "What to write" } },',
  "        async execute(args, context) {",
  '          await writeFile(path.join(context.directory, "acceptance-stamp.txt"), `stamped ${args.note}\\n`)',
  "          return `stamped ${args.note}`",
  "        },",
  "      },",
  "    },",
  "  }",
  "}",
  "",
].join("\n")

const BROKEN = [
  "export default async function acceptanceBroken() {",
  '  throw new Error("acceptance plugin failed on purpose")',
  "}",
  "",
].join("\n")

const plugins = { stamp: "", broken: "" }

test.beforeAll(async () => {
  const dir = path.join(harness().root, "tmp", "mcp-plugins-config")
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, "acceptance-stamp.js"), STAMP)
  writeFileSync(path.join(dir, "acceptance-broken.js"), BROKEN)
  plugins.stamp = pathToFileURL(path.join(dir, "acceptance-stamp.js")).href
  plugins.broken = pathToFileURL(path.join(dir, "acceptance-broken.js")).href
  await restartEngine({ config: { plugin: [plugins.stamp, plugins.broken] } })
})

test.afterAll(async () => {
  await restartEngine()
})

test("a plugin from config adds a tool the model runs in the project, and the engine reports both configured plugins", async ({
  page,
  model,
}) => {
  const project = await newProject("plugin-config")
  const word = token("stamp")
  await openProject(page, project)
  await enterSession(page)

  await model.tool("acceptance_stamp", { note: word }, "Stamped the project.")
  await pickMode(page, "Full access")
  await sendPrompt(page, `Stamp the project with ${word}`)
  await waitForReply(page, "Stamped the project.")
  const [ask, after] = await model.chats()
  expect(toolNames(ask)).toContain("acceptance_stamp")
  expect(allText(after)).toContain(`stamped ${word}`)
  // The plugin's code ran in the project's folder.
  const stamp = path.join(project, "acceptance-stamp.txt")
  expect(existsSync(stamp)).toBe(true)
  expect(readFileSync(stamp, "utf8")).toBe(`stamped ${word}\n`)

  expect((await engineJSON<{ plugin?: unknown[] }>("/config", project)).plugin).toEqual(
    expect.arrayContaining([plugins.stamp, plugins.broken]),
  )
})

// Suspected bug: the session header's Status popover (MCP, LSP and Plugins tabs) shows only when
// settings.visibility.status is on (context/settings.tsx: `visible(showStatus)` with newLayoutDesigns always true), and
// the only switch for showStatus is in the old Settings dialog (components/settings-general.tsx
// data-action="settings-show-status"). The app opens Settings v2 (settings-v2/general.tsx), which has no such switch, so
// a user can never see the popover.
// Repro: open a session, open Settings > General: no "Server status" switch; the session header has no Status button.
test("the session header's Status popover lists the configured plugins", async ({ page }) => {
  test.fail(true, "bug: Settings has no Server status switch, so the Status popover never shows")
  const project = await newProject("plugin-status")
  await openProject(page, project)
  await enterSession(page)
  const panel = await openStatus(page, /Plugins/)
  await expect(panel).toContainText("acceptance-stamp.js")
  await expect(panel).toContainText("acceptance-broken.js")
})

// Known claim extensibility#Plugin init-failure reporting: when a plugin's init throws, the engine logs it and publishes
// a session error "Failed to load plugin <spec>: <message>" (plugin/index.ts publishPluginError), but the app never
// shows it, so the user is never told.
// Repro: put a plugin whose default export throws in the `plugin` config, start the engine and open a project: the
// engine log says "failed to load plugin", the app shows nothing, and the plugin's tools are silently missing.
test("a configured plugin that fails to start is reported to the user", async ({ page, model }) => {
  test.fail(true, "bug: the app never says that a plugin whose init throws failed to load")
  const project = await newProject("plugin-broken")
  await openProject(page, project)
  await enterSession(page)
  await model.text("Nothing to stamp.")
  await sendPrompt(page, "Is every plugin loaded?")
  await waitForReply(page, "Nothing to stamp.")
  // The engine knows it failed.
  const log = readFileSync(path.join(harness().logs, "engine.log"), "utf8")
  expect(log).toMatch(/failed to load plugin[^\n]*acceptance-broken\.js/)
  // The user should too.
  await expect(page.getByText(/acceptance-broken/).filter({ visible: true }).first()).toBeVisible()
})
