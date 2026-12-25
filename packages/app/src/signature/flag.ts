import { createEffect, onCleanup } from "solid-js"
import { useSettings } from "@/context/settings"
import { signatureByDefault } from "./default.js"

/** localStorage mirror read by public/vector-theme-preload.js before first paint. */
export const SIGNATURE_MIRROR_KEY = "vector.signature.v1"
const byDefault = signatureByDefault(import.meta.env.VITE_VECTOR_CHANNEL)

export function readSignatureMirror(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): boolean {
  try {
    const saved = storage?.getItem(SIGNATURE_MIRROR_KEY)
    return saved ? saved === "1" : byDefault
  } catch {
    return byDefault
  }
}

export function writeSignatureMirror(
  on: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined = safeStorage(),
) {
  try {
    // Off is stored only where a missing mirror reads as on.
    if (on || byDefault) storage?.setItem(SIGNATURE_MIRROR_KEY, on ? "1" : "0")
    else storage?.removeItem(SIGNATURE_MIRROR_KEY)
  } catch {}
}

/** Sets or removes html[data-shell="signature"]. */
export function applySignatureAttribute(on: boolean, root: HTMLElement | undefined = safeRoot()) {
  if (!root) return
  if (on) root.dataset.shell = "signature"
  else if (root.dataset.shell === "signature") delete root.dataset.shell
}

/** True once settings have loaded and the Signature shell is on. The only way the app reads the flag. */
export function useSignature() {
  const settings = useSettings()
  return () => settings.ready() && settings.shell.signature()
}

/** Mount next to VectorThemeSync. Mirrors the flag for the next first paint and keeps the attribute in step. */
export function SignatureRootAttribute() {
  const signature = useSignature()
  const settings = useSettings()

  createEffect(() => {
    // Until settings load (async on desktop) the preload's value stands.
    if (!settings.ready()) return
    const on = signature()
    applySignatureAttribute(on)
    writeSignatureMirror(on)
  })
  onCleanup(() => applySignatureAttribute(false))

  return null
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage
  } catch {
    return undefined
  }
}

function safeRoot(): HTMLElement | undefined {
  return typeof document === "undefined" ? undefined : document.documentElement
}
