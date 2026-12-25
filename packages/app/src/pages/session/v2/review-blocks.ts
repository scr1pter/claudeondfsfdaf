import type { SessionReviewBlockActions } from "@vectordevai/session-ui/v2/session-review-blocks-v2"
import { selectionFromLines } from "@/context/file"
import { useLanguage } from "@/context/language"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import {
  blockReferenceDiff,
  blockRefusal,
  blockUnanswered,
  fileFromFolder,
} from "@/pages/session/v2/review-blocks-model"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"

const NOTICE_MS = 12_000

/**
 * Undo and redo of single blocks in the Changes view. Undone where the diff compares the working tree with, by the
 * engine and against the file on disk; asked to redo by putting the block in the composer, which sends nothing.
 */
export function createReviewBlockActions(input: {
  /** What the diffs on screen are compared with. */
  source: () => "git" | "branch" | "turn"
  sessionID: () => string | undefined
  /** The message whose changes the last turn's diffs are. */
  messageID: () => string | undefined
  /** False in a conversation that takes no message, such as a helper's. */
  composer: () => boolean
  focusComposer: VoidFunction
  refresh: () => Promise<unknown>
}): () => SessionReviewBlockActions | undefined {
  const sdk = useSDK()
  const sync = useSync()
  const prompt = usePrompt()
  const language = useLanguage()

  const refused = (error: unknown, source?: ReturnType<typeof input.source>) => {
    const lost = blockUnanswered(error)
    const key = lost ? "session.review.block.unanswered" : blockRefusal(error, source)
    showToast({
      variant: "error",
      title: language.t(lost ? "session.review.block.unanswered.title" : "session.review.block.refused.title"),
      description: key
        ? language.t(key)
        : formatServerError(error, language.t, language.t("session.review.block.refused.unknown")),
      duration: NOTICE_MS,
    })
    // What is on screen may be why, so draw it again.
    return input.refresh()
  }

  const restore = (client: ReturnType<typeof sdk>["client"], undone: { id: string; file: string }) =>
    client.file
      .undoRestore(undone)
      .then((res) => {
        if (res.error || !res.data) throw res.error
        showToast({ variant: "success", title: language.t("session.review.block.restored"), description: undone.file })
        return input.refresh()
      })
      .catch((error: unknown) => refused(error))

  const undo: SessionReviewBlockActions["onUndo"] = (block) => {
    // The notice outlives the view, so it keeps the folder it belongs to.
    const client = sdk().client
    const source = input.source()
    return client.file
      .undo({ ...block, source, sessionID: input.sessionID(), messageID: input.messageID() })
      .then((res) => {
        const undone = res.data
        if (res.error || !undone) throw res.error
        showToast({
          variant: "success",
          title: language.t(`session.review.block.undone.${undone.change}`),
          description: undone.file,
          duration: NOTICE_MS,
          actions: [
            { label: language.t("session.review.block.undoAgain"), onClick: () => void restore(client, undone) },
          ],
        })
        return input.refresh()
      })
      .catch((error: unknown) => refused(error, source))
      .then(() => undefined)
  }

  const redo: SessionReviewBlockActions["onRedo"] = (part) => {
    prompt.context.add({
      type: "file",
      path: fileFromFolder(part.file, sync().data.path),
      selection: selectionFromLines(part.lines),
      comment: language.t("session.review.block.redo"),
      commentOrigin: "review",
      diff: blockReferenceDiff(part.diff),
    })
    const caret = getSelection()?.anchorNode ?? null
    input.focusComposer()
    const editor = document.activeElement
    // A caret that was in the draft stays where it was; otherwise the browser would put it before the draft.
    if (!(editor instanceof HTMLElement) || !editor.isContentEditable || editor.contains(caret)) return
    getSelection()?.selectAllChildren(editor)
    getSelection()?.collapseToEnd()
  }

  return () => {
    // Without Git there are no snapshots either, so nothing says what a block was before.
    if (sync().project?.vcs !== "git") return
    const working = Object.values(sync().data.session_status).some((status) => status && status.type !== "idle")
    return {
      blocked: working ? language.t("session.review.block.blocked") : undefined,
      onUndo: undo,
      onRedo: input.composer() ? redo : undefined,
    }
  }
}
