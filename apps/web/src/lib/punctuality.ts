/**
 * punctuality.ts — turns a train's arrival history into what route details shows: its average lateness, how
 * many recent arrivals were on time or late, and the arrival to expect from that history.
 */
import type { TrainPunctuality } from "@/lib/api/punctuality-client"
import { addMinutes, type NaiveTime } from "@/lib/time"

/** Fewer arrivals than this say more about chance than about the train, so nothing is shown. */
export const MIN_PUNCTUALITY_SAMPLES = 5

export interface PunctualitySummary {
  /** Average minutes late, rounded to whole minutes (0 = usually on time). */
  averageDelayMinutes: number
  onTimeCount: number
  delayedCount: number
  samples: number
  /** The scheduled arrival plus the average lateness. */
  estimatedArrival: NaiveTime
}

export function summarizePunctuality(
  scheduledArrival: NaiveTime,
  history: TrainPunctuality | null | undefined,
): PunctualitySummary | null {
  if (!history || history.samples < MIN_PUNCTUALITY_SAMPLES) return null
  const averageDelayMinutes = Math.max(0, Math.round(history.averageDelayMinutes))
  return {
    averageDelayMinutes,
    onTimeCount: history.onTimeCount,
    delayedCount: history.delayedCount,
    samples: history.samples,
    estimatedArrival: addMinutes(scheduledArrival, averageDelayMinutes),
  }
}
