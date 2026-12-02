/**
 * punctuality.test.ts — the monthly totals on a real (local) D1, read back through the Worker.
 */
import { SELF, env } from "cloudflare:test"
import { beforeEach, describe, expect, it } from "vitest"

import { applySchema } from "../../src/db"
import { recordPunctuality, resetRecordedStops, type StopObservation } from "../../src/siri/punctuality-store"
import { toEpochMs } from "../../src/utils/gtfs-time"

const api = "https://api.test/api/v1"

const arrival = (serviceDate: string, clock: string) => {
  const [h, m] = clock.split(":").map(Number)
  return toEpochMs(serviceDate, h * 3600 + m * 60)
}
const observation = (serviceDate: string, delayMin: number, clock: string, trainNumber = 622): StopObservation => ({
  serviceDate,
  trainNumber,
  railId: 3700,
  delayMin,
  expectedArr: arrival(serviceDate, clock),
  cancelled: false,
})

beforeEach(async () => {
  resetRecordedStops()
  await applySchema(env.DB)
  await env.DB.prepare("DELETE FROM train_punctuality_monthly").run()
})

describe("punctuality", () => {
  it("adds every day of a month into one row per train and station, and serves the averages", async () => {
    await recordPunctuality([observation("2026-11-02", 2, "07:52"), observation("2026-11-03", 10, "08:00")], 5, env.DB)
    await recordPunctuality([observation("2026-11-04", 0, "07:50"), observation("2026-11-04", 1, "09:01", 230)], 5, env.DB)
    await recordPunctuality([observation("2026-12-01", 30, "08:20")], 5, env.DB)

    const { results } = await env.DB.prepare(
      "SELECT month, train_number, samples FROM train_punctuality_monthly ORDER BY month, train_number",
    ).all()
    expect(results).toEqual([
      { month: "2026-11", train_number: 230, samples: 1 },
      { month: "2026-11", train_number: 622, samples: 3 },
      { month: "2026-12", train_number: 622, samples: 1 },
    ])

    const res = await SELF.fetch(`${api}/punctuality?station=3700&trains=622,230,999&month=2026-11`)
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("public, max-age=600")
    expect(await res.json()).toEqual({
      month: "2026-11",
      months: 1,
      fromMonth: "2026-11",
      station: 3700,
      onTimeMinutes: 5,
      trains: [
        {
          trainNumber: 230,
          samples: 1,
          onTimeCount: 1,
          delayedCount: 0,
          onTimePercent: 100,
          averageDelayMinutes: 1,
          maxDelayMinutes: 1,
          averageArrivalTime: "09:01",
          cancelled: 0,
        },
        {
          trainNumber: 622,
          samples: 3,
          onTimeCount: 2,
          delayedCount: 1,
          onTimePercent: 67,
          averageDelayMinutes: 4,
          maxDelayMinutes: 10,
          averageArrivalTime: "07:54",
          cancelled: 0,
        },
      ],
    })
  })

  it("adds up several months when asked for a longer period", async () => {
    await recordPunctuality(
      [
        observation("2026-11-02", 2, "07:52"),
        observation("2026-11-03", 10, "08:00"),
        observation("2026-11-04", 0, "07:50"),
        observation("2026-12-01", 30, "08:20"),
      ],
      5,
      env.DB,
    )

    const res = await SELF.fetch(`${api}/punctuality?station=3700&trains=622&month=2026-12&months=2`)
    const body = (await res.json()) as any
    expect(body).toMatchObject({ month: "2026-12", months: 2, fromMonth: "2026-11" })
    expect(body.trains).toEqual([
      {
        trainNumber: 622,
        samples: 4,
        onTimeCount: 2,
        delayedCount: 2,
        onTimePercent: 50,
        averageDelayMinutes: 10.5,
        maxDelayMinutes: 30,
        averageArrivalTime: "08:01",
        cancelled: 0,
      },
    ])
  })

  it("answers 400 for a bad query", async () => {
    expect((await SELF.fetch(`${api}/punctuality?station=3700`)).status).toBe(400)
    expect((await SELF.fetch(`${api}/punctuality?station=3700&trains=1&month=26-11`)).status).toBe(400)
  })
})
