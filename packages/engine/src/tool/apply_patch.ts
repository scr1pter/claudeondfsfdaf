import * as path from "path"
import { Effect, Schema } from "effect"
import * as Tool from "./tool"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Watcher } from "@vectordevai/core/filesystem/watcher"
import { InstanceState } from "@/effect/instance-state"
import { Patch } from "../patch"
import { createTwoFilesPatch, diffLines } from "diff"
import { assertExternalDirectoryEffect, editPatterns } from "./external-directory"
import { assertOwnedPath } from "./owned-path"
import { FileLock } from "./file-lock"
import { ConnectPolicy } from "@vectordevai/core/connect/policy"
import { FileState } from "./file-state"
import { trimDiff } from "./edit"
import { LSP } from "@/lsp/lsp"
import { FSUtil } from "@vectordevai/core/fs-util"
import DESCRIPTION from "./apply_patch.txt"
import { FileSystem } from "@vectordevai/core/filesystem"
import { Format } from "../format"
import * as Bom from "@/util/bom"
import { Instruction } from "../session/instruction"
import { SessionMemory } from "../session/memory"

export const Parameters = Schema.Struct({
  patchText: Schema.String.annotate({ description: "The full patch text that describes all changes to be made" }),
})

export const ApplyPatchTool = Tool.define(
  "apply_patch",
  Effect.gen(function* () {
    const lsp = yield* LSP.Service
    const afs = yield* FSUtil.Service
    const format = yield* Format.Service
    const events = yield* EventV2Bridge.Service
    const instruction = yield* Instruction.Service

    const run = Effect.fn("ApplyPatchTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      if (!params.patchText) {
        return yield* Effect.fail(new Error("patchText is required"))
      }

      // Parse the patch to get hunks
      let hunks: Patch.Hunk[]
      let recoveredMissingBegin = false
      try {
        const parseResult = Patch.parsePatch(params.patchText)
        hunks = parseResult.hunks
        recoveredMissingBegin = parseResult.recoveredMissingBegin === true
      } catch (error) {
        return yield* Effect.fail(new Error(`apply_patch verification failed: ${error}`))
      }

      if (hunks.length === 0) {
        const normalized = params.patchText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim()
        if (normalized === "*** Begin Patch\n*** End Patch") {
          return yield* Effect.fail(new Error("patch rejected: empty patch"))
        }
        return yield* Effect.fail(new Error("apply_patch verification failed: no hunks found"))
      }

      const instance = yield* InstanceState.context

      // Validate file paths and check permissions
      const fileChanges: Array<{
        filePath: string
        oldContent: string
        newContent: string
        type: "add" | "update" | "delete" | "move"
        movePath?: string
        diff: string
        additions: number
        deletions: number
        bom: boolean
        // The Update File sections for this file, applied in order: to the file as it is, or after an Add File.
        sections: Array<Extract<Patch.Hunk, { type: "update" }>>
        // The file, and the move target, as they were when the patch was checked.
        before?: FileState.Observed
        target?: FileState.Observed
      }> = []

      const check = (file: string, now: FileState.Observed | undefined, kind: FileState.Kind) =>
        FileState.verify({
          sessionID: ctx.sessionID,
          file,
          now: now?.stamp,
          kind,
          messages: ctx.messages,
          tool: "apply_patch",
          inFamily: ctx.inFamily,
        })
      const count = (from: string, to: string) => {
        let additions = 0
        let deletions = 0
        for (const change of diffLines(from, to)) {
          if (change.added) additions += change.count || 0
          if (change.removed) deletions += change.count || 0
        }
        return { additions, deletions }
      }
      // Update sections' new text, each worked out on the text the one before it left.
      const derive = Effect.fnUntraced(function* (
        filePath: string,
        sections: Array<Extract<Patch.Hunk, { type: "update" }>>,
        source: { text: string; bom: boolean },
      ) {
        try {
          return sections.reduce((current, section) => {
            const next = Patch.deriveNewContentsFromChunks(
              filePath,
              section.chunks,
              Bom.join(current.text, current.bom),
            )
            return { text: next.content, bom: next.bom }
          }, source)
        } catch (error) {
          return yield* Effect.fail(new Error(`apply_patch verification failed: ${error}`))
        }
      })
      const refresh = (change: (typeof fileChanges)[number]) => {
        change.diff = trimDiff(
          createTwoFilesPatch(change.filePath, change.filePath, change.oldContent, change.newContent),
        )
        Object.assign(change, count(change.oldContent, change.newContent))
      }
      // Where each file stands after the sections so far, by lock key: the change that leaves it in place, or gone.
      const touched = new Map<string, (typeof fileChanges)[number] | "gone">()
      const changedEarlier = (file: string) =>
        Effect.fail(
          new Error(
            `apply_patch verification failed: ${file} was changed earlier in this patch. Only an Update File section without Move to can follow another section for the same file.`,
          ),
        )

      for (const hunk of hunks) {
        const filePath = path.resolve(instance.directory, hunk.path)
        yield* assertExternalDirectoryEffect(ctx, filePath)
        yield* assertOwnedPath(ctx, filePath)

        // A later section for a file this patch already changed works on the text the earlier ones left.
        const earlier = touched.get(FileLock.key(filePath))
        if (earlier === "gone")
          return yield* Effect.fail(
            new Error(`apply_patch verification failed: ${filePath} was deleted or moved earlier in this patch`),
          )
        if (earlier && (hunk.type !== "update" || hunk.move_path)) return yield* changedEarlier(filePath)
        if (earlier && hunk.type === "update") {
          const next = yield* derive(filePath, [hunk], { text: earlier.newContent, bom: earlier.bom })
          earlier.sections.push(hunk)
          earlier.newContent = next.text
          earlier.bom = next.bom
          refresh(earlier)
          continue
        }

        switch (hunk.type) {
          case "add": {
            const oldContent = ""
            const newContent =
              hunk.contents.length === 0 || hunk.contents.endsWith("\n") ? hunk.contents : `${hunk.contents}\n`
            const next = Bom.split(newContent)
            yield* check(filePath, yield* FileState.observe(filePath), "create")
            const diff = trimDiff(createTwoFilesPatch(filePath, filePath, oldContent, next.text))

            fileChanges.push({
              filePath,
              oldContent,
              newContent: next.text,
              type: "add",
              diff,
              ...count(oldContent, next.text),
              bom: next.bom,
              sections: [],
            })
            touched.set(FileLock.key(filePath), fileChanges[fileChanges.length - 1])
            break
          }

          case "update": {
            // Check if file exists for update
            const stats = yield* afs.stat(filePath).pipe(Effect.catch(() => Effect.succeed(undefined)))
            const before = stats && stats.type !== "Directory" ? yield* FileState.observe(filePath) : undefined
            if (!before) {
              return yield* Effect.fail(
                new Error(`apply_patch verification failed: Failed to read file to update: ${filePath}`),
              )
            }
            yield* check(filePath, before, "update")

            const source = Bom.decode(before.bytes)
            const next = yield* derive(filePath, [hunk], source)
            const diff = trimDiff(createTwoFilesPatch(filePath, filePath, source.text, next.text))

            const movePath = hunk.move_path ? path.resolve(instance.directory, hunk.move_path) : undefined
            yield* assertExternalDirectoryEffect(ctx, movePath)
            if (movePath) yield* assertOwnedPath(ctx, movePath)
            const moved = movePath && FileLock.key(movePath) !== FileLock.key(filePath) ? movePath : undefined
            if (moved && touched.has(FileLock.key(moved))) return yield* changedEarlier(moved)
            // Writing the moved file over another is a change to that one too.
            const target = moved ? yield* FileState.observe(moved) : undefined
            if (moved) yield* check(moved, target, "update")

            fileChanges.push({
              filePath,
              oldContent: source.text,
              newContent: next.text,
              type: hunk.move_path ? "move" : "update",
              movePath,
              diff,
              ...count(source.text, next.text),
              bom: next.bom,
              sections: [hunk],
              before,
              target,
            })
            touched.set(FileLock.key(filePath), moved ? "gone" : fileChanges[fileChanges.length - 1])
            if (moved) touched.set(FileLock.key(moved), fileChanges[fileChanges.length - 1])
            break
          }

          case "delete": {
            const before = yield* FileState.observe(filePath).pipe(
              Effect.flatMap((observed) =>
                observed ? Effect.succeed(observed) : Effect.fail(new Error(`File not found: ${filePath}`)),
              ),
              Effect.mapError((error) => new Error(`apply_patch verification failed: ${error.message}`)),
            )
            yield* check(filePath, before, "update")
            const contentToDelete = Bom.decode(before.bytes).text
            const deleteDiff = trimDiff(createTwoFilesPatch(filePath, filePath, contentToDelete, ""))

            const deletions = contentToDelete.split("\n").length

            fileChanges.push({
              filePath,
              oldContent: contentToDelete,
              newContent: "",
              type: "delete",
              diff: deleteDiff,
              additions: 0,
              deletions,
              bom: false,
              sections: [],
              before,
            })
            touched.set(FileLock.key(filePath), "gone")
            break
          }
        }
      }

      // Build per-file metadata for UI rendering (used for both permission and result)
      const files = () =>
        fileChanges.map((change) => ({
          filePath: change.filePath,
          relativePath: path.relative(instance.worktree, change.movePath ?? change.filePath).replaceAll("\\", "/"),
          type: change.type,
          patch: change.diff,
          additions: change.additions,
          deletions: change.deletions,
          movePath: change.movePath,
        }))

      // Check permissions if needed. Move targets are asked for too, so the asks for prompt and memory files see them.
      const relativePaths = fileChanges.map((c) => path.relative(instance.worktree, c.filePath).replaceAll("\\", "/"))
      const patterns = yield* Effect.forEach(
        [...fileChanges.map((c) => c.filePath), ...fileChanges.flatMap((c) => (c.movePath ? [c.movePath] : []))],
        (file) => editPatterns(ctx, instance.worktree, file),
      )
      yield* ctx.ask({
        permission: "edit",
        patterns: [...new Set(patterns.flat().map((file) => file.replaceAll("\\", "/")))],
        always: ["*"],
        metadata: {
          filepath: relativePaths.join(", "),
          diff: fileChanges.map((change) => change.diff + "\n").join(""),
          files: files(),
        },
      })

      // Apply the changes under every file's lock, never held across the ask. Each file is read again first and nothing
      // is written unless all pass: this session's own change since passes and the patch applies to the new text.
      const updates: Array<{ file: string; event: "add" | "change" | "unlink" }> = []
      const fileStates: FileState.Entry[] = []
      const title = typeof ctx.extra?.subagentTitle === "string" ? ctx.extra.subagentTitle : undefined
      yield* FileLock.withFiles(
        fileChanges.flatMap((change) => [change.filePath, ...(change.movePath ? [change.movePath] : [])]),
      )(
        Effect.gen(function* () {
          for (const change of fileChanges) {
            const current = yield* FileState.observe(change.filePath)
            if (!FileState.same(current?.stamp, change.before?.stamp)) {
              if (change.type === "add") yield* check(change.filePath, current, "create")
              else if (!current)
                return yield* Effect.fail(
                  new Error(`apply_patch verification failed: Failed to read file to update: ${change.filePath}`),
                )
              else yield* check(change.filePath, current, "update")
              if (current && (change.type === "update" || change.type === "move")) {
                const source = Bom.decode(current.bytes)
                const next = yield* derive(change.filePath, change.sections, source)
                change.oldContent = source.text
                change.newContent = next.text
                change.bom = next.bom
                refresh(change)
              }
            }
            if (change.movePath && FileLock.key(change.movePath) !== FileLock.key(change.filePath)) {
              const target = yield* FileState.observe(change.movePath)
              if (!FileState.same(target?.stamp, change.target?.stamp)) yield* check(change.movePath, target, "update")
            }
          }

          if (ctx.assertWritable)
            yield* ctx.assertWritable({
              files: fileChanges.flatMap((change) => [change.filePath, ...(change.movePath ? [change.movePath] : [])]),
            })

          for (const change of fileChanges) {
            const edited = change.type === "delete" ? undefined : (change.movePath ?? change.filePath)
            switch (change.type) {
              case "add":
                yield* FileLock.write(afs, change.filePath, Bom.join(change.newContent, change.bom))
                updates.push({ file: change.filePath, event: "add" })
                break

              case "update":
                yield* FileLock.write(afs, change.filePath, Bom.join(change.newContent, change.bom))
                updates.push({ file: change.filePath, event: "change" })
                break

              case "move":
                if (change.movePath) {
                  yield* FileLock.write(afs, change.movePath, Bom.join(change.newContent, change.bom))
                  yield* afs.remove(change.filePath)
                  updates.push({ file: change.filePath, event: "unlink" })
                  updates.push({ file: change.movePath, event: "add" })
                }
                break

              case "delete":
                yield* afs.remove(change.filePath)
                updates.push({ file: change.filePath, event: "unlink" })
                break
            }

            // A connect fix child starts no project tooling (CW-07): a formatter or language server runs the project's
            // code with the network, which a fix child must not have. Reading diagnostics already published starts none.
            if (edited && ctx.agent !== ConnectPolicy.FIX_AGENT) {
              if (yield* format.file(edited)) {
                yield* Bom.syncFile(afs, edited, change.bom)
              }
            }
            fileStates.push(yield* FileState.commit({ sessionID: ctx.sessionID, file: change.filePath, title }))
            if (change.movePath && FileLock.key(change.movePath) !== FileLock.key(change.filePath))
              fileStates.push(yield* FileState.commit({ sessionID: ctx.sessionID, file: change.movePath, title }))
            if (edited) {
              yield* events.publish(FileSystem.Event.Edited, {
                file: edited,
                sessionID: ctx.sessionID,
                agent: ctx.agent,
                messageID: ctx.messageID,
              })
            }
          }

          // Publish file change events
          for (const update of updates) {
            yield* events.publish(Watcher.Event.Updated, update)
          }
        }),
      )

      // Notify LSP of file changes and collect diagnostics
      for (const change of fileChanges) {
        if (change.type === "delete" || ctx.agent === ConnectPolicy.FIX_AGENT) continue
        const target = change.movePath ?? change.filePath
        yield* lsp.touchFile(target, "document")
      }
      const diagnostics = yield* lsp.diagnostics()

      // Generate output summary
      const summaryLines = fileChanges.map((change) => {
        if (change.type === "add") {
          return `A ${path.relative(instance.worktree, change.filePath).replaceAll("\\", "/")}`
        }
        if (change.type === "delete") {
          return `D ${path.relative(instance.worktree, change.filePath).replaceAll("\\", "/")}`
        }
        const target = change.movePath ?? change.filePath
        return `M ${path.relative(instance.worktree, target).replaceAll("\\", "/")}`
      })
      let output = `Success. Updated the following files:\n${summaryLines.join("\n")}`

      for (const change of fileChanges) {
        if (change.type === "delete") continue
        const target = change.movePath ?? change.filePath
        const block = LSP.Diagnostic.report(target, diagnostics[FSUtil.normalizePath(target)] ?? [])
        if (!block) continue
        const rel = path.relative(instance.worktree, target).replaceAll("\\", "/")
        output += `\n\nLSP errors detected in ${rel}, please fix:\n${block}`
      }
      const guarded = yield* instruction.guard(
        ctx.messages,
        fileChanges.flatMap((change) => (change.type === "delete" ? [] : [change.movePath ?? change.filePath])),
        ctx.messageID,
        SessionMemory.linking(ctx),
      )

      return {
        title: output,
        metadata: {
          diff: fileChanges.map((change) => change.diff).join("\n") + "\n",
          files: files(),
          diagnostics,
          fileStates,
          ...(recoveredMissingBegin ? { recoveredMissingBegin: true } : {}),
          ...(guarded.links.length ? { [Instruction.LINKS]: guarded.links } : {}),
        },
        output: guarded.text ? `${output}\n\n${guarded.text}` : output,
      }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(Effect.orDie),
    }
  }),
)
