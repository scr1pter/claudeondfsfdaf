import { render } from "solid-js/web"
import { ComputerRoute } from "../../src/phone/routes/computer"
import { readEnvironment } from "../../src/phone/environment"
import { decodePhoneStatus } from "../../src/phone/status"
import { yieldLaunchScreen } from "../../src/features/launch/launch-bridge"
import "../../src/phone/phone.css"

// v2 item hosted-erase-rebuild-ui, for e2e/regression/hosted-kept-files.spec.ts: the phone app's real Cloud computer
// page (WP A56) on its real API helper (phone/api.ts), which calls this origin's /api/hosted/*. The spec answers those
// requests itself, so nothing here reaches vectordev.ai or a cloud computer.
//
// - `?plan=ended`: a customer whose plan ended, with `computer` listed and no longer in the plan: the kept disks' offer
//   (H1c), "Download your files".
// - `?plan=included`: a plan that includes the cloud computer: a computer that must be rebuilt (H2a) and its delete.

yieldLaunchScreen("app")

const plan = new URL(location.href).searchParams.get("plan")
const status = decodePhoneStatus(
  plan === "included"
    ? {
        enabled: true,
        customer: true,
        plan: { id: "vector-max", name: "Max", state: "active" },
        listed: ["computer"],
        entitlements: { hosted: { computers: 1, hours: 20, jobMin: 240, diskDays: 7, sizes: ["standard"] } },
      }
    : { enabled: true, customer: true, listed: ["computer"], entitlements: {} },
)
const session = { accessToken: "fixture-session", refreshToken: "fixture-refresh", expiresAt: Date.now() + 3_600_000 }

render(
  () => (
    <div class="phone-app">
      <main class="phone-main">
        <ComputerRoute
          status={status}
          session={session}
          environment={readEnvironment(navigator, window)}
          remote={undefined}
          navigate={() => {}}
          refresh={() => {}}
        />
      </main>
    </div>
  ),
  document.getElementById("root"),
)
