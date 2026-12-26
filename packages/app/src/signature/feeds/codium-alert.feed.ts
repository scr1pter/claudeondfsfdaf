// The 80% alert, said in the app beside this computer's notification (U32; Codium board, view=alert), whichever check
// found it: the app's own after a Codium turn, or Settings → Usage.
import { onCleanup } from "solid-js"
import { onUsageAlert } from "@/components/codium-usage-alert"
import { defineFeed } from "../registry/feeds"
import { showCodiumToast } from "../screens/codium/toast"

export default defineFeed({
  id: "codium-alert",
  run: (ctx) =>
    onCleanup(
      onUsageAlert(() =>
        showCodiumToast({
          mark: "ring",
          title: ctx.t("vxs.codium.alert.title"),
          description: ctx.t("vxs.codium.alert.text"),
          dismiss: ctx.t("vxs.codium.dismiss"),
          duration: 10_000,
        }),
      ),
    ),
})
