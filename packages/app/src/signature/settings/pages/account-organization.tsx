// Settings > Account, "Organization": which organization's providers, permissions and integrations this server uses.
// The board draws no such part, so it shows only to an account that belongs to an organization; everyone else sees
// the board's page as drawn. Without it, someone whose organization is active would have no way back to their own.
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createResource, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsRow, SettingsSection, SettingsSelect } from "../parts"

export function Organization() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const queryClient = useQueryClient()
  // With a first value and read as `latest`: an unresolved read would blank the whole page.
  const [found, { refetch }] = createResource(
    () => serverSDK(),
    (sdk) =>
      sdk.client.experimental.console
        .listOrgs()
        .then((result) => result.data?.orgs ?? [])
        .catch(() => []),
    { initialValue: [] },
  )
  onMount(() => {
    const stop = platform.vectorAccount?.onChange(() => void refetch())
    if (stop) onCleanup(stop)
  })
  const orgs = createMemo(() => found.latest)
  const active = () => orgs().find((org) => org.active)?.orgID ?? ""

  const select = async (orgID: string) => {
    const sdk = serverSDK()
    const org = orgs().find((item) => item.orgID === orgID)
    const switched = await sdk.client.experimental.console
      .switchOrg({ orgID: org?.orgID ?? null, ...(org ? { accountID: org.accountID } : {}) })
      .then((result) => result.data === true)
      .catch(() => false)
    if (!switched) showVxsToast({ title: ctx.t("vxs.settings.account.organization.failed") })
    // Read again either way: what is active is the server's answer.
    void refetch()
    if (switched)
      void queryClient
        .invalidateQueries({ predicate: (query) => query.queryKey[0] === sdk.scope })
        .catch(() => undefined)
  }

  return (
    <Show when={orgs().length > 0}>
      <SettingsSection title="vxs.settings.account.organization">
        <SettingsRow
          title={ctx.t("vxs.settings.account.organization.from")}
          description={ctx.t("vxs.settings.account.organization.from.text")}
        >
          {(row) => (
            <SettingsSelect
              {...row}
              value={active()}
              options={[
                { value: "", label: ctx.t("vxs.settings.account.organization.personal") },
                ...orgs().map((org) => ({ value: org.orgID, label: org.orgName })),
              ]}
              onChange={(value) => void select(value)}
            />
          )}
        </SettingsRow>
      </SettingsSection>
    </Show>
  )
}
