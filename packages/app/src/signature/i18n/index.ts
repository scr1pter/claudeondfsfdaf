// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { panels } from "./panels"
import { sessionDialogs } from "./session-dialogs"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { settings } from "./settings"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsPlaybooks } from "./settings-playbooks"
import { workflows } from "./workflows"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...sessionDialogs,
  ...settings,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...workflows,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
