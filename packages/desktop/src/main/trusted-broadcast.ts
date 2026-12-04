import { isComputerOverlay } from "./computer-overlay-registry"

export type TrustedWindow = {
  isDestroyed(): boolean
  webContents: { isDestroyed(): boolean; getURL(): string; send(channel: string, value: unknown): void }
}

/** Sends a message to Vector's own trusted renderer windows only: never a Hands overlay or any other page. */
export function broadcastToTrustedWindows(
  channel: string,
  value: unknown,
  windows: () => readonly TrustedWindow[],
  trustedUrl: (url?: string) => boolean,
) {
  for (const window of windows()) {
    try {
      if (window.isDestroyed() || isComputerOverlay(window) || window.webContents.isDestroyed()) continue
      if (!trustedUrl(window.webContents.getURL())) continue
      window.webContents.send(channel, value)
    } catch {
      // A window closing mid-broadcast misses one message; it reads current state when it next opens.
    }
  }
}
