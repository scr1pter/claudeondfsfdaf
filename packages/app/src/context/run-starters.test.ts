import { expect, test } from "bun:test"
import path from "node:path"
import ts from "typescript"

/*
 * Everything in the window that starts or continues a run, and who tells the engine the conversation's mode first.
 *
 * A conversation the engine holds no mode for (from an older version, an automation, `vector run`) runs edits and
 * commands without a question, whatever its message box says. So whoever starts work in one calls `settle` first
 * (context/permission.tsx, context/settle-mode.ts) and starts nothing when that gives false. This test reads the
 * engine's routes and the app's source. When it fails for a route or a caller you added, decide which it is and write
 * it into the lists below. What the desktop's main process starts (automations, parallel agents, swarms) follows rules
 * of its own and is not looked up here.
 */

/** The check finds the settling itself: awaited, before the call, and nothing goes on when it gives false. */
const SETTLES = "settles"
/** Starts whatever it is told to: the functions that use it are looked up too, and each of them has its own line. */
const CALLER = "its callers settle"
/** A run that waits for an answer has its mode, or works without one, and then the message box says Full access. */
const ANSWER = "answers a run that is already going"
const RUNNING = "reaches only what is already running"
/** Sent into a session Vector made for itself, which has no message box and may change nothing. */
const OWN = "runs in a hidden session of its own, without the right to change anything"
/** The paired phone's page: the desktop starts its conversations in Manual and sees to it before each message. */
const PHONE = "the desktop settles it (desktop/src/main/remote-routes.ts)"

/** The engine's calls that start or continue a run in a person's conversation. The app's uses of each are listed. */
const STARTS = [
  "session.prompt",
  "session.prompt_async",
  "session.command",
  "session.shell",
  "session.init",
  "session.summarize",
  "session.resumeFreeModels",
  "experimental.workflow.start",
  "experimental.workflow.resume",
  "experimental.task.resume",
  "experimental.task.message",
  "experimental.task.background",
  "experimental.session.background",
  "question.reply",
  "question.reject",
  "permission.reply",
  "permission.respond",
  "tui.submitPrompt",
  "tui.executeCommand",
  "v2.session.prompt",
  "v2.session.resumeFreeModels",
  "v2.session.compact",
  "v2.session.question.reply",
  "v2.session.question.reject",
  "v2.session.permission.reply",
]

/** `file function call` in packages/app/src, and why no edit or command runs unasked while the box says Manual. */
const CALLERS: Record<string, string> = {
  "components/budget-stop.tsx resume session.promptAsync": SETTLES,
  "components/free-models-limit.tsx resume session.resumeFreeModels": SETTLES,
  "components/prompt-input/submit.ts sendFollowupDraft session.command": CALLER,
  "components/prompt-input/submit.ts sendFollowupDraft session.promptAsync": CALLER,
  "components/prompt-input/submit.ts sendFollowupDraft session.shell": CALLER,
  "components/prompt-input/submit.ts submit sendFollowupDraft": SETTLES,
  "components/prompt-input/submit.ts submit session.command": SETTLES,
  "components/prompt-input/submit.ts submit session.shell": SETTLES,
  "context/permission.tsx respond permission.respond": ANSWER,
  "features/background-tasks/background-tasks.ts continueRequest resumeRequest": CALLER,
  "features/background-tasks/background-tasks.ts message task.message": RUNNING,
  "features/background-tasks/background-tasks.ts promoteRequest session.background": RUNNING,
  "features/background-tasks/background-tasks.ts promoteRequest task.background": RUNNING,
  "features/background-tasks/background-tasks.ts resume resumeRequest": SETTLES,
  "features/background-tasks/background-tasks.ts resumeRequest task.resume": CALLER,
  "features/background-tasks/background-tasks.ts resumeRun resumeRunRequest": SETTLES,
  "features/background-tasks/background-tasks.ts resumeRunRequest workflow.resume": CALLER,
  "features/background-tasks/computer-holder.ts decide permission.reply": ANSWER,
  "features/background-tasks/saved-workflow.ts run startRequest": SETTLES,
  "features/background-tasks/task-board-model.ts boardAgent task.background": "a field of a task, not a call",
  "features/background-tasks/workflow-model.ts startRequest workflow.start": CALLER,
  "features/connect/directory-review.tsx useDirectoryReview.reply permission.reply": ANSWER,
  "features/followup/followup-queue.tsx sendQueued sendFollowupDraft": SETTLES,
  "features/pull-requests/ai-review.ts ask session.prompt": OWN,
  "features/pull-requests/ai-review.ts runVerify session.prompt": OWN,
  "features/race/create-race.ts start workflow.start": SETTLES,
  "features/research/plan-card.tsx LegacyPlanCard.mutationFn question.reject": ANSWER,
  "features/research/plan-card.tsx LegacyPlanCard.mutationFn question.reply": ANSWER,
  "features/research/signature-plan-card.tsx SignaturePlanCard.mutationFn question.reply": ANSWER,
  "features/research/sources-tab.tsx wrapUp session.promptAsync": SETTLES,
  "features/research/use-plan-question.ts answer question.reply": ANSWER,
  "pages/session/composer/session-composer-state.ts decide permission.reply": ANSWER,
  "pages/session/composer/session-composer-state.ts decide permission.respond": ANSWER,
  "pages/session/composer/session-question-dock.tsx createQuestionDock.mutationFn question.reject": ANSWER,
  "pages/session/composer/session-question-dock.tsx createQuestionDock.mutationFn question.reply": ANSWER,
  "pages/session/session-side-panel.tsx invokeCodespaceModel.request session.prompt": OWN,
  "pages/session/session-side-panel.tsx aiComplete.request session.prompt": OWN,
  "pages/session/use-session-commands.tsx compact session.summarize":
    "writes a summary: that turn has no tools, and nothing follows it",
  "phone/remote/client.ts approve address": ANSWER,
  "phone/remote/client.ts deny address": ANSWER,
  "phone/routes/sessions.tsx load address": "reads the messages",
  "phone/routes/sessions.tsx send address": PHONE,
  "signature/screens/browser/controller.ts giveBack question.reply": ANSWER,
  "signature/screens/browser/controller.ts giveBack session.promptAsync": SETTLES,
  "signature/screens/plan/plan-actions.ts note session.prompt": "keeps a note with noReply, which starts nothing",
  "signature/screens/tasks/cards.tsx reply question.reply": ANSWER,
}

/**
 * The engine's other calls that change something. A model works for some of them, always in a hidden session that may
 * change nothing: `connect.review`, `connect.directoryReview`, `review.start`, `memory.distill.run` and
 * `experimental.projectCopy.generateName`. `review.fix.execute` runs only what the person approved in that form, and
 * `experimental.hosted.attach` leaves a note that wakes nobody. The rest are the person's own acts and settings.
 */
const OTHERS = `
  app.log auth.remove auth.set computer.pruneScreenshots config.promptTrust.approve config.trust.approve
  config.trust.revoke config.update connect.cancel connect.directoryReview connect.dismiss connect.register
  connect.review experimental.brain.importProposals experimental.brain.preview experimental.console.switchOrg
  experimental.controlPlane.moveSession experimental.hosted.attach experimental.playbooks.install
  experimental.projectCopy.generateName experimental.session.stop experimental.task.bridge.poll
  experimental.task.bridge.receipt experimental.task.bridge.register experimental.task.discard
  experimental.task.merge experimental.task.stop experimental.task.wait experimental.workflow.validate
  experimental.workspace.create experimental.workspace.remove experimental.workspace.syncList
  experimental.workspace.warp file.undo file.undoRestore file.write global.config.forget global.config.update
  global.dispose global.upgrade instance.dispose local.check local.detect local.egress.clear local.egress.report
  local.grant local.probe local.servers.add local.startup.release local.update lsp.codeAction lsp.definition
  lsp.diagnostics lsp.hover lsp.references lsp.rename lsp.symbols mcp.add mcp.auth.authenticate mcp.auth.callback
  mcp.auth.remove mcp.auth.start mcp.connect mcp.disconnect mcp.remove memory.bootstrap.prepare memory.create
  memory.distill.run memory.documents.path memory.documents.probe memory.documents.remove memory.documents.text
  memory.documents.update memory.documents.upload memory.erase memory.eraseSession memory.import memory.model.update
  memory.posting.check memory.records.update memory.remove memory.research.forget memory.research.forgetAll
  memory.research.forgetSource memory.research.keep memory.restore memory.review.resolve memory.settings.update
  memory.skills.forget memory.skills.share memory.skills.update memory.tidy memory.update memory.workflow.reset
  part.delete part.update permission.approved.forget project.initGit project.update provider.freeModels.setConsent
  provider.oauth.authorize provider.oauth.callback pty.connectToken pty.create pty.remove pty.update
  review.fix.cancel review.fix.execute review.fix.prepare review.fix.preview review.start review.stop
  reviewMemory.confirm reviewMemory.discard reviewMemory.prepare server.session.session.importArchive
  server.session.session.share server.session.session.shareFlush server.session.session.unshare session.abort
  session.create session.delete session.deleteMessage session.fork session.mode session.revert session.share
  session.shareAutomaticStop session.shareFlush session.unrevert session.unshare session.update sync.history.list
  sync.replay sync.start sync.steal tui.appendPrompt tui.clearPrompt tui.control.response tui.openHelp tui.openModels tui.openSessions
  tui.openThemes tui.publish tui.selectSession tui.showToast v2.credential.remove v2.credential.update
  v2.integration.attempt.cancel v2.integration.attempt.complete v2.integration.connect.key
  v2.integration.connect.oauth v2.permission.saved.remove v2.projectCopy.create v2.projectCopy.refresh
  v2.projectCopy.remove v2.pty.connectToken v2.pty.create v2.pty.remove v2.pty.update v2.session.create
  v2.session.interrupt v2.session.permission.create v2.session.revert.clear v2.session.revert.commit
  v2.session.revert.stage v2.session.switchAgent v2.session.switchModel v2.session.wait vcs.apply vcs.commit
  vcs.switch worktree.create worktree.remove worktree.reset worktree.unattended.create zdr.attestations.add
  zdr.attestations.remove zdr.confirm zdr.discard zdr.update
`

const root = path.join(import.meta.dir, "..")
const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())
/** `session.promptAsync`: the last two names of a call, which is how the SDK and any narrower client type spell it. */
const pairs = new Set(STARTS.map((name) => camel(name.split(".").slice(-2).join("."))))
const spaces = new Set([...pairs].map((pair) => pair.split(".")[0]))
const wrappers = new Set(
  Object.entries(CALLERS).flatMap(([line, why]) => (why === CALLER ? [line.split(" ")[1]!] : [])),
)
const api: { paths: Record<string, Record<string, { operationId?: string }>> } = await Bun.file(
  path.join(root, "../../sdk/openapi.json"),
).json()
/** The address of one of these calls, for a request that goes round the SDK. */
const address = new RegExp(
  `(?:${Object.entries(api.paths)
    .filter(([, methods]) => Object.values(methods).some((call) => STARTS.includes(call.operationId ?? "")))
    .map(([route]) => route.replace(/\{\w+\}/g, "(?:\\$\\{[^}]*\\}|[^/\\s]+)"))
    .join("|")})(?=["'\`?]|$)`,
)

test("every call of the engine that changes something is on a list: it starts a run, or it does not", async () => {
  const calls = Object.values(api.paths).flatMap((methods) =>
    Object.entries(methods).flatMap(([method, call]) => (method === "get" ? [] : (call.operationId ?? []))),
  )
  expect(calls.toSorted()).toEqual([...STARTS, ...OTHERS.trim().split(/\s+/)].toSorted())
})

test("everything in the window that starts or continues a run is on the list, and settles the mode where it says so", async () => {
  const found = (await Promise.all([scan(root), scan(path.join(root, "../../desktop/src/renderer"))])).flat()
  expect([...new Set(found.map((item) => item.line))].toSorted()).toEqual(Object.keys(CALLERS).toSorted())
  expect(found.filter((item) => CALLERS[item.line] === SETTLES && !item.settled).map((item) => item.line)).toEqual([])
})

test("a mode told too late, not waited for or whose refusal changes nothing is no settling", () => {
  const settled = (body: string) =>
    starters("a.ts", `const go = async () => { ${body} }`).map((item) => [item.line, item.settled])
  const call = "await sdk().client.session.promptAsync({})"
  const line = "a.ts go session.promptAsync"
  expect(settled(`if (!(await settle(id))) return; ${call}`)).toEqual([[line, true]])
  expect(
    settled(`const taken = await permission.settle(id); if (!taken || gone()) { undo(); return } ${call}`),
  ).toEqual([[line, true]])
  expect(settled(`${call}; if (!(await settle(id))) return`)).toEqual([[line, false]])
  expect(settled(`if (!settle(id)) return; ${call}`)).toEqual([[line, false]])
  expect(settled(`if (!(await settle(id))) warn(); ${call}`)).toEqual([[line, false]])
  expect(settled(`if (plan) { if (!(await settle(id))) return } ${call}`)).toEqual([[line, false]])
  // Neither a part of the client under another name nor a bare address gets past it.
  expect(settled("const { client } = sdk(); const chat = client.session; await chat.prompt({})")).toEqual([
    ["a.ts go session.*", false],
  ])
  expect(settled("await fetch(`${url}/session/${id}/prompt_async`)")).toEqual([["a.ts go address", false]])
})

async function scan(folder: string) {
  // Reading a file's syntax takes a while, so only those that hold such a call, or a part of the client, are read.
  const names = new RegExp(
    [
      ...[...pairs].map((pair) => `\\b${pair.replace(".", "[\\s()!?]*\\.\\s*")}\\b`),
      ...[...wrappers].map((name) => `\\b${name}\\b`),
      `\\b(?:client|experimental|v2)[\\s()!?]*\\.\\s*(?:${[...spaces].join("|")})\\b(?!\\s*[?!]?\\.)`,
    ].join("|"),
    "i",
  )
  const files = await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan(folder))
  const sources = await Promise.all(
    files
      .filter((file) => !/\.(?:test|stories|d)\.tsx?$/.test(file))
      .map(async (file) => ({ file, text: await Bun.file(path.join(folder, file)).text() })),
  )
  return sources
    .filter((source) => names.test(source.text) || address.test(source.text))
    .flatMap((source) => starters(source.file.replaceAll("\\", "/"), source.text))
}

/** The calls, and the uses of a function that makes one, in a file; each with the function it stands in. */
function starters(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: { line: string; settled: boolean }[] = []
  const visit = (node: ts.Node) => {
    const call = starter(node)
    if (call) {
      const inside = within(node)
      found.push({ line: `${file} ${inside.name} ${call}`, settled: settles(inside.node, node) })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function starter(node: ts.Node) {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
    return address.test(node.getText()) ? "address" : undefined
  if (ts.isIdentifier(node) && wrappers.has(node.text)) {
    const parent = node.parent
    if (ts.isImportSpecifier(parent) || ts.isTypeQueryNode(parent)) return
    if (ts.isFunctionDeclaration(parent) && parent.name === node) return
    return node.text
  }
  if (!ts.isPropertyAccessExpression(node)) return
  const space = lastName(node.expression)
  if (!space) return
  if (pairs.has(`${space}.${node.name.text}`)) return `${space}.${node.name.text}`
  // A part of the client that is handed on or kept under another name hides which of its calls is made.
  if (!spaces.has(node.name.text) || !/^(?:client|experimental|v2)$/i.test(space)) return
  if (ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) return
  return `${node.name.text}.*`
}

/** `client` for `client`, `sdk().client`, `props.client!` and `client()`. */
function lastName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isCallExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node))
    return lastName(node.expression)
}

/**
 * The nearest function around a node that has a name, by itself or by what it is assigned to. One that is an option of
 * another call (`request`, `mutationFn`) carries the name of the function around it: a file may have several.
 */
function within(node: ts.Node): { name: string; node: ts.Node } {
  const parent = node.parent
  if (ts.isSourceFile(node)) return { name: "-", node }
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name)
    return { name: node.name.getText(), node }
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return within(parent)
  if (ts.isVariableDeclaration(parent)) return { name: parent.name.getText(), node }
  if (ts.isPropertyAssignment(parent)) return { name: `${within(parent).name}.${parent.name.getText()}`, node }
  return within(parent)
}

/** Whether the mode is told before `call`, in the block it stands in or one around it, and a refusal ends the function. */
function settles(body: ts.Node, call: ts.Node) {
  const told = (node: ts.Node | undefined): boolean =>
    !!node &&
    ((ts.isParenthesizedExpression(node) && told(node.expression)) ||
      (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression) && lastName(node.expression) === "settle"))
  const answers = new Set<string>()
  const guards: ts.IfStatement[] = []
  const refused = (node: ts.Node): boolean =>
    (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken &&
      (told(node.operand) || (ts.isIdentifier(node.operand) && answers.has(node.operand.text)))) ||
    (ts.isBinaryExpression(node) && (refused(node.left) || refused(node.right)))
  const ends = (node: ts.Statement): boolean =>
    ts.isReturnStatement(node) || ts.isThrowStatement(node) || (ts.isBlock(node) && node.statements.some(ends))
  const visit = (node: ts.Node) => {
    if (node.pos >= call.pos) return
    if (ts.isVariableDeclaration(node) && told(node.initializer)) answers.add(node.name.getText())
    if (ts.isIfStatement(node) && refused(node.expression) && ends(node.thenStatement)) guards.push(node)
    ts.forEachChild(node, visit)
  }
  visit(body)
  const around = (node: ts.Node): ts.Node[] => (node === body ? [node] : [node, ...around(node.parent)])
  const blocks = around(call)
  return guards.some((guard) => guard.end <= call.pos && blocks.includes(guard.parent))
}
