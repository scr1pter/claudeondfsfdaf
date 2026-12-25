import { createMemo, createSignal, onMount } from "solid-js"
import type { VectorRoadmapRequest, VectorRoadmapResult } from "@/vector-account"
import { decodeRoadmap, nominationReady, type Roadmap } from "./roadmap-model"

// Apart from the page, so that the Signature page, which is loaded at start, does not bring today's settings-v2.css with
// it: loaded that early it came before the shared controls' styles, and today's Settings lost rules to them.
/** The page's state and its three requests, for today's page and the Signature one. */
export function createRoadmapVote(
  account: () => ((request: VectorRoadmapRequest) => Promise<VectorRoadmapResult>) | undefined,
) {
  const [roadmap, setRoadmap] = createSignal<Roadmap>()
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [picked, setPicked] = createSignal<string>()
  const [title, setTitle] = createSignal("")
  const [detail, setDetail] = createSignal("")
  const choice = createMemo(() => picked() ?? roadmap()?.ballot?.choice)
  const canVote = createMemo(() => {
    const current = roadmap()
    return Boolean(current?.vote.allowed && current.ballot?.open && choice() && choice() !== current.ballot.choice)
  })

  const send = async (request: VectorRoadmapRequest) => {
    const ask = account()
    if (!ask) return
    setBusy(true)
    setError(undefined)
    const answer = await ask(request).catch(() => ({
      ok: false as const,
      message: "Vector could not load the roadmap vote. Try again shortly.",
    }))
    setBusy(false)
    setLoading(false)
    if (!answer.ok) {
      setError(answer.message)
      return false
    }
    const next = decodeRoadmap(answer.roadmap)
    if (!next) {
      setError("Vector could not read the roadmap vote. Try again shortly.")
      return false
    }
    setRoadmap(next)
    setPicked(undefined)
    return true
  }

  const vote = () => {
    const current = roadmap()
    const selected = choice()
    if (!current?.ballot || !selected) return
    return send({ kind: "vote", quarter: current.ballot.quarter, choice: selected })
  }

  const nominate = async () => {
    const current = roadmap()
    if (!current || !nominationReady(title(), detail())) return
    const sent = await send({
      kind: "nominate",
      quarter: current.quarter,
      title: title(),
      ...(detail().trim() ? { detail: detail() } : {}),
    })
    if (sent) {
      setTitle("")
      setDetail("")
    }
  }

  onMount(() => void send({ kind: "read" }))

  return {
    roadmap,
    loading,
    busy,
    error,
    title,
    setTitle,
    detail,
    setDetail,
    choice,
    setPicked,
    canVote,
    vote,
    nominate,
  }
}
