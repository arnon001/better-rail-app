/**
 * punctuality-client.ts — how late a train usually is at a station, from the API's history (`/punctuality`).
 *
 * Called through a server function (`punctuality.ts`), like `find-routes.ts`, so the browser never talks to the
 * API directly. One setting points both at one server: `RAIL_API_BASE` (".../api/v1/rail-api") and this endpoint
 * share its `/api/v1` root, and `BETTER_RAIL_API_BASE` overrides that root on its own. A failure answers null: the
 * history is a nice-to-have, never a reason for the page to break.
 */

export interface TrainPunctuality {
  trainNumber: number
  samples: number
  onTimeCount: number
  delayedCount: number
  onTimePercent: number
  averageDelayMinutes: number
  maxDelayMinutes: number
  /** "HH:MM" */
  averageArrivalTime: string
  cancelled: number
}

export interface PunctualityResult {
  onTimeMinutes: number
  train: TrainPunctuality | null
}

/** How many months of history to ask for, so early in a month there is still enough to average. */
export const PUNCTUALITY_MONTHS = 3
const REQUEST_TIMEOUT_MS = 8_000

export const apiRoot = (env: Record<string, string | undefined> = process.env) =>
  env.BETTER_RAIL_API_BASE ??
  (env.RAIL_API_BASE ? env.RAIL_API_BASE.replace(/\/rail-api\/?$/, "") : "https://api.better-rail.co.il/api/v1")

type Input = { stationId: string; trainNumber: number }

export function validate(input: unknown): Input {
  const data = (input ?? {}) as Partial<Input>
  const stationId = String(data.stationId ?? "")
  const trainNumber = Number(data.trainNumber)
  if (!/^\d+$/.test(stationId)) throw new Error("Invalid station")
  if (!Number.isInteger(trainNumber) || trainNumber <= 0) throw new Error("Invalid train number")
  return { stationId, trainNumber }
}

export async function fetchPunctuality({ stationId, trainNumber }: Input): Promise<PunctualityResult | null> {
  const url = new URL(`${apiRoot()}/punctuality`)
  url.search = new URLSearchParams({
    station: stationId,
    trains: String(trainNumber),
    months: String(PUNCTUALITY_MONTHS),
  }).toString()
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "better-rail-web/1.0 (+https://better-rail.co.il)" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { onTimeMinutes: number; trains: TrainPunctuality[] }
    return { onTimeMinutes: body.onTimeMinutes, train: body.trains.find((t) => t.trainNumber === trainNumber) ?? null }
  } catch {
    return null
  }
}
