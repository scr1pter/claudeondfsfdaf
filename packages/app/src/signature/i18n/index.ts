// Signature copy, spread once into i18n/en.ts. Append-only: a new area adds one import and one spread line.
import { frame } from "./frame"
import { composer } from "./composer"

export const signature = {
  ...frame,
  ...composer,
}

/** Every Signature copy key. Registries take these, and consumers resolve them with `language.t`. */
export type VxsKey = keyof typeof signature
