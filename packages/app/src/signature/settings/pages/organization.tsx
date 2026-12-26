// Settings > Account, "Organization": which organization's providers, permissions and integrations this server uses.
// A browser has no Account page; there it stands under Providers & keys. The boards draw no such part, so it shows only
// to an account that belongs to an organization; everyone else sees the page as drawn. Without it, someone whose
// organization is active would have no way back to their own.
import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createResource, createSignal, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsNote, SettingsRow, SettingsSection, SettingsSelect } from "../parts"
import { keepFocusWhile } from "./give-focus-back"

type Org = { orgID: string; orgName: string; accountID: string; active: boolean }

export function Organization() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const queryClient = useQueryClient()
  // A server or account change starts over, so one's organizations are never shown or chosen as another's.
  const [revision, setRevision] = createSignal(0)
  onMount(() => {
    const stop = platform.vectorAccount?.onChange(() => setRevision((value) => value + 1))
    if (stop) onCleanup(stop)
  })
  const scope = createMemo(() => ({ sdk: serverSDK(), revision: revision() }))
  return (
    <Show when={scope()} keyed>
      {(current) => <Choice sdk={current.sdk} />}
    </Show>
  )
}

function Choice(props: { sdk: ReturnType<ReturnType<typeof useServerSDK>> }) {
  const ctx = useFrameContext()
  const queryClient = useQueryClient()
  const [failed, setFailed] = createSignal(false)
  const [switching, setSwitching] = createSignal(false)
  keepFocusWhile(switching)
  // With a first value and read as `latest`: an unresolved read would blank the whole page. A later read that fails
  // keeps the list: it says so only to someone who already saw one.
  const [found, { refetch }] = createResource(
    async (_, info: { value: Org[] | undefined }) => {
      const result = await props.sdk.client.experimental.console.listOrgs().catch(() => undefined)
      // Without a list there is no part to show: an odd answer must not take the page down.
      if (Array.isArray(result?.data?.orgs)) return result.data.orgs
      if (info.value?.length) setFailed(true)
      return info.value ?? []
    },
    { initialValue: [] as Org[] },
  )
  const orgs = () => found.latest
  const active = () => orgs().find((org) => org.active)?.orgID ?? ""

  const select = async (orgID: string) => {
    setFailed(false)
    setSwitching(true)
    const org = orgs().find((item) => item.orgID === orgID)
    const switched = await props.sdk.client.experimental.console
      .switchOrg({ orgID: org?.orgID ?? null, ...(org ? { accountID: org.accountID } : {}) })
      .then((result) => result.data === true)
      .catch(() => false)
    if (!switched) setFailed(true)
    if (switched)
      void queryClient
        .invalidateQueries({ predicate: (query) => query.queryKey[0] === props.sdk.scope })
        .catch(() => undefined)
    // Read again either way: what is active is the server's answer.
    await refetch()
    setSwitching(false)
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
              disabled={switching()}
              options={[
                { value: "", label: ctx.t("vxs.settings.account.organization.personal") },
                ...orgs().map((org) => ({ value: org.orgID, label: org.orgName })),
              ]}
              onChange={(value) => void select(value)}
            />
          )}
        </SettingsRow>
        <Show when={failed()}>
          <SettingsNote kind="text">
            <span role="alert">{ctx.t("vxs.settings.account.organization.failed")}</span>
          </SettingsNote>
        </Show>
      </SettingsSection>
    </Show>
  )
}
