// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { agentSession } from "./agent-session"
import { cloud } from "./cloud"
import { codium } from "./codium"
import { automations } from "./automations"
import { composer } from "./composer"
import { conversation } from "./conversation"
import { editor } from "./editor"
import { frame } from "./frame"
import { header } from "./header"
import { newSession } from "./new-session"
import { onboarding } from "./onboarding"
import { panels } from "./panels"
import { sessionDialogs } from "./session-dialogs"
import { research } from "./research"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { vectorscope } from "./vectorscope"
import { connections } from "./connections"
import { plan } from "./plan"
import { agents } from "./agents"
import { commands } from "./commands"
import { walkthrough } from "./walkthrough"
import { models } from "./models"
import { modelsMore } from "./models-more"
import { settings } from "./settings"
import { settingsPermissions } from "./settings-permissions"
import { settingsZdr } from "./settings-zdr"
import { settingsGeneral } from "./settings-general"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsHands } from "./settings-hands"
import { settingsLocal } from "./settings-local"
import { settingsPlaybooks } from "./settings-playbooks"
import { gettingHelp } from "./getting-help"
import { workflows } from "./workflows"
import { settingsUsage } from "./settings-usage"
import { settingsSubagents } from "./settings-subagents"
import { settingsEverywhere } from "./settings-everywhere"
import { settingsReview } from "./settings-review"
import { tasks } from "./tasks"
import { importSignins } from "./import-signins"
import { workflowReview } from "./workflow-review"
import { workflowRuns } from "./workflow-runs"
import { settingsRemote } from "./settings-remote"
import { settingsServers } from "./settings-servers"
import { palette } from "./palette"
import { artifacts } from "./artifacts"
import { browserInspect } from "./browser-inspect"
import { context } from "./context"
import { startup } from "./startup"
import { settingsAbout } from "./settings-about"
import { settingsAccessibility } from "./settings-accessibility"
import { settingsNotifications } from "./settings-notifications"
import { settingsRoadmap } from "./settings-roadmap"
import { settingsShortcuts } from "./settings-shortcuts"
import { hands } from "./hands"
import { settingsModels } from "./settings-models"
import { brain } from "./brain"
import { brainSession } from "./brain-session"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...conversation,
  ...panels,
  ...tree,
  ...walkthrough,
  ...cloud,
  ...vectorscope,
  ...sessionDialogs,
  ...connections,
  ...plan,
  ...research,
  ...agentSession,
  ...agents,
  ...commands,
  ...automations,
  ...editor,
  ...models,
  ...modelsMore,
  ...settings,
  ...settingsPermissions,
  ...settingsZdr,
  ...settingsGeneral,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...gettingHelp,
  ...codium,
  ...workflows,
  ...settingsUsage,
  ...settingsSubagents,
  ...settingsEverywhere,
  ...settingsReview,
  ...tasks,
  ...importSignins,
  ...workflowReview,
  ...workflowRuns,
  ...settingsRemote,
  ...settingsServers,
  ...palette,
  ...newSession,
  ...artifacts,
  ...browserInspect,
  ...context,
  ...settingsHands,
  ...settingsLocal,
  ...startup,
  ...settingsAbout,
  ...settingsAccessibility,
  ...settingsNotifications,
  ...settingsRoadmap,
  ...settingsShortcuts,
  ...onboarding,
  ...hands,
  ...settingsModels,
  ...brain,
  ...brainSession,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
