import { Config } from "@/config/config"
import { Effect, Layer } from "effect"

export function make(overrides: Partial<Config.Interface> = {}) {
  const trust: Config.Interface["trust"] =
    overrides.trust ??
    (() => Effect.succeed({ workspace: "", fingerprint: "", trusted: false, ignored: false, settings: false }))
  return Config.Service.of({
    get: () => Effect.succeed({}),
    getGlobal: () => Effect.succeed({}),
    readGlobal: () => Effect.succeed({}),
    update: () => Effect.void,
    updateGlobal: (config) => Effect.succeed({ info: config, changed: false }),
    updateMcpLocal: () => Effect.void,
    removeMcpLocal: () => Effect.void,
    storedMcp: () => Effect.succeed({}),
    ownMcp: () => Effect.succeed({}),
    invalidate: () => Effect.void,
    directories: () => Effect.succeed([]),
    loaded: () => Effect.succeed({ files: [], directories: [] }),
    trustedPath: () => Effect.succeed(undefined),
    waitForDependencies: () => Effect.void,
    permissionCeiling: () => Effect.succeed(undefined),
    companyPermission: () => Effect.succeed({ permission: {}, agent: {} }),
    researchDomains: () => Effect.succeed({ prefer: [], avoid: [] }),
    repositoryCommands: () => Effect.succeed(new Set<string>()),
    localPolicy: () => Effect.succeed(Config.local()),
    trust,
    // As the folder of a test's own answer runs.
    running: () => trust().pipe(Effect.map((status) => ({ trusted: status.trusted, settings: status.settings }))),
    settingsNow: () => trust().pipe(Effect.map((status) => status.settings)),
    approve: () => Effect.succeed(true),
    revoke: () => Effect.succeed(false),
    inheritTrust: () => Effect.succeed(false),
    settled: () => Effect.die(new Error("This test's config settles no folder")),
    ...overrides,
  })
}

export function layer(overrides?: Partial<Config.Interface>) {
  return Layer.succeed(Config.Service, make(overrides))
}

export * as TestConfig from "./config"
