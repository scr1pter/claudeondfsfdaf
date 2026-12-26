// Places: stage routes (Settings, Vectorscope, On-call, ...). One file per place in signature/places/<id>.place.tsx,
// rendered by places/outlet.tsx under the single route /place/:id/*rest.
import type { Component } from "solid-js"
import { decodeRouteSegment } from "@/utils/project-route"
import { collect, type Glyph, type VxsKey } from "./common"

export type PlaceProps = {
  /** The id from the URL. */
  id: string
  /** What follows /place/<id>/ in the URL, without the leading slash ("" when nothing). */
  rest: string
}

export type PlaceDefinition = {
  id: string
  title: VxsKey
  glyph: Glyph
  subtitle?: VxsKey
  component: Component<PlaceProps>
  /** Where the sidebar shows it as selected: a verb row, a More row, or nowhere. */
  sidebarSelect: "verb" | "more" | "none"
  /** `route` draws the ROUTE header above the place; `none` leaves the whole stage to it. */
  header: "route" | "none"
  /** `window`: the place takes the whole window, without the sidebar (frame/window-cover.ts). It draws its own way back. */
  cover?: "window"
  order?: number
}

export function definePlace(def: PlaceDefinition): PlaceDefinition {
  return def
}

export const PLACE_PREFIX = "/place/"

/** `/place/<id>` or `/place/<id>/<rest>`. */
export function placeHref(id: string, rest = "") {
  const tail = rest.replace(/^\/+/, "")
  return `${PLACE_PREFIX}${encodeURIComponent(id)}${tail ? `/${tail}` : ""}`
}

/** The place id and rest of a pathname, or undefined when the path is not a place. A broken id is that of no place. */
export function parsePlacePath(pathname: string): PlaceProps | undefined {
  if (!pathname.startsWith(PLACE_PREFIX)) return
  const [id, ...rest] = pathname.slice(PLACE_PREFIX.length).split("/")
  if (!id) return
  return { id: decodeRouteSegment(id), rest: rest.join("/") }
}

/**
 * Settings is one page of the browser's history: its own pages take each other's place there and the way out takes
 * theirs, so the browser's Back never opens Settings that was closed. Without `to`: a step back or forward.
 */
export const leavesNoSettings = (from: string, to = "/") =>
  parsePlacePath(from)?.id === "settings" && (to === "/" || parsePlacePath(to)?.id === "settings")

export type PlaceRegistry = ReturnType<typeof createPlaceRegistry>

export function createPlaceRegistry(defs: readonly PlaceDefinition[]) {
  const list = collect("place", defs)
  const map = new Map(list.map((def) => [def.id, def]))
  return {
    list: () => list,
    get: (id: string) => map.get(id),
    /** The places the sidebar selects as a verb or a More row, in order. */
    selectable: (where: "verb" | "more") => list.filter((def) => def.sidebarSelect === where),
    /** The place a pathname shows, if it is a registered one. */
    match: (pathname: string) => {
      const parsed = parsePlacePath(pathname)
      return parsed ? map.get(parsed.id) : undefined
    },
  }
}
