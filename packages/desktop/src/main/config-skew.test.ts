import { expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { Option, Schema } from "effect"
import { ConfigComputerV1 } from "@vectordevai/core/v1/config/computer"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import baseline from "../../test/fixtures/config-top-level-keys-1.99.99.json" with { type: "json" }
import {
  SUBAGENT_LIMIT_DEFAULTS,
  subagentLimitPatch,
  subagentLimitsPatch,
  subagentLimitsResetPatch,
} from "../../../app/src/components/settings-v2/subagent-limits"
import { readReviewSettings, reviewSettingsPatch } from "../../../app/src/features/connect/connect-model"
import { vectorScopePatch } from "../../../app/src/components/settings-v2/vectorscope-model"
import {
  workflowCeilingsPatch,
  workflowCeilingsResetPatch,
  workflowModePatch,
  workflowSwitchPatch,
} from "../../../app/src/components/settings-v2/workflow-settings-model"
import { createComputerPolicy } from "./computer-policy"

const ROOT = path.resolve(import.meta.dir, "../../../..")

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return sources(file)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [file] : []
  })
}

function parse(file: string) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
}

function keys(object: ts.ObjectLiteralExpression, source?: ts.SourceFile): string[] {
  return object.properties.flatMap((property): string[] => {
    if (ts.isSpreadAssignment(property)) {
      const value = ts.isParenthesizedExpression(property.expression)
        ? property.expression.expression
        : property.expression
      if (
        ts.isConditionalExpression(value) &&
        ts.isObjectLiteralExpression(value.whenTrue) &&
        ts.isObjectLiteralExpression(value.whenFalse)
      )
        return [...keys(value.whenTrue), ...keys(value.whenFalse)]
      if (source && isProducer(value)) return payloadKeys(value, source)
      throw new Error("A config spread needs a compatibility check of its actual patch producer.")
    }
    if (!property.name || ts.isComputedPropertyName(property.name))
      throw new Error("A config write must expose its top-level keys for the older-engine compatibility check.")
    return [property.name.text]
  })
}

function producerKeys(file: string, name: string) {
  const source = parse(path.join(ROOT, file))
  const declaration = source.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name,
  )
  if (!declaration?.body) throw new Error(`The config producer ${name} needs a compatibility check.`)
  // Every return of the producer itself, also one inside a condition; not those of the functions within it.
  const returned: (ts.Expression | undefined)[] = []
  const walk = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node)) returned.push(node.expression)
    ts.forEachChild(node, walk)
  }
  walk(declaration.body)
  if (returned.length === 0) throw new Error(`The config producer ${name} must expose every returned top-level key.`)
  return returned.flatMap((expression) => {
    if (!expression || !ts.isObjectLiteralExpression(expression))
      throw new Error(`The config producer ${name} must expose every returned top-level key.`)
    return keys(expression)
  })
}

// What Vector Local's pages save: the models of its roles, and the context sizes of the models.
const LOCAL_PRODUCERS = ["rolesPatch", "sizePatch"]

function isProducer(expression: ts.Expression): expression is ts.CallExpression & { expression: ts.Identifier } {
  return (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    LOCAL_PRODUCERS.includes(expression.expression.text)
  )
}

/** The top-level keys a patch given to updateConfig writes, or undefined when the call does not show them. */
function patchKeys(patch: ts.Expression | undefined): string[] | undefined {
  if (patch && ts.isConditionalExpression(patch)) {
    const [whenTrue, whenFalse] = [patchKeys(patch.whenTrue), patchKeys(patch.whenFalse)]
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : undefined
  }
  if (!patch || !ts.isObjectLiteralExpression(patch)) return undefined
  const property = patch.properties[0]
  // `{ reset: "compaction.max_context" }` is no config: it names the setting that goes back to its default, and
  // server-sync sends the block that setting is in.
  if (
    patch.properties.length === 1 &&
    property &&
    ts.isPropertyAssignment(property) &&
    ts.isIdentifier(property.name) &&
    property.name.text === "reset" &&
    ts.isStringLiteral(property.initializer)
  )
    return [property.initializer.text.split(".")[0]!]
  return keys(patch)
}

function payloadKeys(expression: ts.Expression, source: ts.SourceFile): string[] {
  if (ts.isParenthesizedExpression(expression)) return payloadKeys(expression.expression, source)
  if (ts.isObjectLiteralExpression(expression)) return keys(expression, source)
  if (isProducer(expression)) {
    const name = expression.expression.text
    // The Local role picker, the context size dialog and the setup wizard import these. Check the actual returned object,
    // including each conditional spread, rather than approving the call merely because its name is familiar.
    const imported = source.statements.some(
      (statement) =>
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        (statement.moduleSpecifier.text.startsWith("@/")
          ? path.join(ROOT, "packages/app/src", statement.moduleSpecifier.text.slice(2))
          : path.resolve(path.dirname(source.fileName), statement.moduleSpecifier.text)) ===
          path.join(ROOT, "packages/app/src/features/local/local-model") &&
        statement.importClause?.namedBindings &&
        ts.isNamedImports(statement.importClause.namedBindings) &&
        statement.importClause.namedBindings.elements.some(
          (element) => element.name.text === name && !element.propertyName,
        ),
    )
    if (!imported) throw new Error(`The import of the config producer ${name} changed; review its compatibility.`)
    return producerKeys("packages/app/src/features/local/local-model.ts", name)
  }
  if (ts.isIdentifier(expression)) {
    const initializers: ts.Expression[] = []
    const walk = (node: ts.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === expression.text &&
        node.initializer
      )
        initializers.push(node.initializer)
      ts.forEachChild(node, walk)
    }
    walk(source)
    // Functions of one file may each have a variable of this name: then every one of them is checked.
    if (initializers.length > 0) return initializers.flatMap((item) => payloadKeys(item, source))
  }
  throw new Error("An opaque config write needs a compatibility check of its actual patch producer.")
}

test("app and desktop user/global config writes use only the 1.99.99 top-level keys", () => {
  const allowed = new Set(baseline.keys)
  const found: { file: string; keys: string[] }[] = []
  const delegated = new Set<string>()
  const forwarding = new Set([
    "packages/app/src/components/dialog-custom-provider.tsx",
    "packages/app/src/components/settings-v2/subagents.tsx",
    // The switches' and Vectorscope's saves, which today's pages and the new Agents and Vectorscope pages share.
    "packages/app/src/components/settings-v2/use-agent-switches.ts",
    "packages/app/src/components/settings-v2/use-vectorscope.ts",
    // Connected tools' review settings, which only an engine with the connected workspace is sent. Published versions up
    // to 1.99.112 refuse the whole settings file when it has a top-level key they do not know (packages/engine
    // src/config/parse.ts, "Unrecognized key"), and `connect` is such a key. So it may be saved only while the engine
    // reports `connections`, which needs the experimental flag that stays off in this release. Checked in
    // packages/app/e2e/signature/connections.spec.ts, "review settings are never saved once ...".
    "packages/app/src/signature/screens/connections/tool-sources.tsx",
    // Saves what the subagent limits and workflow cards build, on today's page and on the new Playbooks page.
    "packages/app/src/components/settings-v2/use-running-work.ts",
  ])
  const inspect = (file: string) => {
    const source = parse(file)
    const relative = path.relative(ROOT, file).split(path.sep).join("/")
    const walk = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const call = node.expression
        if (call.name.text === "updateConfig") {
          const written = patchKeys(node.arguments[0])
          if (written) found.push({ file: relative, keys: written })
          else {
            // The existing forwarding functions delegate to producers checked below. Any new opaque writer
            // needs an explicit producer check, rather than silently accepting new engine-only settings.
            expect(forwarding.has(relative)).toBe(true)
            delegated.add(relative)
          }
        }
        if (
          call.name.text === "update" &&
          ts.isPropertyAccessExpression(call.expression) &&
          call.expression.name.text === "config"
        ) {
          if (relative === "packages/app/src/context/server-sync.tsx") {
            // What updateConfig was given, whose callers are checked above, or the one reset with its empty block.
            expect(node.arguments[0]?.getText(source)).toBe(
              '"reset" in input ? { reset: input.reset, config: { compaction: {} } } : { config: input }',
            )
            found.push({ file: relative, keys: ["compaction"] })
          } else {
            const input = node.arguments[0]
            if (!input || !ts.isObjectLiteralExpression(input))
              throw new Error("A direct config update must expose its config payload.")
            const config = input.properties.find((property) => property.name?.getText(source) === "config")
            if (!config || !ts.isPropertyAssignment(config))
              throw new Error("A direct config update needs a config payload compatibility check.")
            found.push({ file: relative, keys: payloadKeys(config.initializer, source) })
          }
        }
      }
      ts.forEachChild(node, walk)
    }
    walk(source)
  }
  sources(path.join(ROOT, "packages/app/src")).forEach(inspect)
  sources(path.join(ROOT, "packages/desktop/src")).forEach(inspect)
  // The subagent switch's actual patch producer is the only nonliteral updateConfig payload besides the
  // provider dialog's forwarding callback, whose save helper exposes its literal provider payload above.
  const subagents = parse(path.join(ROOT, "packages/app/src/components/settings-v2/subagent-switches.ts"))
  const declaration = subagents.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => declaration.name.getText(subagents) === "agentSwitchPatch")
  const initializer = declaration?.initializer
  expect(initializer && ts.isArrowFunction(initializer)).toBe(true)
  if (!initializer || !ts.isArrowFunction(initializer)) throw new Error("The subagent config producer is missing.")
  const body = ts.isParenthesizedExpression(initializer.body) ? initializer.body.expression : initializer.body
  if (!ts.isObjectLiteralExpression(body)) throw new Error("The subagent config producer needs a compatibility check.")
  found.push({ file: "subagent-switches.ts", keys: keys(body) })
  found.push({
    file: "vectorscope-model.ts",
    keys: Object.keys(vectorScopePatch({ model: "a/b", variant: "", disabled: true })),
  })
  // The producers behind use-running-work's save: every patch those cards can build, from the real functions.
  const ceilings = workflowCeilingsPatch({}, { max_agents: "10", usd: "5", tokens: "1000" })
  if (!ceilings.ok || !ceilings.patch) throw new Error("The workflow limits producer needs a compatibility check.")
  const config = { permission: "allow", tools: { workflow: false } } as const
  const patches = [
    subagentLimitsPatch({ ...SUBAGENT_LIMIT_DEFAULTS }),
    subagentLimitPatch("perRequest", 4),
    subagentLimitsResetPatch(),
    workflowSwitchPatch(config, true, "ask"),
    workflowSwitchPatch(config, false, "ask"),
    workflowModePatch(undefined, "allow"),
    ceilings.patch,
    workflowCeilingsResetPatch(),
  ]
  // `budget` is newer than 1.99.99 and was saved by these cards before this list existed; nothing else may join it.
  expect([...new Set(patches.flatMap((patch) => Object.keys(patch)))].toSorted()).toEqual([
    "budget",
    "permission",
    "tools",
  ])
  expect(Object.keys(reviewSettingsPatch(readReviewSettings()))).toEqual(["connect"])
  // Nothing else may hand it a patch: a new card's producer belongs in the list above.
  expect(
    sources(path.join(ROOT, "packages/app/src"))
      .filter((file) => /\bsaveConfig\b/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file).split(path.sep).join("/"))
      .toSorted(),
  ).toEqual([
    "packages/app/src/components/settings-v2/subagents.tsx",
    "packages/app/src/components/settings-v2/use-running-work.ts",
    "packages/app/src/signature/settings/pages/playbooks.tsx",
    "packages/app/src/signature/settings/pages/subagents.tsx",
  ])
  expect(delegated).toEqual(forwarding)
  expect(found.length).toBeGreaterThan(0)
  for (const write of found)
    for (const key of write.keys) {
      expect({ file: write.file, key, compatible: allowed.has(key) }).toMatchObject({ compatible: true })
      expect(key).not.toBe("computer")
    }
})

test("the historical key fixture excludes computer while managed configuration decodes it", () => {
  expect(baseline.ref).toBe("v1.99.99")
  expect(baseline.commit).toBe("0575c41f370cbc828940e27d6857bf2c27f0e33f")
  expect(baseline.keys).toHaveLength(35)
  expect(baseline.keys).not.toContain("computer")
  const computer = {
    enabled: false,
    allow_always: false,
    apps: { macos: { "com.example.editor@TEAM123456": "deny" } },
  }
  expect(Option.isSome(Schema.decodeUnknownOption(ConfigComputerV1.Info)(computer))).toBe(true)
  expect(Option.isSome(Schema.decodeUnknownOption(ConfigV1.Info)({ computer }))).toBe(true)
  const policy = createComputerPolicy({
    read: () => ({ files: ["managed.jsonc"], policies: [], ignored: [] }),
    readFile: () => `// Company config only\n${JSON.stringify({ computer })}`,
  }).get()
  expect(policy).toMatchObject({ managed: true, enabled: false, allowAlways: false })
})
