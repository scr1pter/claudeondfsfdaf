// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { agentSession } from "./agent-session"
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { panels } from "./panels"
import { research } from "./research"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { agents } from "./agents"
import { settings } from "./settings"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsPlaybooks } from "./settings-playbooks"
import { tasks } from "./tasks"
import { hands } from "./hands"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...research,
  ...agentSession,
  ...agents,
  ...settings,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...tasks,
  ...hands,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
