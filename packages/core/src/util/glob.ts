import { glob, globSync, type GlobOptions } from "glob"
import { minimatch } from "minimatch"
import path from "path"

export namespace Glob {
  export interface Options {
    cwd?: string
    absolute?: boolean
    include?: "file" | "all"
    dot?: boolean
    symlink?: boolean
    /** A file or folder that nothing looks for, nor for what is in it. */
    skip?: (file: string) => boolean
  }

  function toGlobOptions(options: Options): GlobOptions {
    const skip = options.skip
    return {
      ...(skip
        ? {
            ignore: {
              ignored: (item: { fullpath: () => string }) => skip(item.fullpath()),
              childrenIgnored: (item: { fullpath: () => string }) => skip(item.fullpath()),
            },
          }
        : {}),
      cwd: options.cwd,
      absolute: options.absolute,
      dot: options.dot,
      follow: options.symlink ?? false,
      nodir: options.include !== "all",
    }
  }

  export async function scan(pattern: string, options: Options = {}): Promise<string[]> {
    // The folders before the first wildcard are opened as they are named, whatever is ignored.
    const parts = pattern.split(/[\\/]/)
    const wild = parts.findIndex((part) => /[*?[\]{}()!+@]/.test(part))
    const named = path.resolve(options.cwd ?? ".", ...parts.slice(0, wild === -1 ? undefined : wild))
    if (options.skip?.(named)) return []
    return glob(pattern, toGlobOptions(options)) as Promise<string[]>
  }

  export function scanSync(pattern: string, options: Options = {}): string[] {
    return globSync(pattern, toGlobOptions(options)) as string[]
  }

  export function match(pattern: string, filepath: string): boolean {
    return minimatch(filepath, pattern, { dot: true })
  }
}
