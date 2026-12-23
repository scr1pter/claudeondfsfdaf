// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { cloud } from "./cloud"
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { newSession } from "./new-session"
import { panels } from "./panels"
import { research } from "./research"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { settings } from "./settings"
import { settingsGeneral } from "./settings-general"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsPlaybooks } from "./settings-playbooks"
import { tasks } from "./tasks"
import { hands } from "./hands"
import { workflowReview } from "./workflow-review"
import { workflowRuns } from "./workflow-runs"
import { artifacts } from "./artifacts"
import { commands } from "./commands"
import { workflowRuns } from "./workflow-runs"
import { hands } from "./hands"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...cloud,
  ...settings,
  ...settingsGeneral,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...tasks,
  ...hands,
  ...workflowReview,
  ...workflowRuns,
  ...research,
  ...newSession,
  ...artifacts,
  ...commands,
  ...workflowRuns,
  ...hands,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
