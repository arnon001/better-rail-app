/**
 * train-punctuality.ts — turns a train's arrival history into what the route details screen shows:
 * its average lateness, how many arrivals were on time or late, and the arrival time to expect today.
 */
import type { TrainPunctuality } from "@/services/api"

/** Fewer arrivals than this say more about chance than about the train, so nothing is shown. */
export const MIN_PUNCTUALITY_SAMPLES = 5

export type PunctualitySummary = {
  /** Average minutes late, rounded to whole minutes (0 = usually on time). */
  averageDelayMinutes: number
  onTimeCount: number
  delayedCount: number
  samples: number
  /** The scheduled arrival plus the average lateness, as an epoch (ms). */
  estimatedArrival: number
  /** What "on time" means: late by at most this many minutes. */
  onTimeMinutes: number
}

export const summarizePunctuality = (
  scheduledArrival: number,
  history: TrainPunctuality | null | undefined,
  onTimeMinutes: number,
): PunctualitySummary | null => {
  if (!history || history.samples < MIN_PUNCTUALITY_SAMPLES) return null
  const averageDelayMinutes = Math.max(0, Math.round(history.averageDelayMinutes))
  return {
    averageDelayMinutes,
    onTimeCount: history.onTimeCount,
    delayedCount: history.delayedCount,
    samples: history.samples,
    estimatedArrival: scheduledArrival + averageDelayMinutes * 60_000,
    onTimeMinutes,
  }
}
