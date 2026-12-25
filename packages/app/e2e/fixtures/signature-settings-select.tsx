// The Settings pages' select with a list longer than the window (49 sounds), for e2e/signature/settings-select.spec.ts.
import { createSignal } from "solid-js"
import { render } from "solid-js/web"
import { SettingsSelect } from "../../src/signature/settings/parts"
import "../../src/index.css"
import "@vectordevai/ui/signature/styles"
import "../../src/signature/styles.css"

document.documentElement.dataset.shell = "signature"
document.body.style.cssText = "margin:0;background:#1f182d;color:#ecebef"

const options = Array.from({ length: 49 }, (_, index) => ({ value: `${index + 1}`, label: `Sound ${index + 1}` }))

function App() {
  const [value, setValue] = createSignal("40")
  return (
    <div style={{ padding: "40px 300px" }}>
      <SettingsSelect aria-label="Sound" value={value()} options={options} onChange={setValue} />
    </div>
  )
}

render(() => <App />, document.getElementById("root")!)
// The launch veil belongs to the app shell; the fixture has no shell to dismiss it.
document.getElementById("vector-launch")?.remove()
