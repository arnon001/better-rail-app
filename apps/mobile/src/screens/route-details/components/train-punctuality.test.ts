import { describe, expect, it } from "bun:test"
import { MIN_PUNCTUALITY_SAMPLES, summarizePunctuality } from "./train-punctuality"
import type { TrainPunctuality } from "@/services/api"

const ARRIVAL = new Date("2026-11-17T07:50:00").getTime()

const history = (extra: Partial<TrainPunctuality> = {}): TrainPunctuality => ({
  trainNumber: 622,
  samples: 20,
  onTimeCount: 16,
  delayedCount: 4,
  onTimePercent: 80,
  averageDelayMinutes: 3.4,
  maxDelayMinutes: 14,
  averageArrivalTime: "07:53",
  cancelled: 0,
  ...extra,
})

describe("summarizePunctuality", () => {
  it("adds the average lateness to the scheduled arrival", () => {
    expect(summarizePunctuality(ARRIVAL, history(), 5)).toEqual({
      averageDelayMinutes: 3,
      onTimeCount: 16,
      delayedCount: 4,
      samples: 20,
      estimatedArrival: ARRIVAL + 3 * 60_000,
      onTimeMinutes: 5,
    })
  })

  it("rounds to whole minutes, so a train under half a minute late is on time", () => {
    const summary = summarizePunctuality(ARRIVAL, history({ averageDelayMinutes: 0.4 }), 5)
    expect(summary?.averageDelayMinutes).toBe(0)
    expect(summary?.estimatedArrival).toBe(ARRIVAL)
  })

  it("shows nothing without enough history", () => {
    expect(summarizePunctuality(ARRIVAL, null, 5)).toBeNull()
    expect(summarizePunctuality(ARRIVAL, history({ samples: MIN_PUNCTUALITY_SAMPLES - 1 }), 5)).toBeNull()
    expect(summarizePunctuality(ARRIVAL, history({ samples: MIN_PUNCTUALITY_SAMPLES }), 5)).not.toBeNull()
  })
})
