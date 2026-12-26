// The only file with import.meta.glob (build plan 1.5). Only the frame imports it; tests use the pure modules.
// Adding a place, panel, More row, command area, Settings page, overlay or feed is adding a file: nothing here changes.
import { fromModules } from "./common"
import { createCommandRegistry, type CommandDefinition } from "./commands"
import { createFeedRegistry, type FeedDefinition } from "./feeds"
import { createMoreRegistry, type MoreRowDefinition } from "./more"
import { createOverlayRegistry, type OverlayDefinition } from "./overlays"
import { createPanelRegistry, type PanelDefinition } from "./panels"
import { createPlaceRegistry, type PlaceDefinition } from "./places"
import { createSettingsPageRegistry, type SettingsPageDefinition } from "./settings-pages"

type Mods<T> = Record<string, { default?: T | T[] }>

export const places = createPlaceRegistry(
  fromModules("place", import.meta.glob("../places/*.place.tsx", { eager: true }) as Mods<PlaceDefinition>),
)
export const panels = createPanelRegistry(
  fromModules("panel", import.meta.glob("../panels/*.panel.tsx", { eager: true }) as Mods<PanelDefinition>),
)
export const moreRows = createMoreRegistry(
  fromModules("more row", import.meta.glob("../more/*.more.ts", { eager: true }) as Mods<MoreRowDefinition>),
)
export const commands = createCommandRegistry(
  fromModules("command", import.meta.glob("../commands/*.command.ts", { eager: true }) as Mods<CommandDefinition>),
)
export const settingsPages = createSettingsPageRegistry(
  fromModules(
    "settings page",
    import.meta.glob("../settings/pages/*.page.tsx", { eager: true }) as Mods<SettingsPageDefinition>,
  ),
)
export const overlays = createOverlayRegistry(
  fromModules("overlay", import.meta.glob("../overlays/*.overlay.tsx", { eager: true }) as Mods<OverlayDefinition>),
)
export const feeds = createFeedRegistry(
  fromModules("feed", import.meta.glob("../feeds/*.feed.{ts,tsx}", { eager: true }) as Mods<FeedDefinition>),
)
