import { boardFile, siteBoardModule } from "./source"

const PREFIX = "virtual:board/"

/**
 * Makes `import board from "virtual:board/Chat"` give the compiled Chat board, with the site's sample names. The board
 * is read from the design canvas when the site is built, so the two cannot drift apart.
 */
export function boards() {
  return {
    name: "vector-boards",
    resolveId(id: string) {
      if (id.startsWith(PREFIX)) return `\0${id}`
    },
    async load(this: { addWatchFile(file: string): void }, id: string) {
      if (!id.startsWith(`\0${PREFIX}`)) return
      const name = id.slice(PREFIX.length + 1)
      this.addWatchFile(boardFile(name))
      return siteBoardModule(name)
    },
  }
}
