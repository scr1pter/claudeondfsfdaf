// Draws every U05 recipe in each state it has, on the Signature stage, with the app's own global CSS loaded
// so the numeric checks in e2e/signature/recipes.spec.ts see the real cascade. Fakes only; no network.
import { render } from "solid-js/web"
import type { JSX } from "solid-js"
import { VxsBadge } from "@vectordevai/ui/signature/recipes/badge"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsKbd } from "@vectordevai/ui/signature/recipes/kbd"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import "../../src/index.css"
import "../../src/vector-premium.css"
import "../../src/product-suite.css"
import "@vectordevai/ui/signature/styles"

document.documentElement.dataset.shell = "signature"
document.documentElement.dataset.vxsGlass = "off"
document.body.style.cssText = "margin:0;background:#161519;color:#ecebef"

const Group = (props: { title: string; children: JSX.Element }) => (
  <section style={{ display: "flex", "align-items": "center", gap: "16px", padding: "10px 20px", "flex-wrap": "wrap" }}>
    <h2 style={{ width: "120px", margin: 0, font: "500 11px/14px sans-serif", color: "#95929c" }}>{props.title}</h2>
    {props.children}
  </section>
)

function App() {
  return (
    <div data-component="vxs-stage" style={{ width: "900px" }}>
      <Group title="Icon button">
        <VxsIconButton data-testid="ib-24" label="Search" name="search" />
        <VxsIconButton data-testid="ib-28" label="Search" name="search" size={28} />
        <VxsIconButton data-testid="ib-open" label="More" name="more" open />
        <VxsIconButton data-testid="ib-disabled" label="Back" name="chevron-left" disabled />
        <VxsIconButton data-testid="ib-quiet" label="Settings" name="gear" size={28} tone="quiet" />
      </Group>
      <Group title="Buttons 28">
        <VxsButton data-testid="btn-primary" kind="primary">Allow</VxsButton>
        <VxsButton data-testid="btn-accent" kind="accent">Send</VxsButton>
        <VxsButton data-testid="btn-secondary" kind="secondary">Cancel</VxsButton>
        <VxsButton data-testid="btn-ghost" kind="ghost">Not now</VxsButton>
        <VxsButton data-testid="btn-danger" kind="danger">Delete</VxsButton>
        <VxsButton data-testid="btn-disabled" kind="secondary" disabled>Disabled</VxsButton>
      </Group>
      <Group title="Buttons 24, 22, 20">
        <VxsButton data-testid="btn-tint" kind="tint" size={24}>Update</VxsButton>
        <VxsButton data-testid="btn-primary-24" kind="primary" size={24} icon="play">Build and run</VxsButton>
        <VxsButton data-testid="btn-secondary-22" kind="secondary" size={22}>Take over</VxsButton>
        <VxsButton data-testid="btn-ghost-22" kind="ghost" size={22}>Send errors</VxsButton>
        <VxsButton data-testid="btn-primary-20" kind="primary" size={20}>Open</VxsButton>
      </Group>
      <Group title="Chips">
        <VxsChip data-testid="chip-blend" kind="blend" icon="models">Codium Auto</VxsChip>
        <VxsChip data-testid="chip-blend-open" kind="blend" open>vector</VxsChip>
        <VxsChip data-testid="chip-header" kind="header" icon="branch">scope-evidence</VxsChip>
        <VxsChip data-testid="chip-header-open" kind="header" open>main</VxsChip>
        <VxsChip data-testid="chip-tool" kind="tool" icon="terminal">Terminal</VxsChip>
        <VxsChip
          data-testid="chip-tool-active"
          kind="tool"
          icon="review-active"
          active
          aria-pressed="true"
          trailing={<VxsBadge data-testid="badge-neutral" aria-label="6 changed files">6</VxsBadge>}
        >
          Changes
        </VxsChip>
      </Group>
      <Group title="Badges, keys">
        <VxsBadge data-testid="badge-accent" tone="accent">1</VxsBadge>
        <VxsBadge data-testid="badge-needs" tone="needs">2</VxsBadge>
        <VxsBadge data-testid="badge-wide" tone="neutral">128</VxsBadge>
        <VxsKbd data-testid="kbd">⇧⌘R</VxsKbd>
      </Group>
      <Group title="Tooltip">
        <VxsTooltip label="Hide sidebar" keys="⌘B">
          <VxsIconButton data-testid="tip-trigger" label="Hide sidebar" name="sidebar-hide" size={28} />
        </VxsTooltip>
      </Group>
      <Group title="Switch">
        <VxsSwitch data-testid="switch-off" ariaLabel="Off switch" />
        <VxsSwitch data-testid="switch-on" ariaLabel="On switch" defaultChecked />
        <VxsSwitch data-testid="switch-label" label="Sounds" />
      </Group>
      <Group title="Segmented">
        <VxsSegmented data-testid="seg-text" aria-label="Density" defaultValue="default">
          <VxsSegmentedItem value="compact">Compact</VxsSegmentedItem>
          <VxsSegmentedItem value="default">Default</VxsSegmentedItem>
          <VxsSegmentedItem value="comfortable" disabled>Comfortable</VxsSegmentedItem>
        </VxsSegmented>
        <VxsSegmented data-testid="seg-icons" aria-label="Agent or Editor" defaultValue="agent">
          <VxsSegmentedItem value="agent" icon="mode-agent" aria-label="Agent" />
          <VxsSegmentedItem value="editor" icon="mode-editor" aria-label="Editor" />
        </VxsSegmented>
      </Group>
      <Group title="Text field">
        <VxsTextField data-testid="field" aria-label="Search sessions" placeholder="Search sessions" style={{ width: "240px" }} />
        <VxsTextField data-testid="field-filled" aria-label="Name" value="vector" icon="search" style={{ width: "160px" }} />
      </Group>
      <Group title="Rows">
        <div style={{ width: "248px", display: "flex", "flex-direction": "column", gap: "2px" }}>
          <VxsRow data-testid="row" glyph="compose">New session</VxsRow>
          <VxsRow data-testid="row-meta" glyph="automation" meta="2:00">Automations</VxsRow>
          <VxsRow data-testid="row-selected" glyph="vectorscope" meta="3" selected>Vectorscope</VxsRow>
          <VxsRow data-testid="row-emphasis" glyph={<VxsIcon name="diamond" size={12} />} emphasis fade meta="4m">
            Upgrade the site's framework on vectordev.ai and then some more words to overflow
          </VxsRow>
          <VxsRow data-testid="row-two" glyph={<VxsIcon name="diamond" size={12} />} emphasis line2="Wants to run pnpm install --frozen-lockfile">
            Fix the flaky test
          </VxsRow>
          <VxsRow data-testid="row-compact" glyph="search" density="compact">Search</VxsRow>
          <VxsRow data-testid="row-comfortable" glyph="search" density="comfortable">Search</VxsRow>
        </div>
      </Group>
    </div>
  )
}

render(() => <App />, document.getElementById("root")!)
// The launch veil belongs to the app shell; the fixture has no shell to dismiss it.
document.getElementById("vector-launch")?.remove()
