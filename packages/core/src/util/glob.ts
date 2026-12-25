import { readdir } from "fs"
import { glob, globSync, type GlobOptions } from "glob"
import { minimatch } from "minimatch"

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
            // A folder that the pattern names is listed before anything asks what is ignored.
            fs: {
              readdir: (folder, entries, done) => (skip(folder) ? done(null, []) : readdir(folder, entries, done)),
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
    return glob(pattern, toGlobOptions(options)) as Promise<string[]>
  }

  export function scanSync(pattern: string, options: Options = {}): string[] {
    return globSync(pattern, toGlobOptions(options)) as string[]
  }

  export function match(pattern: string, filepath: string): boolean {
    return minimatch(filepath, pattern, { dot: true })
  }
}
