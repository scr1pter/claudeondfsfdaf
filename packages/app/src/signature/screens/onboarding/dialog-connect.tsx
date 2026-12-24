// Connect a model (Onboarding step=connect): Vector's own models, the providers a key connects, models someone hosts
// and any other compatible provider. The lists, names and notes are the app's own (hooks/use-providers); choosing one
// opens the steps in dialog-provider.tsx or dialog-custom.tsx, whose Back leads here again.
import { providerRuntimeEnabled } from "@vectordevai/schema/provider-policy"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createMemo, createSignal, For, Show, type Accessor, type JSX, type ParentProps } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useLocalStatus } from "@/features/local/use-local"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import { brandProviderName, isHiddenProvider } from "@/utils/provider-brand"
import { useHostName } from "../../composer/where-chips"
import { useAccountRow } from "../../sidebar/footer/account"
import { DialogCustomModel } from "./dialog-custom"
import { Field, Mark, Panel } from "./dialog-parts"
import { DialogProviderSteps } from "./dialog-provider"
import { useAsksToSignIn, VECTOR } from "./first-run"
import { ChipGlyph, KeyGlyph, LinkGlyph, ScreenGlyph } from "./glyphs"
import { providerLists } from "./onboarding-model"
import { useSignIn } from "./sign-in"
import { useShellBridge } from "../../frame/shell-bridge"

export function DialogConnectModel(props: { directory?: Accessor<string | undefined> }) {
  const dialog = useDialog()
  const language = useLanguage()
  const providers = useProviders(props.directory)
  const serverSDK = useServerSDK()
  const hostName = useHostName()
  const account = useAccountRow().row
  const asks = useAsksToSignIn(account)
  const signIn = useSignIn()
  const [query, setQuery] = createSignal("")
  const [all, setAll] = createSignal(false)
  const searching = () => query().trim() !== ""

  const lists = createMemo(() =>
    providerLists({
      providers: [...providers.all().values()]
        // Vector's own providers come with the Vector account; there is no key to give them.
        .filter((item) => !VECTOR.includes(item.id) && !isHiddenProvider(item.id, item))
        .map((item) => ({ id: item.id, name: brandProviderName(item.id, item.name) })),
      popular: popularProviders,
      query: query(),
      all: all(),
    }),
  )
  const note = (id: string) =>
    language.t(
      providerRuntimeEnabled(id, providers.all().get(id))
        ? "vxs.onboarding.connect.key"
        : "dialog.provider.copilot.note",
    )

  const again = () => void dialog.show(() => <DialogConnectModel directory={props.directory} />)
  const connect = (id: string) =>
    void dialog.show(() => <DialogProviderSteps provider={id} directory={props.directory} onBack={again} />)
  const start = () => {
    const row = account()
    dialog.close()
    // One that waits in the browser is shown where it waits; starting again would end it.
    if (row.kind === "signed-out" && row.pending) return useShellBridge().open.account()
    signIn.start()
  }
  const local = async () => {
    const { DialogLocalSetup } = await import("@/features/local/setup-wizard")
    // The server this dialog was opened for, which need not be the one selected in the app.
    void dialog.show(() => {
      const reader = useLocalStatus({ sdk: serverSDK })
      return <DialogLocalSetup reader={reader} />
    })
  }

  const Providers = (list: { items: { id: string; name: string }[] }) => (
    <Box>
      <For each={list.items}>
        {(item) => (
          <Row
            mark={<KeyGlyph />}
            title={item.name}
            detail={note(item.id)}
            action={language.t("vxs.onboarding.connect.action")}
            label={language.t("provider.connect.title", { provider: item.name })}
            dialog
            onAction={() => connect(item.id)}
          />
        )}
      </For>
    </Box>
  )

  return (
    <Panel name="connect">
      <VxsDialogHeader
        title={language.t("vxs.new.setup.model.title")}
        description={language.t("vxs.onboarding.connect.description")}
        closeLabel={language.t("vxs.onboarding.close", { title: language.t("vxs.new.setup.model.title") })}
        closeTitle={language.t("common.close")}
      />
      <div data-slot="search">
        <Field
          quiet
          type="search"
          autofocus
          label={language.t("dialog.provider.search.placeholder")}
          placeholder={language.t("dialog.provider.search.placeholder")}
          value={query()}
          onValue={setQuery}
        />
      </div>
      <VxsDialogBody>
        <Show when={!searching() && asks()}>
          <h3>{language.t("vxs.onboarding.connect.vector")}</h3>
          <Box>
            <Row
              mark={<ChipGlyph />}
              title={language.t("vxs.onboarding.connect.codium")}
              detail={language.t("vxs.onboarding.connect.codium.detail")}
              action={language.t("vxs.onboarding.connect.signIn")}
              label={language.t("vxs.onboarding.connect.codium.signIn")}
              onAction={start}
            />
            <Row
              mark={<ChipGlyph />}
              title={language.t("vxs.onboarding.connect.free")}
              detail={language.t("vxs.onboarding.connect.free.detail")}
              action={language.t("vxs.onboarding.connect.signIn")}
              label={language.t("vxs.onboarding.connect.free.signIn")}
              onAction={start}
            />
          </Box>
        </Show>
        <Show when={lists().popular.length}>
          <h3>{language.t("vxs.onboarding.connect.popular")}</h3>
          <Providers items={lists().popular} />
        </Show>
        <Show when={lists().others.length}>
          <h3>{language.t("vxs.onboarding.connect.others")}</h3>
          <Providers items={lists().others} />
        </Show>
        <Show when={lists().more > 0}>
          <VxsButton
            kind="ghost"
            data-slot="more"
            onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => {
              // The button leaves with the press, so the keyboard goes on to the first provider it brought.
              const body = event.currentTarget.parentElement
              const known = lists().popular.length
              setAll(true)
              body?.querySelectorAll<HTMLElement>('[data-slot="row"] [aria-haspopup="dialog"]')[known]?.focus()
            }}
          >
            {language.t("dialog.provider.viewAll")}
          </VxsButton>
        </Show>
        <Show when={searching() && !lists().popular.length && !lists().others.length}>
          <p role="status" data-slot="empty">
            {language.t("dialog.provider.empty")}
          </p>
        </Show>
        <Show when={!searching()}>
          <h3>{language.t("vxs.onboarding.connect.host")}</h3>
          <Box>
            <Row
              mark={<ScreenGlyph />}
              title={language.t("vxs.onboarding.connect.local")}
              detail={language.t(
                hostName(serverSDK().server).mac
                  ? "vxs.onboarding.connect.local.mac"
                  : "vxs.onboarding.connect.local.computer",
              )}
              action={language.t("vxs.onboarding.connect.setUp")}
              label={language.t("vxs.onboarding.connect.local.setUp")}
              onAction={() => void local()}
            />
          </Box>
          <h3>{language.t("provider.custom.title")}</h3>
          <Box>
            <Row
              mark={<LinkGlyph />}
              title={language.t("vxs.onboarding.connect.custom")}
              detail={language.t("vxs.onboarding.connect.custom.detail")}
              action={language.t("vxs.onboarding.connect.action")}
              label={language.t("vxs.onboarding.connect.custom.connect")}
              dialog
              onAction={() => void dialog.show(() => <DialogCustomModel directory={props.directory} onBack={again} />)}
            />
          </Box>
        </Show>
      </VxsDialogBody>
    </Panel>
  )
}

const Box = (props: ParentProps) => <div data-slot="box">{props.children}</div>

function Row(props: {
  mark: JSX.Element
  title: string
  detail: string
  /** What the button says, and what it is called when it is read out. */
  action: string
  label: string
  dialog?: boolean
  onAction: () => void
}) {
  return (
    <div data-slot="row">
      <Mark>{props.mark}</Mark>
      <div data-slot="words">
        <div data-slot="title">{props.title}</div>
        <div data-slot="detail">{props.detail}</div>
      </div>
      <VxsButton
        size={24}
        aria-label={props.label}
        aria-haspopup={props.dialog ? "dialog" : undefined}
        onClick={() => props.onAction()}
      >
        {props.action}
      </VxsButton>
    </div>
  )
}
