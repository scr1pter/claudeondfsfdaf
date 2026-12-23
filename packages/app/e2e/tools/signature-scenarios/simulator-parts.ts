// The Simulator board's transcript (Simulator.dc.html 378-463, 1123-1140) as engine parts: the assistant message's
// `simulator` calls in each state, and the ask of the permission state. simulator.ts wires them into the session.
import type { PermissionRequest, ToolPart, ToolState } from "@vectordevai/sdk/v2"

export type SimulatorBoardState =
  | "driving"
  | "control"
  | "permission"
  | "building"
  | "idle"
  | "failed"
  | "off"
  | "noapp"

const APP = { target: "Vector Remote", device: "iPhone 17 Pro" }

// The board's drawn thumbs (438-447) at 80 x 172, as the engine saves them: Sessions on Live, then on Needs you.
const LIVE =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCACsAFADAREAAhEBAxEB/8QAGgABAQEBAQEBAAAAAAAAAAAAAAUEAwYHCP/EADoQAAECAgQJCgUFAQAAAAAAAAABAgMEBQYRUxQVMTRRgaGisRITFyFBY5Kk0eEHVWbS4iIyYaPBcf/EABYBAQEBAAAAAAAAAAAAAAAAAAABA//EABYRAQEBAAAAAAAAAAAAAAAAAAARAf/aAAwDAQACEQMRAD8A/FZoAAAAAAAAAAAAAAAAAAAAAAAD6RUz4RzNa6sQ6bjUzDkYUZ7mwYaQedc5GryVVf1JZ1ovV/BKPQ9AH1X5P8xQ6APqvyf5ih0AfVfk/wAxR8qrHQczVqtE5Qk3EhxIss9G85D/AGvRURUVNFqKnUUSwAAAAA9DQdea11bo90jQ1LxJeWVyv5pWNiNRVyqnKRbLf4Ap9LXxA+feWhfaIHS18QPn3loX2iB0s/ED595aF9og8lOTk3SNIRp6emIkxMxnq+JFiLa56r2qBwAAAAAD6pUKotA0rVWHS1KwnTcWO96NYkRWtho1bLP0qlq9VvXpQm6PUdHFTflH98T7hRArfUKrlH1efSNHyzpeJCc1FbzrnNeirZ2rlFHz7F8pdbyihi+Uut5RQxfKXW8ooYvlLreUUZp6SgQpVYsJOQrVTqtttGaJhQAr0PWinqBgvg0VSMSBCevKdD5KObbpsci2L/wCl0j1y+b/ANEP7RBhpKt9Y6Xhsh0hSb4sNi2ozkNa23TYidaiCbjCbvd1BAxhN3u6ggYwm73dQQMYTd7uoIOcWZjx0RIsRXInZkA5AAKEnJwokukSIiuV2RLcgGjAZW72qAwGVu9qgMBlbvaoDAZW72qAwGVu9qgMBlbvaoGeck4UOXWJDRWq3KluUCeAAsSOYs18QNAAAAAAAM89mL9XECOAAsSOYs18QNAAAAAAAM89mL9XECOAAsSOYs18QNAAAAAAAM89mL9XECOAAsSOYs18QNAAAAAAAM89mL9XECOAAsSOYs18QNAAAAAAAM89mL9XECOAAoSc5Chy6Q4iq1W5FsygaMOlbzYoDDpW82KAw6VvNigMOlbzYoDDpW82KAw6VvNigZ5ychRJdYcNVcrsq2ZAJ4ADVLyTo8LnFejW9nVbaB2xZ3277gMWd9u+4DFnfbvuAxZ3277gMWd9u+4DFnfbvuBxmJJ0CFziPRze3qssAygALEjmLNfEDQAAAAAADPPZi/VxAjgAKEnOQocukOIqtVuRbMoGjDpW82KAw6VvNigMOlbzYoDDpW82KAw6VvNigMOlbzYoGecnIUSXWHDVXK7KtmQCeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1QaNnJiCkWFC5TFyLykT/QOmJ6QuE8bfUBiekLhPG31AYnpC4Txt9QGJ6QuE8bfUBiekLhPG31AYnpC4Txt9QOcajZyXgrFiwuSxMq8pF/0DKAAWrpAWrpUBaulQFq6VAWrpUBaulQFq6VAWrpAAAAAAAAAAAAAB//2Q=="
const NEEDS_YOU =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCACsAFADAREAAhEBAxEB/8QAGwABAQEBAQEBAQAAAAAAAAAAAAUEAwcGAgj/xAA3EAACAQICBQgJBQEBAAAAAAAAAQMCBAURBhQVMVMHEhc0UYGhsRMhQWGSoqTR0lVmssHiIjL/xAAWAQEBAQAAAAAAAAAAAAAAAAAAAQP/xAAWEQEBAQAAAAAAAAAAAAAAAAAAEQH/2gAMAwEAAhEDEQA/AP4rNAAAAAAAAAAAAAAAAAAAAAAAAekaGckdzpXoxHjc2Mx2MU1dVMMah9LVUqXzW3/0svWn6vcSj6HoA/df0f8AsUOgD91/R/7FDoA/df0f+xR5VpHgdzo1pReYJdyRyS21ap9JH/5rTSaa7M016iiWAAAAAH0OB6c6V6N4fVY4Ni8lvbOp1+idFMlKb3tc5PLP3AU+lrlA/XvpovxEDpa5QP176aL8RA6WeUD9e+mi/EQfJXl5d4jiE19fXElxczVuuSWR51Vt+1gcAAAAAAp2NlBLaqWVc91N+rPLIm6NOz7ThfMxRSwHR6wxbSO0w+VOOOWvKqpVPPJJtpe95ZCj05cnGhqpS2S373PJ+QoPk40NdLWyWvep5PyFHmOPaPWGE6R3eHxJyRxV5U1Op55NJpP3rPIUTdn2nC+ZijNfWUEVq5YlzHS16s88xmiYUAOsVzPAmopHSn7N4HTaF3xflQg/ceKX8M1EsVzVRJQ1VTXSknS1uaYgurlG0ySS2w3l7XDG3/EQHyjaZNNbYaz9qhjT/iIIUmKX801cstzVXJW3VVXUk3U3vbYg/G0Lvi/KhBzluZ50lLI6kvZuA5AAKFnZxSW6kkTqdW5Z7gNGo2vD8WA1G14fiwGo2vD8WA1G14fiwGo2vD8WA1G14fiwM95ZxR27kjTpdO9Z7wJ4ACxY9Ro7/MDQAAAAAADPfdRr7vMCOAAsWPUaO/zA0AAAAAAAz33Ua+7zAjgALFj1Gjv8wNAAAAAAAM991Gvu8wI4ACxY9Ro7/MDQAAAAAADPfdRr7vMCOAAsWPUaO/zA0AAAAAAAz33Ua+7zAjgAKFneRR26jkbpdO55bwNGvWvE8GA1614ngwGvWvE8GA1614ngwGvWvE8GA1614ngwM95eRSW7jjbqdW95bgJ4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADVDht5cQqWKLnUPc+cl/YHTY+IcBfHT9wGx8Q4C+On7gNj4hwF8dP3AbHxDgL46fuA2PiHAXx0/cBsfEOAvjp+4HObDby3hcssXNoW985P+wMoABm+0Bm+1gM32sBm+1gM32sBm+1gM32sBm+0AAAAAAAAAAAAAH/2Q=="

export function simulatorParts(
  state: SimulatorBoardState,
  ids: { sessionID: string; messageID: string },
  now: number,
): ToolPart[] {
  const part = (index: number, state: ToolState): ToolPart => ({
    id: `prt_sim_b${index}`,
    sessionID: ids.sessionID,
    messageID: ids.messageID,
    type: "tool",
    callID: `call_sim_${index}`,
    tool: "simulator",
    state,
  })
  // `from` and `to` are seconds before `now`.
  const done = (title: string, metadata: Record<string, unknown>, from: number, to: number): ToolState => ({
    status: "completed",
    input: { action: metadata.action },
    output: "",
    title,
    metadata: { device: APP.device, ...metadata },
    time: { start: now - from * 1000, end: now - to * 1000 },
  })
  if (state === "building")
    return [
      part(1, {
        status: "running",
        input: { action: "run" },
        title: "Building Vector Remote",
        metadata: { action: "run", ...APP },
        time: { start: now - 24_000 },
      }),
    ]
  if (state === "failed")
    return [part(1, done("Build failed · 2 errors", { action: "run", target: APP.target, errors: 2 }, 41, 0))]
  if (state !== "driving" && state !== "control") return []
  return [
    part(1, done("Built and opened Vector Remote", { action: "run", target: APP.target }, 66, 28)),
    part(2, done("Tapped “Sessions”", { action: "tap", label: "Sessions", thumb: LIVE }, 24, 22)),
    part(3, done("Looked at the screen", { action: "observe", thumb: LIVE }, 18, 17)),
    part(4, done("Tapped “Needs you” · Sessions", { action: "tap", label: "Needs you", thumb: NEEDS_YOU }, 12, 10)),
    part(5, {
      status: "running",
      input: { action: "tap" },
      title: "Tapping “Done”",
      metadata: {
        action: "tap",
        device: APP.device,
        label: "Done",
        ...(state === "control" ? { paused: true } : {}),
      },
      time: { start: now - 2_000 },
    }),
  ]
}

export function simulatorAsk(sessionID: string): PermissionRequest {
  return {
    id: `per_simulator_${sessionID}`,
    sessionID,
    permission: "simulator",
    patterns: ["use"],
    always: ["use"],
    metadata: {},
  }
}
