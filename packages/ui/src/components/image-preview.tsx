import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { children, Show, type JSX } from "solid-js"
import { useI18n } from "../context/i18n"
import { VxsIconButton } from "../signature/recipes/icon-button"
import { IconButton } from "./icon-button"

export interface ImagePreviewProps {
  src: string
  alt?: string
  /** Drawn over the image, in a box the image's own size (for example a marker at a point in it). */
  children?: JSX.Element
}

export function ImagePreview(props: ImagePreviewProps) {
  const i18n = useI18n()
  // The message box and Artifacts open it outside the transcript's SignatureAppearance, so it asks what its CSS asks.
  const signature = document.documentElement.dataset.shell === "signature"
  const overlay = children(() => props.children)
  const image = () => (
    <img src={props.src} alt={props.alt ?? i18n.t("ui.imagePreview.alt")} data-slot="image-preview-image" />
  )
  return (
    <div data-component="image-preview">
      <div data-slot="image-preview-container">
        <Kobalte.Content
          data-slot="image-preview-content"
          aria-label={signature ? (props.alt ?? i18n.t("ui.imagePreview.alt")) : undefined}
        >
          <div data-slot="image-preview-header">
            <Show
              when={signature}
              fallback={
                <Kobalte.CloseButton
                  data-slot="image-preview-close"
                  as={IconButton}
                  icon="close"
                  variant="ghost"
                  aria-label={i18n.t("ui.common.close")}
                />
              }
            >
              <Kobalte.CloseButton as={VxsIconButton} size={24} label={i18n.t("ui.common.close")}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke-width="1.75" stroke-linecap="round" />
                </svg>
              </Kobalte.CloseButton>
            </Show>
          </div>
          <div data-slot="image-preview-body">
            <Show when={overlay()} fallback={image()}>
              <div data-slot="image-preview-frame">
                {image()}
                {overlay()}
              </div>
            </Show>
          </div>
        </Kobalte.Content>
      </div>
    </div>
  )
}
