// Inspect's state and actions, apart from how they are drawn: the device the page is shown as, picking on it, and the
// logs under it.
//
// The page is a native view over everything the app draws. So an element is picked in the page itself, by the desktop's
// own picker, with the buttons beside the page; and everything Inspect draws on the page (a pick's number, its note, an
// area) is drawn on a picture of it, while the page is hidden.
import { batch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useCommand } from "@/context/command"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { showToast } from "@/utils/toast"
import type { BrowserController } from "../controller"
import { addressParts } from "../browser-state"
import { browserControl, browserRuns, setBrowserView, sideView, surface } from "../control-store"
import { TO_CHAT } from "../to-chat"
import { pageLogsApi, pickerApi, type Picked, type Refusal } from "./desktop"
import { deviceFrame, type DeviceId, type Frame, type Rect, type Zoom } from "./devices"
import { onPickEscape } from "./escape"
import { consoleRows, networkRows, rowLabel, type ConsoleRow, type LogRow, type NetworkRow } from "./logs"
import { areaParts, attachmentsOf, elementParts, logPart, splitAttachments, withNote } from "./report"
import { createServerLog } from "./server-log"
import { inspectSettings, setCleared, setInspect, wasChipRemoved, type Tool } from "./store"

export const PICK_COMMAND = "browser.pickElement"
/** The logs are read again this often: while their rows are on screen, and for the number of errors alone. */
const POLL_MS = { rows: 1_000, errors: 4_000 }
/** The buttons of pick mode stand under the page while it is live, since nothing can be drawn over it. */
const PALETTE_ROOM = 52
/** The page's new size has to be painted before a picture of it is taken. */
const PAINT_MS = 80

export type Inspect = ReturnType<typeof createInspect>

const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, PAINT_MS))),
  )

/** An area cut out of a picture of a page this wide, or undefined when the picture cannot be read. */
async function cut(shot: string, area: Rect, width: number) {
  const image = new Image()
  image.src = shot
  return image
    .decode()
    .then(() => {
      const scale = image.naturalWidth / width
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(area.width * scale))
      canvas.height = Math.max(1, Math.round(area.height * scale))
      const at = [area.x, area.y, area.width, area.height].map((value) => value * scale)
      canvas.getContext("2d")?.drawImage(image, at[0]!, at[1]!, at[2]!, at[3]!, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL("image/png")
    })
    .catch(() => undefined)
}

export function createInspect(browser: BrowserController) {
  const prompt = usePrompt()
  const sdk = useSDK()
  const sync = useSync()
  const command = useCommand()
  const picker = pickerApi()
  const key = browser.sessionKey
  const settings = () => inspectSettings(key)
  /** The browser's own window has no chat beside it to send anything to. */
  const available = !surface()
  const active = () => available && browserControl(key).view === "inspect"
  const [room, setRoom] = createStore({ width: 0, height: 0 })
  const [pick, setPick] = createStore({
    on: false,
    by: "element" as "element" | "area",
    /** The desktop's picker is on, in the live page. */
    aiming: false,
    /** The page as it was when it was hidden, for drawing on. */
    shot: undefined as string | undefined,
    /** The files of what was picked since the page was last live. */
    picked: [] as string[],
    /** The file the note is for. */
    note: undefined as string | undefined,
    /** An area being drawn. */
    area: undefined as Rect | undefined,
  })

  const logs = pageLogsApi()
  const [rows, setRows] = createStore({
    console: [] as ConsoleRow[],
    network: [] as NetworkRow[],
    page: "",
    /** How far the desktop can zoom this page now. */
    zoom: undefined as Zoom | undefined,
  })

  // ---- The page as a device ----
  const reserve = () => (pick.aiming ? PALETTE_ROOM : 0)
  const frame = createMemo((): Frame => {
    if (active())
      return deviceFrame({
        device: settings().device,
        rotated: settings().rotated,
        room: { width: room.width, height: room.height - reserve() },
        zoom: rows.zoom,
      })
    // The plain page, inside its 2 px edge.
    const page = { width: Math.max(1, room.width - 4), height: Math.max(1, room.height - 4 - reserve()) }
    return { page, ...page, scale: 1, radius: 0 }
  })
  const framed = () => active() && !browser.blank() && room.width > 0
  createEffect(() =>
    browser.setDevice(
      framed()
        ? { ...frame().page, zoom: frame().scale, radius: frame().radius, ...(settings().light ? { light: true } : {}) }
        : undefined,
    ),
  )

  // ---- Picking ----
  // Each start, stop and change of picking is a turn: what an earlier one was waiting for no longer counts.
  let turn = 0
  /**
   * The turn whose pick was asked of the desktop. It says that a pick has stopped before it answers the ask to stop it,
   * so once that answer is here, a "stopped" is of the pick asked for next.
   */
  let begun = -1
  let stopping: Promise<unknown> | undefined
  const pickable = () =>
    (available || !!picker) &&
    browser.desktop &&
    !browser.blank() &&
    !browser.unshared() &&
    browser.phase() !== "driving"
  const refused = (reason: Refusal) =>
    showToast({
      variant: "error",
      title: browser.t("vxs.inspect.pick.failed"),
      description: browser.t(`vxs.inspect.pick.failed.${reason}`),
    })
  const stopAiming = () => {
    if (pick.aiming)
      stopping = picker?.previewInspect({ contextId: browser.contextId, command: "stopPick" }).catch(() => undefined)
    setPick("aiming", false)
  }
  const leave = () => {
    if (!pick.on) return
    turn++
    batch(() => {
      stopAiming()
      setPick({ on: false, shot: undefined, picked: [], note: undefined, area: undefined })
      browser.cover("pick", false)
    })
  }
  /** Hides the page behind a picture of itself. */
  const freeze = async () => {
    const mine = ++turn
    batch(() => {
      stopAiming()
      browser.cover("pick", false)
    })
    await painted()
    if (mine !== turn) return
    const shot = await browser.shoot()
    if (mine !== turn) return
    if (!shot) return leave()
    batch(() => {
      setPick("shot", shot)
      browser.cover("pick", true)
    })
  }
  /** Shows the live page again with the desktop's picker on it. */
  const aim = async () => {
    if (!picker) return
    const mine = ++turn
    batch(() => {
      setPick({ by: "element", aiming: true, shot: undefined, picked: [], note: undefined, area: undefined })
      browser.cover("pick", false)
    })
    await painted()
    await stopping
    if (mine !== turn) return
    begun = mine
    const answer = await picker
      .previewInspect({ contextId: browser.contextId, command: "pick", root: sdk().directory })
      .catch(() => ({ ok: false as const, reason: "failed" as const }))
    if (mine !== turn || answer.ok) return
    refused(answer.reason)
    leave()
  }
  const byArea = () => {
    setPick({ by: "area", note: undefined, area: undefined, ...(pick.shot ? {} : { picked: [] }) })
    return pick.shot ? undefined : void freeze()
  }
  const start = () => {
    if (!pickable()) return
    // The full view's chat is a card on the page: picking starts back beside the chat it goes into, unless the card is a
    // copy of the app of its own, which is handed what is picked.
    if (browserRuns(key) && !browser.otherChat()) setBrowserView(key, sideView(key))
    setPick("on", true)
    if (picker) return void aim()
    byArea()
  }
  const picked = (found: Picked, more: boolean) => {
    const parts = elementParts(found.text, found.shot)
    if (!browser.give("pick", parts)) return
    // In another copy's message there is nothing to note or number here.
    if (browser.otherChat()) {
      if (more) return
      leave()
      return browser.write()
    }
    setPick("picked", (ids) => [...ids, parts[0]!.id])
    if (more) return
    setPick("note", parts[0]!.id)
    void freeze()
  }
  /** An area is on its way into the message: a second Enter does not send it twice. */
  let cutting = false
  const pickArea = async (area: Rect) => {
    const shot = pick.shot
    if (cutting) return
    if (!shot || area.width < 4 || area.height < 4) return void setPick("area", undefined)
    cutting = true
    const page = frame().page
    const mine = turn
    const parts = areaParts({
      page: browser.front()?.url ?? "",
      rect: area,
      size: page,
      shot: await cut(shot, area, page.width),
    })
    cutting = false
    if (mine !== turn) return
    batch(() => {
      if (!browser.give("area", parts)) return
      setPick({ area: undefined, picked: [...pick.picked, parts[0]!.id], note: parts[0]!.id })
    })
  }
  const chips = createMemo(() => (pick.on ? splitAttachments(attachmentsOf(prompt.current())).chips : []))
  /** What was picked on the page as it is shown now, while its chip is still in the message. */
  const pins = createMemo(() =>
    chips().flatMap((chip) =>
      pick.picked.includes(chip.part.id) && chip.report.box
        ? [{ id: chip.part.id, box: chip.report.box, number: chip.number ?? 1, report: chip.report }]
        : [],
    ),
  )
  const pin = (id: string | undefined) => pins().find((item) => item.id === id)
  const noted = () => pin(pick.note)
  /** The note is kept with its pick as it is typed, so nothing that ends picking or sends the message loses it. */
  const draftNote = (id: string, text: string) =>
    prompt.set(
      prompt.current().map((part) => (part.type === "image" && part.id === id ? withNote(part, text) : part)),
      prompt.cursor(),
    )
  const saveNote = (send: boolean) => {
    setPick("note", undefined)
    if (!send) return
    leave()
    // The note goes to the agent, also when the box was turned to the terminal after the pick.
    prompt.capture().setShell(false)
    // The composer's own button: it queues while Vector works, and says why when a message cannot go.
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-action="prompt-submit"]')?.click())
  }

  onMount(() => {
    const stop = picker?.onPreviewInspect((event) => {
      if (event.contextId !== browser.contextId || !pick.aiming) return
      if (event.type === "picked") return picked(event.picked, event.more)
      // Picking goes on: only this field is never read.
      if (event.type === "refused")
        return void showToast({
          variant: "error",
          title: browser.t("vxs.inspect.pick.never"),
          description: browser.t("vxs.inspect.pick.never.hint"),
        })
      if (event.type !== "stopped" || event.reason === "picked" || begun !== turn) return
      // They made the tab private themselves: picking is over, and nothing went wrong.
      if (event.reason !== "user" && event.reason !== "private") refused(event.reason)
      leave()
    })
    onCleanup(() => stop?.())
  })
  onCleanup(leave)
  onCleanup(
    onPickEscape({
      active: () => pick.on,
      leave,
      note: () => !!pick.note,
      closeNote: () => setPick("note", undefined),
    }),
  )
  // Another page, or Vector at work on this one, ends it.
  createEffect(on([pickable, () => browser.front()?.id, () => browser.front()?.url], leave, { defer: true }))
  // So does sending the message it was for: a new one is in the chat, or a queued one left the composer at once with its
  // text and its picks.
  // The conversation can still be on its way while the user picks, and its coming is no message sent.
  const asked = createMemo(() => {
    const id = browser.contextId
    const last = (sync().data.message[id] ?? []).findLast((message) => message.role === "user")?.id
    return { read: sync().session.whole(id), last }
  })
  createEffect(on(asked, (now, was) => was?.read && now.last !== was.last && leave(), { defer: true }))
  // A pick whose chip the user took away was not sent: they go on picking.
  const inMessage = createMemo(() => prompt.current().flatMap((part) => (part.type === "image" ? [part.id] : [])))
  createEffect(
    on(inMessage, (now, was) => {
      const gone = pick.picked.filter((id) => was?.includes(id) && !now.includes(id))
      if (gone.some((id) => !wasChipRemoved(id))) leave()
    }),
  )
  // The page is laid out anew at another size or drawn in light, so nothing drawn on it holds. A memo: the drawer's tab and whether it is
  // open are in the same store, and the page's picture only grows or shrinks with them.
  const layout = createMemo(() => {
    if (browserRuns(key)) return "run"
    const own = active() && settings().device !== "fit"
    const size = own ? `${settings().device} ${settings().rotated}` : `${active()} ${room.width} ${room.height}`
    return `${size} ${settings().light}`
  })
  createEffect(
    on(
      layout,
      (now) => {
        if (!pick.on) return
        if (now === "run") return leave()
        const timer = setTimeout(() => {
          if (pick.by === "element" && picker) return void aim()
          setPick({ picked: [], note: undefined, area: undefined })
          void freeze()
        }, 150)
        onCleanup(() => clearTimeout(timer))
      },
      { defer: true },
    ),
  )
  // The desktop cannot scale the page, or can again, while it is shown as a picture of the old layout: a mark
  // or an area on that picture would be at another place of the page.
  createEffect(
    on(
      () => [rows.zoom?.least, rows.zoom?.most, frame().page.width, frame().page.height] as const,
      (now, was) => {
        const held = now[0] !== was?.[0] || now[1] !== was?.[1]
        const moved = now[2] !== was?.[2] || now[3] !== was?.[3]
        if (held && moved) leave()
      },
      { defer: true },
    ),
  )
  command.register("vector-browser-inspect", () => [
    {
      id: PICK_COMMAND,
      title: browser.t("vxs.browser.pick"),
      category: browser.t("vxs.browser.label"),
      keybind: TO_CHAT.pick.keys,
      disabled: !pickable(),
      onSelect: () => (pick.on ? leave() : start()),
    },
  ])

  // ---- The logs ----
  /** Counts the pages whose rows were shown: what was read of the one before is not this one's. */
  const pages = { count: 0 }
  const read = () => {
    const id = browser.front()?.id
    const page = pages.count
    return logs?.read(browser.contextId, id || undefined).then(
      (found) => {
        if (page !== pages.count) return
        setRows("console", reconcile(consoleRows(found), { key: "id" }))
        setRows("network", reconcile(networkRows(found), { key: "id" }))
        setRows({ page: found.url, zoom: found.zoom })
      },
      () => undefined,
    )
  }
  // Rows that were logged while a tab was private, or by another tab, are gone before this one's are read, however long
  // that takes. The desktop forgets the private ones itself when the tab is shared.
  createEffect(
    on([active, browser.blank, () => browser.front()?.id, () => !!browser.front()?.private], ([on, blank]) => {
      pages.count++
      setRows({ console: [], network: [], page: "", ...(on && !blank ? {} : { zoom: undefined }) })
    }),
  )
  createEffect(
    on(
      [active, browser.blank, () => browser.front()?.id, () => browser.front()?.url, () => !!browser.front()?.private],
      ([on, blank]) => {
        if (on && !blank) void read()
      },
    ),
  )
  const listed = createMemo(() => settings().open && settings().tool !== "server")
  createEffect(() => {
    if (!logs || !active() || browser.blank()) return
    if (listed()) void read()
    const timer = setInterval(
      () => (document.hidden ? undefined : void read()),
      listed() ? POLL_MS.rows : POLL_MS.errors,
    )
    onCleanup(() => clearInterval(timer))
  })
  const started = createMemo(() =>
    browser.servers.rows().flatMap((row) => {
      const terminal = row.terminal()
      return terminal ? [{ name: row.name, port: row.port, terminal }] : []
    }),
  )
  /** The started server the page in front is on. */
  const pageServer = () => {
    const url = browser.front()?.url ?? ""
    if (!addressParts(url).local) return undefined
    return started().find((server) => server.port === `:${new URL(url).port}`)
  }
  /** Whose output is shown: the one asked for, until the page moves to another server; else the page's own. */
  const source = createMemo(() => {
    const wanted = settings().server
    const own = pageServer()
    const chosen = started().find((server) => server.name === wanted?.name)
    if (chosen && (!own || own.name === wanted?.page)) return chosen
    return own ?? started()[0]
  })
  const serverLog = createServerLog({
    server: () => (active() && settings().open && settings().tool === "server" ? source() : undefined),
  })
  const shown = <Row extends { id: string }>(list: readonly Row[], cleared: readonly string[]) =>
    list.filter((row) => !cleared.includes(row.id))
  const tab = () => browser.front()?.id ?? ""
  const consoleShown = createMemo(() => shown(rows.console, settings().cleared.console[tab()] ?? []))
  const networkShown = createMemo(() => shown(rows.network, settings().cleared.network[tab()] ?? []))
  const [selected, setSelected] = createSignal<string>()
  const list = (): readonly LogRow[] => {
    if (settings().tool === "console") return consoleShown()
    return settings().tool === "network" ? networkShown() : serverLog.rows()
  }
  // Which file each row became, so a row is in the message once.
  const sent = new Map<string, string>()

  return {
    active,
    available,
    toggle: () => setBrowserView(key, active() ? "beside" : "inspect"),
    // The device
    device: () => settings().device,
    rotated: () => settings().rotated,
    setDevice: (device: DeviceId) => setInspect(key, { device, rotated: false }),
    rotate: () => setInspect(key, { rotated: !settings().rotated }),
    light: () => settings().light,
    toggleLight: () => setInspect(key, { light: !settings().light }),
    frame,
    framed,
    room,
    setRoom: (element: HTMLElement) => {
      const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight })
      onMount(() => {
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        onCleanup(() => observer.disconnect())
      })
    },
    reserve,
    // Picking
    pick,
    pickable,
    canPickElement: !!picker,
    /** An area is drawn beside the message it goes into. */
    canPickArea: () => !browser.otherChat(),
    togglePick: () => (pick.on ? leave() : start()),
    leave,
    byElement: () => void aim(),
    byArea,
    setArea: (area: Rect | undefined) => setPick("area", area),
    pickArea: (area: Rect) => void pickArea(area),
    pins,
    pin,
    noted,
    openNote: (id: string) => setPick("note", id),
    closeNote: () => setPick("note", undefined),
    draftNote,
    saveNote,
    // The drawer
    open: () => settings().open,
    tool: () => settings().tool,
    setTool: (tool: Tool) => setInspect(key, { tool, open: true }),
    setOpen: (open: boolean) => setInspect(key, { open }),
    rows: list,
    errors: () => consoleShown().filter((row) => row.level === "error").length,
    clear: () => {
      const tool = settings().tool
      setSelected(undefined)
      if (tool === "server") return serverLog.clear()
      setCleared(
        key,
        tool,
        tab(),
        rows[tool].map((row) => row.id),
      )
    },
    selected: () => list().find((row) => row.id === selected()),
    select: (id: string) => setSelected((now) => (now === id ? undefined : id)),
    /** The started servers, when there is more than one to choose from. */
    sources: () => (started().length > 1 ? started().map((server) => server.name) : []),
    source: () => source()?.name,
    setSource: (name: string) => setInspect(key, { server: { name, page: pageServer()?.name } }),
    serverFailed: () => settings().tool === "server" && serverLog.failed(),
    /** Another session's page is on this site, so the desktop shows this one at full size. */
    zoomHeld: () => !!rows.zoom && rows.zoom.least === rows.zoom.most,
    send: (row: LogRow) => {
      const id = `${row.id} ${rowLabel(row)}`
      if (attachmentsOf(prompt.current()).some((part) => part.id === sent.get(id))) return
      const part = logPart(row, rows.page)
      if (browser.give("row", [part])) sent.set(id, part.id)
    },
  }
}
