// The desktop app's half of the browser's own window, the chat card over the page and the kept site data. Each part is
// looked for by itself: a web build has none of it, and an older desktop app may lack some.
type Bounds = { x: number; y: number; width: number; height: number }
export type BrowserSites = { sites: string[]; remember: boolean }

type Desktop = {
  browserWindow?: {
    open(input: { contextId: string; route: string }): Promise<void>
    close(contextId: string): Promise<void>
    list(): Promise<string[]>
    onChange(cb: (event: { contextId: string; open: boolean }) => void): () => void
    showChat(href?: string): Promise<void>
    onShow(cb: (event: { contextId?: string; href?: string }) => void): () => void
    chatCard?(input: { route: string; bounds?: Bounds; focus?: boolean }): Promise<void>
    stepPill?(pill?: { tone: "driving" | "paused" | "waiting"; step: string; text: string; bounds: Bounds }): Promise<void>
  }
  browserData?: {
    sites(): Promise<BrowserSites>
    clear(site?: string): Promise<BrowserSites>
    remember(on: boolean): Promise<BrowserSites>
  }
}

const desktop = () => globalThis.window?.api as Desktop | undefined
export const browserWindowApi = () => desktop()?.browserWindow
export const browserDataApi = () => desktop()?.browserData
