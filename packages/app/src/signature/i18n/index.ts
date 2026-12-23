// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { panels } from "./panels"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { walkthrough } from "./walkthrough"
import { settings } from "./settings"
import { browser } from "./browser"
import { settingsAccount } from "./settings-account"
import { settingsGithub } from "./settings-github"
import { settingsPlaybooks } from "./settings-playbooks"
import { gettingHelp } from "./getting-help"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...walkthrough,
  ...settings,
  ...browser,
  ...settingsAccount,
  ...settingsGithub,
  ...settingsPlaybooks,
  ...gettingHelp,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
