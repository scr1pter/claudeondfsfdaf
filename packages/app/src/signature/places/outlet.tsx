// The one route for every place: /place/:id/*rest (app.tsx). Draws the place inside the stage, under the ROUTE header
// when the place asks for it. An unknown id, or the flag off, goes back to Home.
import { VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Navigate, useParams } from "@solidjs/router"
import { Show, type ComponentProps } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/context/language"
import { useSignature } from "../flag"
import { places } from "../registry/load.glob"

export function PlaceOutlet() {
  const params = useParams<{ id: string; rest?: string }>()
  const signature = useSignature()
  const language = useLanguage()
  const place = () => places.get(params.id)

  return (
    <Show when={signature() && place()} fallback={<Navigate href="/" />}>
      {(def) => (
        <div data-vxs-place={def().id}>
          <Show when={def().header === "route"}>
            <VxsRouteHeader
              title={language.t(def().title)}
              subtitle={def().subtitle ? language.t(def().subtitle!) : undefined}
              glyph={<VxsIcon name={def().glyph as ComponentProps<typeof VxsIcon>["name"]} size={16} />}
            />
          </Show>
          <div data-vxs-part="place-body">
            <Dynamic component={def().component} id={def().id} rest={params.rest ?? ""} />
          </div>
        </div>
      )}
    </Show>
  )
}
