// Fixture for the Signature overlay recipes (U06): menu, popover, dialog and scrim, toast, card,
// route header and empty. Pick one with ?demo=<name>. The View options menu is drawn at the same
// spot as the More board's menu=view (x 292, y 518, 248 wide) so a spec can compare boxes.
// ?demo=keys holds a menu and two popovers that start closed, for the keyboard checks.
import { createSignal, For, onMount } from "solid-js"
import { render } from "solid-js/web"
import "../../src/index.css"
import "@vectordevai/ui/signature/styles"
import { VxsCard } from "@vectordevai/ui/signature/recipes/card"
import {
  VxsDialog,
  VxsDialogBody,
  VxsDialogFooter,
  VxsDialogHeader,
} from "@vectordevai/ui/signature/recipes/dialog"
import { VxsEmpty } from "@vectordevai/ui/signature/recipes/empty"
import {
  VxsMenu,
  VxsMenuCheckboxItem,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuSub,
  VxsMenuSubContent,
  VxsMenuSubTrigger,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import {
  VxsPopover,
  VxsPopoverCloseButton,
  VxsPopoverContent,
  VxsPopoverTrigger,
} from "@vectordevai/ui/signature/recipes/popover"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { setV2Toast, showToast } from "@/utils/toast"
import { dismissVxsToast, showVxsToast, VxsToastRegion } from "@vectordevai/ui/signature/recipes/toast"
import { VxsIcon } from "@vectordevai/ui/signature/icon"

// Vite injects the launch veil into every page; nothing here lifts it, so take it away.
document.getElementById("vector-launch")?.remove()
document.documentElement.dataset.shell = "signature"
Object.assign(document.body.style, { margin: "0", background: "#191322", minHeight: "100vh" })

const demo = new URLSearchParams(location.search).get("demo") ?? "view"

const subs: Record<string, { label: string; value: string; options: string[] }> = {
  group: { label: "Group by", value: "Repository", options: ["Repository", "Status", "Recent"] },
  sort: { label: "Sort repositories", value: "Manual", options: ["Manual", "Recent activity"] },
  line2: { label: "Second line", value: "Attention only", options: ["Attention only", "All rows"] },
  density: { label: "Density", value: "Compact", options: ["Compact", "Default", "Comfortable"] },
}

function ViewMenu() {
  const [open, setOpen] = createSignal(true)
  const [archived, setArchived] = createSignal(false)
  const [picked, setPicked] = createSignal({ group: "Repository", sort: "Manual", line2: "Attention only", density: "Default" })
  return (
    <VxsMenu
      open={open()}
      onOpenChange={setOpen}
      placement="bottom-start"
      gutter={0}
      flip={false}
      modal={false}
      getAnchorRect={() => ({ x: 292, y: 518, width: 0, height: 0 })}
    >
      <VxsMenuTrigger data-testid="view-trigger" style={{ position: "fixed", left: "8px", top: "8px" }}>
        View options
      </VxsMenuTrigger>
      <VxsMenuContent label="View options" width={248}>
        <For each={Object.entries(subs)}>
          {([key, s]) => (
            <VxsMenuSub>
              <VxsMenuSubTrigger value={(picked() as Record<string, string>)[key]}>{s.label}</VxsMenuSubTrigger>
              <VxsMenuSubContent label={s.label} width={200}>
                <VxsMenuRadioGroup
                  value={(picked() as Record<string, string>)[key]}
                  onChange={(v) => setPicked({ ...picked(), [key]: v })}
                >
                  <For each={s.options}>{(o) => <VxsMenuRadioItem value={o}>{o}</VxsMenuRadioItem>}</For>
                </VxsMenuRadioGroup>
              </VxsMenuSubContent>
            </VxsMenuSub>
          )}
        </For>
        <VxsMenuSeparator />
        <VxsMenuCheckboxItem checked={archived()} onChange={setArchived}>
          Show archived
        </VxsMenuCheckboxItem>
        <VxsMenuItem>Mark all read</VxsMenuItem>
        <VxsMenuSub>
          <VxsMenuSubTrigger>Status legend</VxsMenuSubTrigger>
          <VxsMenuSubContent label="Status legend" width={216}>
            <VxsMenuItem>Running</VxsMenuItem>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSeparator />
        <VxsMenuItem>Host settings…</VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** The More menu (FRAME 3.3): glyph, label, meta, a selected route row and a separator. */
function MoreMenu() {
  const [open, setOpen] = createSignal(true)
  return (
    <VxsMenu
      open={open()}
      onOpenChange={setOpen}
      placement="bottom-start"
      gutter={0}
      flip={false}
      modal={false}
      getAnchorRect={() => ({ x: 292, y: 154, width: 0, height: 0 })}
    >
      <VxsMenuTrigger style={{ position: "fixed", left: "8px", top: "8px" }}>More</VxsMenuTrigger>
      <VxsMenuContent label="More" width={240}>
        <VxsMenuItem icon={<VxsIcon name="dashboard" />} selected>
          Agent Dashboard
        </VxsMenuItem>
        <VxsMenuItem icon={<VxsIcon name="runs" />} meta="2 running">
          Coordinated runs
        </VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem icon={<VxsIcon name="mcp" />}>MCP</VxsMenuItem>
        <VxsMenuItem icon={<VxsIcon name="plugin" />} shortcut="⌘N">
          Plugins
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

function DialogDemo() {
  const [open, setOpen] = createSignal(true)
  return (
    <>
      <div style={{ position: "absolute", inset: "0", display: "grid", "place-items": "center", color: "#ecebef" }}>Stage</div>
      <VxsDialog open={open()} onOpenChange={setOpen} width={560}>
        <VxsDialogHeader
          title="Getting started"
          description="2 of 3 first steps. Vector checks these off as you do them."
          closeLabel="Close Getting started"
          closeTitle="Close  Esc"
        />
        <VxsDialogBody>
          <p style={{ margin: "0", font: "13px/18px var(--vxs-font-ui)" }}>Body text</p>
        </VxsDialogBody>
        <VxsDialogFooter>
          <button type="button" data-testid="cancel">Cancel</button>
        </VxsDialogFooter>
      </VxsDialog>
    </>
  )
}

function QuestionDemo() {
  const [open, setOpen] = createSignal(false)
  const [answer, setAnswer] = createSignal("none")
  return (
    <>
      <button type="button" data-testid="ask" onClick={() => setOpen(true)}>Ask</button>
      <VxsMenu>
        <VxsMenuTrigger data-testid="ask-menu">Before each run</VxsMenuTrigger>
        <VxsMenuContent label="Before each run" width={200}>
          <VxsMenuItem onSelect={() => queueMicrotask(() => setOpen(true))}>At once</VxsMenuItem>
          <VxsMenuItem onSelect={() => setTimeout(() => setOpen(true), 20)}>After a check</VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
      <output data-testid="answer">{answer()}</output>
      <VxsDialog
        alert
        open={open()}
        width={440}
        onOpenChange={(next: boolean) => {
          setOpen(next)
          if (!next) setAnswer("safe")
        }}
      >
        <VxsDialogHeader title="Save workflow limits?" description="One agent is working." />
        <VxsDialogFooter>
          <button type="button" onClick={() => { setAnswer("save"); setOpen(false) }}>Save</button>
          <button type="button" data-vxs-safe onClick={() => { setAnswer("safe"); setOpen(false) }}>Cancel</button>
        </VxsDialogFooter>
      </VxsDialog>
    </>
  )
}

/** A dialog whose buttons open the next one and close it in the same moment, in either order, and one with a field. */
function HandoverDemo() {
  const [first, setFirst] = createSignal(false)
  const [second, setSecond] = createSignal<"dialog" | "question">()
  const [saved, setSaved] = createSignal<string[]>([])
  return (
    <>
      <button type="button" data-testid="start" onClick={() => setFirst(true)}>Start</button>
      <output data-testid="saved">{saved().join("|")}</output>
      <VxsDialog open={first()} onOpenChange={setFirst} width={440}>
        <VxsDialogHeader title="First" closeLabel="Close First" />
        <VxsDialogBody>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              setSaved((all) => [...all, String(new FormData(event.currentTarget).get("name"))])
              setFirst(false)
            }}
          >
            <input name="name" aria-label="Name" />
            <button type="submit">Save</button>
          </form>
        </VxsDialogBody>
        <VxsDialogFooter>
          <button type="button" onClick={() => { setSecond("dialog"); setFirst(false) }}>Open, then close</button>
          <button type="button" onClick={() => { setFirst(false); setSecond("dialog") }}>Close, then open</button>
          <button type="button" onClick={() => { setSecond("question"); setFirst(false) }}>Ask, then close</button>
          <button type="button" onClick={() => { setFirst(false); setSecond("question") }}>Close, then ask</button>
        </VxsDialogFooter>
      </VxsDialog>
      <VxsDialog open={second() === "dialog"} onOpenChange={() => setSecond(undefined)} width={440}>
        <VxsDialogHeader title="Second" closeLabel="Close Second" />
        <VxsDialogBody><input aria-label="Second name" data-vxs-focus="" /></VxsDialogBody>
      </VxsDialog>
      <VxsDialog alert open={second() === "question"} onOpenChange={() => setSecond(undefined)} width={440}>
        <VxsDialogHeader title="Second" description="Go on?" />
        <VxsDialogFooter>
          <button type="button">Go on</button>
          <button type="button" data-vxs-safe onClick={() => setSecond(undefined)}>Cancel</button>
        </VxsDialogFooter>
      </VxsDialog>
    </>
  )
}

function RouteDemo() {
  const hair = createScrolledHairline()
  return (
    <div style={{ width: "1256px", height: "900px", display: "flex", "flex-direction": "column", background: "#191322" }}>
      <VxsRouteHeader
        glyph={<VxsIcon name="vectorscope" />}
        title="Vectorscope"
        subtitle="Review what Vector changed before it ships"
        scrolled={hair.scrolled()}
        closeLabel="Close Vectorscope"
        closeTitle="Close  Esc"
      >
        <button type="button" data-testid="route-control">Refresh</button>
      </VxsRouteHeader>
      <div data-testid="route-scroller" onScroll={hair.onScroll} style={{ flex: "1", "overflow-y": "auto" }}>
        <div style={{ height: "2000px" }} />
      </div>
    </div>
  )
}

function ToastDemo() {
  const wanted = new URLSearchParams(location.search)
  // The page's own functions, for what a spec shows one after another.
  Object.assign(globalThis, { showVxsToast, dismissVxsToast })
  onMount(() => {
    if (wanted.has("none")) return
    if (wanted.has("pill"))
      return void showVxsToast({ title: "Automation created · first run Nov 12, 2:00 AM", variant: "pill", duration: 600_000 })
    if (wanted.has("today") || wanted.has("persistent")) return
    showVxsToast({
      title: "Link copied",
      description: "Anyone with the link can read this session.",
      actions: [{ label: "Undo", onClick() {} }],
      dismissLabel: "Dismiss",
      duration: 600_000,
    })
  })
  if (new URLSearchParams(location.search).has("persistent"))
    onMount(() => {
      showVxsToast({ title: "Stays", dismissLabel: "Close it", persistent: true, duration: 300 })
      showVxsToast({ title: "Goes", duration: 300 })
    })
  if (new URLSearchParams(location.search).has("today"))
    onMount(() => {
      setV2Toast(true)
      showToast({
        title: "Update failed",
        duration: 600_000,
        actions: [
          { label: "Try again", onClick() {} },
          { label: "Not now", onClick: "dismiss" },
        ],
      })
    })
  return <VxsToastRegion label="Notifications" dismissLabel="Dismiss" />
}

function PopoverDemo() {
  return (
    <VxsPopover placement="bottom-start" open>
      <VxsPopoverTrigger style={{ position: "fixed", left: "300px", top: "300px" }}>Anchor</VxsPopoverTrigger>
      <VxsPopoverContent width={280}>
        <div style={{ padding: "8px 10px" }}>Branch popover body</div>
      </VxsPopoverContent>
    </VxsPopover>
  )
}

/**
 * A menu and two popovers as a page has them: closed until their trigger opens them, in the recipes' own portal. The
 * menu has a heading over a radio group (the last row with the Chat board's lighter mark), a submenu and a plain row.
 * One popover holds buttons, the other starts with a text field.
 */
function KeysDemo() {
  const [mode, setMode] = createSignal("Manual")
  const [density, setDensity] = createSignal("Default")
  return (
    <div style={{ display: "flex", gap: "12px", padding: "24px", color: "#ecebef" }}>
      <VxsMenu placement="bottom-start">
        <VxsMenuTrigger data-testid="keys-menu">Mode: {mode()}</VxsMenuTrigger>
        <VxsMenuContent label="Mode" width={248}>
          <VxsMenuRadioGroup value={mode()} onChange={setMode}>
            <VxsMenuHeading>Mode</VxsMenuHeading>
            <VxsMenuRadioItem value="Manual">Manual</VxsMenuRadioItem>
            <VxsMenuRadioItem value="Plan">Plan</VxsMenuRadioItem>
            <VxsMenuRadioItem value="Full access" mark="fine">
              Full access
            </VxsMenuRadioItem>
          </VxsMenuRadioGroup>
          <VxsMenuSeparator />
          <VxsMenuSub>
            <VxsMenuSubTrigger value={density()}>Density</VxsMenuSubTrigger>
            <VxsMenuSubContent label="Density" width={200}>
              <VxsMenuRadioGroup value={density()} onChange={setDensity}>
                <For each={subs.density!.options}>{(o) => <VxsMenuRadioItem value={o}>{o}</VxsMenuRadioItem>}</For>
              </VxsMenuRadioGroup>
            </VxsMenuSubContent>
          </VxsMenuSub>
          <VxsMenuItem>Host settings…</VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
      <VxsPopover placement="bottom-start">
        <VxsPopoverTrigger data-testid="keys-popover">Effort</VxsPopoverTrigger>
        <VxsPopoverContent width={248} aria-label="Model effort">
          <button type="button">Light</button>
          <VxsPopoverCloseButton aria-label="Close">Close</VxsPopoverCloseButton>
        </VxsPopoverContent>
      </VxsPopover>
      <VxsPopover placement="bottom-start">
        <VxsPopoverTrigger data-testid="keys-search">Branch</VxsPopoverTrigger>
        <VxsPopoverContent width={248} aria-label="Switch branch">
          <input type="search" aria-label="Search branches" />
        </VxsPopoverContent>
      </VxsPopover>
    </div>
  )
}

function CardsDemo() {
  return (
    <div style={{ display: "grid", gap: "12px", padding: "24px", width: "420px" }}>
      <VxsCard data-testid="card-outline" style={{ padding: "12px" }}>Outline 10</VxsCard>
      <VxsCard data-testid="card-dock" radius={12} strong style={{ padding: "12px" }}>Outline 12 strong</VxsCard>
      <VxsCard data-testid="card-raised" variant="raised" radius={12} style={{ padding: "12px 14px" }}>Raised dock</VxsCard>
      <div data-testid="empty-center">
        <VxsEmpty title="No background tasks" description="Subagents and subagent specialists show up here while they work." />
      </div>
      <div data-testid="empty-line">
        <VxsEmpty variant="line" title="No results found" />
      </div>
      <div data-testid="empty-dashed">
        <VxsEmpty variant="dashed" title="No uncommitted changes" description="Vectorscope reviews what you have not committed yet." />
      </div>
    </div>
  )
}

function App() {
  return (
    <>
      {demo === "view" && <ViewMenu />}
      {demo === "more" && <MoreMenu />}
      {demo === "dialog" && <DialogDemo />}
      {demo === "question" && <QuestionDemo />}
      {demo === "handover" && <HandoverDemo />}
      {demo === "route" && <RouteDemo />}
      {demo === "toast" && <ToastDemo />}
      {demo === "popover" && <PopoverDemo />}
      {demo === "cards" && <CardsDemo />}
      {demo === "keys" && <KeysDemo />}
    </>
  )
}

render(() => <App />, document.getElementById("root")!)
