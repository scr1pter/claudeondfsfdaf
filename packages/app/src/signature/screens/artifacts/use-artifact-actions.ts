import type { Artifact } from "@vectordevai/schema/artifact"
import { PublicSession } from "@vectordevai/schema/public-session"
import { createMediaQuery } from "@solid-primitives/media"
import { Schema } from "effect"
import { batch } from "solid-js"
import { useSessionLink } from "@/components/session/session-actions"
import { useFile } from "@/context/file"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { OPEN_PREVIEW } from "@/features/browser-agent/activity"
import { downloadResearch, type ReportFormat } from "@/features/research/report-download"
import { openSources } from "@/features/research/report-card"
import { useSessionLayout } from "@/pages/session/session-layout"
import { uuid } from "@/utils/uuid"
import type { PanelContext } from "../../registry/context"
import { imageBlob, saveBlob, type BodyLoader } from "./artifact-body"
import { fileName } from "./artifacts-model"
import { openInSession, type Cited, type SessionStep } from "./open"
import { useFolderData } from "./folder-data"

export type Notify = (text: string, failed?: boolean) => void

/** Where Open leads: a web address, a file tab, or nowhere (a report, or a picture with no page behind it). */
export function openTarget(item: Artifact.Info) {
  if (item.source.type === "file") return "editor"
  if (item.source.type === "report") return undefined
  return item.source.url && /^https?:/i.test(item.source.url) ? "browser" : undefined
}

/** The open session's file tabs, message box and drawers. Only for a pane inside a session. */
export function useSessionTarget() {
  const file = useFile()
  const prompt = usePrompt()
  const layout = useSessionLayout()
  return {
    ready: () => prompt.ready(),
    openFile(path: string) {
      const tab = file.tab(path)
      batch(() => {
        void layout.tabs().open(tab)
        layout.tabs().setActive(tab)
      })
      void file.load(path)
      // The button that opened it is gone, so the focus goes to the file's tab.
      setTimeout(() =>
        document
          .querySelector<HTMLElement>('[data-vxs-part="panel-strip"] [role="tab"][aria-selected="true"]')
          ?.focus(),
      )
    },
    addFile: (path: string) => prompt.context.add({ type: "file", path }),
    /** For something still to be loaded: it goes into this session's box, also when another is open by then. */
    draft() {
      const draft = prompt.capture()
      return (part: { filename: string; mime: string; dataUrl: string }) =>
        draft.set([...draft.current(), { type: "image", id: uuid(), ...part }], draft.cursor())
    },
  }
}

export function useArtifactActions(input: {
  ctx: PanelContext
  loader: BodyLoader
  title(item: Artifact.Info): string
  notify: Notify
  /** Undefined on the full screen, which goes to the artifact's own session for these. */
  target?: ReturnType<typeof useSessionTarget>
}) {
  const sdk = useSDK()
  const data = useFolderData()
  const session = useSessionLink()
  // Below this the side panel lies over the chat (panel-host.css), and what these bring to the session would be behind it.
  const wide = createMediaQuery("(min-width: 768px)")
  const t = input.ctx.t

  const attempt = (run: Promise<unknown>, done?: string) =>
    run.then(
      () => {
        if (done) input.notify(done)
      },
      () => input.notify(t("vxs.artifacts.failed"), true),
    )

  const picture = async (item: Artifact.Info) => {
    const body = await input.loader.load(item, new AbortController().signal)
    if (body.type !== "image") throw new Error("The artifact has no picture")
    return body.url
  }

  const report = (runID: string, format: ReportFormat) =>
    void attempt(
      sdk()
        .client.memory.research.get({ runID }, { throwOnError: true })
        .then((result) =>
          downloadResearch(sdk().client, {
            runID,
            question: result.data.run.question,
            created: result.data.run.created_at,
            format,
          }),
        )
        .then((file) => input.notify(t("vxs.artifacts.saved", { file }))),
    )

  const away = (item: Artifact.Info, then: SessionStep, cited?: Cited) =>
    openInSession(input.ctx, {
      href: session.href(item.sessionID),
      sessionID: item.sessionID,
      id: item.id,
      then,
      cited,
    })

  return {
    ready: () => input.target?.ready() ?? true,
    /** Whether Open, Add to chat and Sources can lead anywhere from here. */
    reaches: () => !!input.target || wide(),
    open(item: Artifact.Info) {
      if (!input.target) {
        away(item, "open")
        return
      }
      if (item.source.type === "file") {
        input.target.openFile(item.source.path)
        return
      }
      if (openTarget(item) !== "browser" || item.source.type === "report") return
      window.dispatchEvent(new CustomEvent(OPEN_PREVIEW, { detail: { url: item.source.url } }))
    },
    download(item: Artifact.Info) {
      if (item.source.type === "report") {
        report(item.source.runID, "markdown")
        return
      }
      const name = fileName(item, input.title(item))
      const blob = item.source.type === "file" ? input.loader.file(item.source.path) : picture(item).then(imageBlob)
      void attempt(
        blob.then((value) => {
          if (!value) return input.notify(t("vxs.artifacts.body.missing"), true)
          saveBlob(value, name)
          input.notify(t("vxs.artifacts.saved", { file: name }))
        }),
      )
    },
    downloadReport: report,
    /**
     * Copies the link to the message in a session that is already public, if its public copy is sure to hold it. A
     * session that is not shared gets the share dialog, which asks first.
     */
    copy(item: Artifact.Info) {
      const sessionID = item.sessionID
      const from = input.ctx.pathname()
      void attempt(
        (async () => {
          const share = (await sdk().client.session.get({ sessionID }, { throwOnError: true })).data.share
          if (!share) {
            if (input.ctx.pathname() === from) session.share(sessionID)
            return
          }
          // The preview is what would be public now. Only a copy that follows the session has all of it, and only once
          // it was sent after the artifact was made: a one-time copy can end anywhere, and does not say where.
          const follows =
            Schema.is(PublicSession.Info)(share) &&
            share.updates &&
            share.expiresAt > Date.now() &&
            share.updatedAt >= item.updated
          const archive = follows
            ? (await sdk().client.session.sharePreview({ sessionID }, { throwOnError: false })).data
            : undefined
          const index = archive?.messages.findIndex((message) => message.id === item.messageID) ?? -1
          if (index < 0) return input.notify(t("vxs.artifacts.copy.absent"), true)
          await navigator.clipboard.writeText(`${share.url}#message-${index + 1}`)
          input.notify(t("vxs.artifacts.copied"))
        })(),
      )
    },
    addToChat(item: Artifact.Info) {
      const source = item.source
      const target = input.target
      const added = t("vxs.artifacts.added")
      if (!target) {
        away(item, "chat")
        return
      }
      if (source.type === "file") {
        target.addFile(source.path)
        input.notify(added)
        return
      }
      const filename = fileName(item, input.title(item))
      const attach = target.draft()
      if (source.type !== "report") {
        void attempt(
          picture(item).then((dataUrl) =>
            attach({ filename, mime: /^data:([^;]+)/.exec(dataUrl)?.[1] ?? "image/png", dataUrl }),
          ),
          added,
        )
        return
      }
      void attempt(
        (async () => {
          const result = await sdk().client.memory.research.export(
            { runID: source.runID, format: "markdown" },
            { parseAs: "text", throwOnError: true },
          )
          const text: unknown = result.data
          if (typeof text !== "string") throw new Error("The report did not arrive as text")
          const bytes = Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join("")
          attach({ filename, mime: "text/plain", dataUrl: `data:text/plain;base64,${btoa(bytes)}` })
        })(),
        added,
      )
    },
    /** The transcript scrolls to a person's message, so this goes to the one that led to the artifact. */
    async showInSession(item: Artifact.Info) {
      const from = input.ctx.pathname()
      const loaded = data.message(item.sessionID)?.find((message) => message.id === item.messageID)
      const message =
        loaded ??
        (
          await sdk()
            .client.session.message({ sessionID: item.sessionID, messageID: item.messageID }, { throwOnError: false })
            .catch(() => undefined)
        )?.data?.info
      // A helper's message is in the helper's session: the person's message before it is the one that led there.
      const before = data
        .message(item.sessionID)
        ?.findLast((entry) => entry.role === "user" && entry.time.created <= item.created)
      const id = message?.role === "assistant" ? message.parentID : (message ?? before)?.id
      // The person went somewhere else while the message was read.
      if (input.ctx.pathname() !== from) return
      input.ctx.navigate(`${session.href(item.sessionID)}${id ? `#message-${id}` : ""}`)
    },
    sources(item: Artifact.Info, cited?: Cited) {
      if (item.source.type !== "report") return
      // The drawer lists the open session's research only.
      if (!input.target || item.sessionID !== input.ctx.session?.id) {
        away(item, "sources", cited)
        return
      }
      openSources({ sessionID: item.sessionID, runID: item.source.runID, ...cited })
    },
    async forget(runID: string) {
      const done = await sdk()
        .client.memory.research.forget({ runID }, { throwOnError: true })
        .then(
          () => true,
          () => false,
        )
      input.notify(t(done ? "vxs.artifacts.report.forgotten" : "vxs.artifacts.failed"), !done)
      return done
    },
  }
}

export type ArtifactActions = ReturnType<typeof useArtifactActions>
