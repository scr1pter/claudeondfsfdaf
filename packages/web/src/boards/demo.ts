import type { Player } from "./player"
import type { DemoConfig } from "./scenes"
import { loadBoard } from "./load"

// The <board-demo> element of BoardDemo.astro. It waits until the demo is near the screen, then brings the player and
// the board in behind the picture. Until then, without JavaScript, or if anything fails to load, the picture stays.

export type BoardDemoElement = HTMLElement & {
  /** Plays the story from the start. */
  play(): Promise<void>
  /** Stops the story where it is. */
  stop(): Promise<void>
  /** Shows a named state. The element then sends a "board-demo:state" event, as it does for the story's own states. */
  show(state: string): Promise<void>
}

class BoardDemo extends HTMLElement {
  #player: Promise<Player> | undefined
  #near: IntersectionObserver | undefined
  #ending: AbortController | undefined

  connectedCallback() {
    // The picture starts at the demo's focus area by a negative margin, which nothing can scroll back over. From here on
    // the view is scrolled there instead, so the whole window can be reached.
    const view = this.querySelector<HTMLElement>("[data-part=view]")!
    const stage = this.querySelector<HTMLElement>("[data-part=stage]")!
    this.dataset.ready = ""
    this.#ending = new AbortController()
    view.scrollLeft = (this.#config().look * stage.getBoundingClientRect().width) / 1520
    this.#near = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.#load().catch(() => {})
      },
      { rootMargin: "700px 0px" },
    )
    this.#near.observe(this)
    // Someone who goes through the page by keyboard can be here before the demo is.
    view.tabIndex = 0
    view.addEventListener("focus", () => this.#load().catch(() => {}), { once: true, signal: this.#ending.signal })
  }

  disconnectedCallback() {
    this.#near?.disconnect()
    this.#ending?.abort()
    this.#player?.then((player) => player.destroy()).catch(() => {})
    this.#player = undefined
  }

  async play() {
    ;(await this.#load()).play()
  }

  async stop() {
    ;(await this.#load()).stop()
  }

  async show(state: string) {
    ;(await this.#load()).show(state)
  }

  #config(): DemoConfig {
    return JSON.parse(this.dataset.demo!)
  }

  #load() {
    this.#near?.disconnect()
    return (this.#player ??= this.#start())
  }

  async #start() {
    const config = this.#config()
    const [{ createPlayer }, board] = await Promise.all([import("./player"), loadBoard(config.board)])
    const player = createPlayer(this, config, board)
    const view = this.querySelector("[data-part=view]")!
    let here = false
    const tell = () => player.visible(here && !document.hidden)
    const seen = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)!
        // Half of the demo, or as much of it as fills half of the screen.
        here = entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= innerHeight / 2
        tell()
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    )
    seen.observe(view)
    this.#ending?.signal.addEventListener("abort", () => seen.disconnect())
    document.addEventListener("visibilitychange", tell, { signal: this.#ending?.signal })
    return player
  }
}

if (!customElements.get("board-demo")) customElements.define("board-demo", BoardDemo)
