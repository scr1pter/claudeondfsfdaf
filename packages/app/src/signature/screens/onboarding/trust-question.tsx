// The trust question's look (Onboarding step=trust). The question, its words and what an answer does stay in
// components/project-trust-prompt.tsx; this only draws them.
import { Dialog } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { Show } from "solid-js"
import { Mark, Panel } from "./dialog-parts"
import { ShieldGlyph } from "./glyphs"

export function TrustQuestion(props: {
  title: string
  description: string
  /** The folder of an agent or parallel workspace, which is trusted apart from its repository. */
  folder?: string
  later: string
  notNow: string
  trust: string
  pending: boolean
  onNotNow: () => void
  onTrust: () => void
}) {
  return (
    <Panel name="trust" width={480}>
      <div data-vxs="dialog-header">
        <Mark>
          <ShieldGlyph />
        </Mark>
        <div data-part="titles">
          <Dialog.Title data-part="title">{props.title}</Dialog.Title>
          <Dialog.Description data-part="description">{props.description}</Dialog.Description>
        </div>
      </div>
      <VxsDialogBody>
        <Show when={props.folder}>{(folder) => <p data-slot="path">{folder()}</p>}</Show>
        <p>{props.later}</p>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" onClick={() => props.onNotNow()}>
          {props.notNow}
        </VxsButton>
        {/* A disabled button would lose the keyboard, also for an answer that is refused. A second press does nothing. */}
        <VxsButton
          kind="primary"
          aria-disabled={props.pending ? "true" : undefined}
          data-disabled={props.pending ? "" : undefined}
          onClick={() => props.onTrust()}
        >
          {props.trust}
        </VxsButton>
      </VxsDialogFooter>
    </Panel>
  )
}
