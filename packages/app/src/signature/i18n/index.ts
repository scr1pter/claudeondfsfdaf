// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { composer } from "./composer"
import { frame } from "./frame"
import { header } from "./header"
import { panels } from "./panels"
import { sidebar } from "./sidebar"
import { tree } from "./tree"
import { settings } from "./settings"
import { settingsAbout } from "./settings-about"
import { settingsAccessibility } from "./settings-accessibility"
import { settingsNotifications } from "./settings-notifications"
import { settingsRoadmap } from "./settings-roadmap"
import { settingsShortcuts } from "./settings-shortcuts"

export const signature = {
  ...frame,
  ...sidebar,
  ...header,
  ...composer,
  ...panels,
  ...tree,
  ...settings,
  ...settingsAbout,
  ...settingsAccessibility,
  ...settingsNotifications,
  ...settingsRoadmap,
  ...settingsShortcuts,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
