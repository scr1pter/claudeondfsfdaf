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
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
