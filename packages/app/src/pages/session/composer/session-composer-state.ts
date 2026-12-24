import { createEffect, createMemo, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { PermissionRequest, QuestionRequest, Todo } from "@vectordevai/sdk/v2"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { useParams } from "@solidjs/router"
import { showToast } from "@/utils/toast"
import { useServerSync } from "@/context/server-sync"
import { useLanguage } from "@/context/language"
import { usePermission } from "@/context/permission"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { canConfirmConnectWrite } from "@/features/connect/consent"
import { sessionPermissionRequest, sessionQuestionRequest } from "./session-request-tree"

export const todoState = (input: {
  count: number
  done: boolean
  live: boolean
}): "hide" | "clear" | "open" | "close" => {
  if (input.count === 0) return "hide"
  if (!input.live) return "clear"
  if (!input.done) return "open"
  return "close"
}

export const todoDockAtBoundary = (state: ReturnType<typeof todoState>) => state === "open"

const idle = { type: "idle" as const }

export function createSessionComposerController(options?: { closeMs?: number | (() => number) }) {
  const params = useParams()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const language = useLanguage()
  const permission = usePermission()

  const questionRequest = createMemo((): QuestionRequest | undefined => {
    return sessionQuestionRequest(sync().data.session, sync().data.question, params.id)
  })

  const permissionRequest = createMemo((): PermissionRequest | undefined => {
    return sessionPermissionRequest(sync().data.session, sync().data.permission, params.id, (item) => {
      return !permission.autoResponds(item, sdk().directory)
    })
  })

  const blocked = createMemo(() => {
    const id = params.id
    if (!id) return false
    return !!permissionRequest() || !!questionRequest()
  })
  const computerPending = createMemo(
    () => PermissionPolicy.handsAsk(permissionRequest()?.permission) && !questionRequest(),
  )
  const promptAllowed = createMemo(() => !blocked() || computerPending())

  const todos = createMemo((): Todo[] => {
    const id = params.id
    if (!id) return []
    return serverSync().session.data.todo[id] ?? []
  })

  const done = createMemo(
    () => todos().length > 0 && todos().every((todo) => todo.status === "completed" || todo.status === "cancelled"),
  )

  const live = createMemo(() => sync().data.session_working(params.id ?? "") || blocked())

  const [store, setStore] = createStore({
    sessionID: params.id,
    responding: undefined as string | undefined,
    accepted: undefined as string | undefined,
    dock: todos().length > 0 && !done() && live(),
    closing: false,
    opening: false,
  })

  const permissionResponding = createMemo(() => {
    const perm = permissionRequest()
    if (!perm) return false
    return store.responding === perm.id
  })

  createEffect(
    on(
      () => permissionRequest()?.id,
      () => setStore("accepted", undefined),
    ),
  )

  const decide = (response: "once" | "always" | "reject", requestID: string) => {
    const perm = permissionRequest()
    if (!perm || perm.id !== requestID) return
    if (store.responding === perm.id) return

    const connect = PermissionPolicy.requiresConnectConfirmation(perm.permission)
    if (connect && response !== "reject" && (response !== "once" || !canConfirmConnectWrite(perm))) return

    if (connect || PermissionPolicy.handsAsk(perm.permission)) {
      if (store.accepted === perm.id) return Promise.resolve(true)
      setStore("responding", perm.id)
      return sdk()
        .client.permission.reply(
          { requestID: perm.id, reply: response, ...(connect && response === "once" ? { confirm: true } : {}) },
          { throwOnError: true },
        )
        .then(() => {
          if (permissionRequest()?.id === perm.id) setStore("accepted", perm.id)
          return true
        })
        .catch((err: unknown) => {
          const description = err instanceof Error ? err.message : String(err)
          showToast({ title: language.t("common.requestFailed"), description })
          return false
        })
        .finally(() => {
          setStore("responding", (id) => (id === perm.id ? undefined : id))
        })
    }

    // Answered already: the engine's word that the question is settled is on its way.
    if (store.accepted === perm.id) return
    setStore("responding", perm.id)
    sdk()
      .client.permission.respond({ sessionID: perm.sessionID, permissionID: perm.id, response })
      .then(() => {
        if (permissionRequest()?.id === perm.id) setStore("accepted", perm.id)
      })
      .catch((err: unknown) => {
        // Another window, a phone or Stop answered it first, and that answer counts.
        if (isStatus(err, 404)) return void showToast({ title: language.t("session.permission.answered") })
        const description = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description })
      })
      .finally(() => {
        setStore("responding", (id) => (id === perm.id ? undefined : id))
      })
  }

  let timer: number | undefined
  let raf: number | undefined

  const closeMs = () => {
    const value = options?.closeMs
    if (typeof value === "function") return Math.max(0, value())
    if (typeof value === "number") return Math.max(0, value)
    return 400
  }

  const scheduleClose = () => {
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      setStore({ dock: false, closing: false })
      timer = undefined
    }, closeMs())
  }

  // Keep stale turn todos from reopening if the model never clears them.
  const clear = () => {
    const id = params.id
    if (!id) return
    sync().set("todo", id, [])
  }

  createEffect(
    on(
      () => [params.id, todos().length, done(), live()] as const,
      ([id, count, complete, active], previous) => {
        if (raf) cancelAnimationFrame(raf)
        raf = undefined

        const next = todoState({
          count,
          done: complete,
          live: active,
        })

        if (!previous || previous[0] !== id) {
          if (timer) window.clearTimeout(timer)
          timer = undefined
          setStore({ sessionID: id, dock: todoDockAtBoundary(next), closing: false, opening: false })
          if (next === "clear") clear()
          return
        }

        if (next === "hide") {
          if (timer) window.clearTimeout(timer)
          timer = undefined
          setStore({ dock: false, closing: false, opening: false })
          return
        }

        if (next === "clear") {
          if (timer) window.clearTimeout(timer)
          timer = undefined
          clear()
          return
        }

        if (next === "open") {
          if (timer) window.clearTimeout(timer)
          timer = undefined
          const hidden = !store.dock || store.closing
          setStore({ dock: true, closing: false })
          if (hidden) {
            setStore("opening", true)
            raf = requestAnimationFrame(() => {
              setStore("opening", false)
              raf = undefined
            })
            return
          }
          setStore("opening", false)
          return
        }

        setStore({ dock: true, opening: false, closing: true })
        if (!timer) scheduleClose()
      },
    ),
  )

  onCleanup(() => {
    if (!timer) return
    window.clearTimeout(timer)
  })

  onCleanup(() => {
    if (!raf) return
    cancelAnimationFrame(raf)
  })

  return {
    blocked,
    computerPending,
    promptAllowed,
    questionRequest,
    permissionRequest,
    permissionResponding,
    decide,
    todos,
    dock: () =>
      store.sessionID === params.id
        ? store.dock
        : todoDockAtBoundary(todoState({ count: todos().length, done: done(), live: live() })),
    closing: () => store.sessionID === params.id && store.closing,
    opening: () => store.sessionID === params.id && store.opening,
  }
}

export type SessionComposerController = ReturnType<typeof createSessionComposerController>

/** Whether the engine answered a call with this status (the SDK keeps it in the error's cause). */
function isStatus(error: unknown, status: number) {
  if (!(error instanceof Error) || typeof error.cause !== "object" || error.cause === null) return false
  return "status" in error.cause && error.cause.status === status
}
