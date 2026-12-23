// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { newSession } from "./new-session"
import { panels } from "./panels"
import { research } from "./research"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { settings } from "./settings"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsPlaybooks } from "./settings-playbooks"
import { settingsUsage } from "./settings-usage"
import { settingsSubagents } from "./settings-subagents"
import { settingsEverywhere } from "./settings-everywhere"
import { settingsReview } from "./settings-review"
import { tasks } from "./tasks"
import { hands } from "./hands"
import { settingsGeneral } from "./settings-general"
import { artifacts } from "./artifacts"
import { commands } from "./commands"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...settings,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...settingsUsage,
  ...settingsSubagents,
  ...settingsEverywhere,
  ...settingsReview,
  ...tasks,
  ...hands,
  ...settingsGeneral,
  ...research,
  ...newSession,
  ...artifacts,
  ...commands,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
