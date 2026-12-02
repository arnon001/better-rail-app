import { describe, expect, it } from "bun:test"
import { MIN_PUNCTUALITY_SAMPLES, summarizePunctuality } from "./punctuality"
import { apiRoot, type TrainPunctuality } from "./api/punctuality-client"
import { formatClock, naiveFromParts } from "./time"

const ARRIVAL = naiveFromParts("2026-11-17", "07:50")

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
    const summary = summarizePunctuality(ARRIVAL, history())
    expect(summary).toMatchObject({ averageDelayMinutes: 3, onTimeCount: 16, delayedCount: 4, samples: 20 })
    expect(formatClock(summary!.estimatedArrival)).toBe("07:53")
  })

  it("rounds to whole minutes, so under half a minute late is on time", () => {
    const summary = summarizePunctuality(ARRIVAL, history({ averageDelayMinutes: 0.4 }))
    expect(summary?.averageDelayMinutes).toBe(0)
    expect(summary?.estimatedArrival).toBe(ARRIVAL)
  })

  it("shows nothing without enough history", () => {
    expect(summarizePunctuality(ARRIVAL, null)).toBeNull()
    expect(summarizePunctuality(ARRIVAL, history({ samples: MIN_PUNCTUALITY_SAMPLES - 1 }))).toBeNull()
  })
})

describe("apiRoot", () => {
  it("follows the timetable base, so one setting points everything at one server", () => {
    expect(apiRoot({ RAIL_API_BASE: "http://10.0.0.5:8787/api/v1/rail-api" })).toBe("http://10.0.0.5:8787/api/v1")
  })

  it("can be set on its own, and defaults to production", () => {
    expect(apiRoot({ BETTER_RAIL_API_BASE: "http://x/api/v1", RAIL_API_BASE: "http://y/api/v1/rail-api" })).toBe(
      "http://x/api/v1",
    )
    expect(apiRoot({})).toBe("https://api.better-rail.co.il/api/v1")
  })
})
