import { beforeEach, describe, expect, it } from "bun:test"

import { TripRef } from "../../../src/siri/correlate"
import { MatchedVisit, buildSnapshot } from "../../../src/siri/snapshot"
import {
  StopObservation,
  aggregateMonthly,
  departedStops,
  formatClock,
  monthsEndingAt,
  recordPunctuality,
  resetRecordedStops,
  toTrainPunctuality,
} from "../../../src/siri/punctuality-store"
import { PunctualityQuery, currentIsraelMonth } from "../../../src/routes/punctuality"
import { toEpochMs } from "../../../src/utils/gtfs-time"

const DATE = "2026-11-15"
const sec = (clock: string) => clock.split(":").reduce((acc, v, i) => acc + Number(v) * [3600, 60][i], 0)
const ts = (clock: string) => toEpochMs(DATE, sec(clock))

// Train 244: Savidor 11:32 -> Herzliya 11:50 -> Binyamina 12:10.
const ref: TripRef = {
  trainNumber: 244,
  serviceDate: DATE,
  routeId: "R1",
  originDepTs: ts("11:32"),
  originRailId: 3700,
  destRailId: 3400,
  arrByRailId: new Map([
    [3700, ts("11:32")],
    [3500, ts("11:50")],
    [3400, ts("12:10")],
  ]),
}
const visit = (railId: number, expected: string, extra: Partial<MatchedVisit> = {}): MatchedVisit => ({
  tripRef: ref,
  railId,
  expectedArrNaive: ts(expected),
  ...extra,
})

const observation = (extra: Partial<StopObservation> = {}): StopObservation => ({
  serviceDate: DATE,
  trainNumber: 244,
  railId: 3500,
  delayMin: 3,
  expectedArr: ts("11:53"),
  cancelled: false,
  ...extra,
})

describe("departedStops", () => {
  const live = () => buildSnapshot([visit(3700, "11:36"), visit(3500, "11:56"), visit(3400, "12:15")], "1", ts("11:30"))

  it("reports a stop once, in the cycle its visit leaves the feed", () => {
    const first = live()
    // The train left Savidor: its visit is gone, the snapshot carries it.
    const second = buildSnapshot([visit(3500, "11:56"), visit(3400, "12:15")], "1", ts("11:37"), first)
    expect(departedStops(second, first)).toEqual([
      { serviceDate: DATE, trainNumber: 244, railId: 3700, delayMin: 4, expectedArr: ts("11:36"), cancelled: false },
    ])

    // Next cycle: Savidor is still carried, so it is not new.
    const third = buildSnapshot([visit(3500, "11:56"), visit(3400, "12:15")], "1", ts("11:38"), second)
    expect(departedStops(third, second)).toEqual([])
  })

  it("reports every remaining stop when the whole train leaves the feed", () => {
    const first = live()
    const gone = buildSnapshot([], "1", ts("12:20"), first)
    expect(
      departedStops(gone, first)
        .map((o) => o.railId)
        .sort(),
    ).toEqual([3400, 3500, 3700])
  })

  it("reports nothing without a previous snapshot", () => {
    expect(departedStops(live(), null)).toEqual([])
  })

  it("flags a cancelled call", () => {
    const first = buildSnapshot([visit(3700, "11:32", { status: "cancelled" }), visit(3500, "11:50")], "1", ts("11:30"))
    const second = buildSnapshot([visit(3500, "11:50")], "1", ts("11:33"), first)
    expect(departedStops(second, first)).toEqual([
      { serviceDate: DATE, trainNumber: 244, railId: 3700, delayMin: null, expectedArr: ts("11:32"), cancelled: true },
    ])
  })
})

describe("aggregateMonthly", () => {
  it("adds observations of the same train and station in one month into one row", () => {
    const rows = aggregateMonthly(
      [
        observation({ delayMin: 2, expectedArr: ts("11:52") }),
        observation({ serviceDate: "2026-11-16", delayMin: 10, expectedArr: toEpochMs("2026-11-16", sec("12:00")) }),
        observation({ delayMin: -1, expectedArr: ts("11:49") }), // early counts as 0 and on time
      ],
      5,
    )
    expect(rows).toEqual([
      {
        month: "2026-11",
        trainNumber: 244,
        railId: 3500,
        samples: 3,
        onTime: 2,
        delaySumMin: 12,
        maxDelayMin: 10,
        arrivalSumSec: sec("11:52") + sec("12:00") + sec("11:49"),
        cancelled: 0,
      },
    ])
  })

  it("keeps months, trains and stations apart", () => {
    const rows = aggregateMonthly(
      [
        observation(),
        observation({ serviceDate: "2026-12-01", expectedArr: toEpochMs("2026-12-01", sec("11:53")) }),
        observation({ trainNumber: 246 }),
        observation({ railId: 3400 }),
      ],
      5,
    )
    expect(rows.map((r) => `${r.month}#${r.trainNumber}#${r.railId}`).sort()).toEqual([
      "2026-11#244#3400",
      "2026-11#244#3500",
      "2026-11#246#3500",
      "2026-12#244#3500",
    ])
  })

  it("counts cancellations apart from samples and skips stops without a usable delay", () => {
    const rows = aggregateMonthly([observation({ cancelled: true, delayMin: null }), observation({ delayMin: null })], 5)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ samples: 0, cancelled: 1, arrivalSumSec: 0 })
  })
})

describe("recordPunctuality", () => {
  type Statement = { sql: string; params: unknown[] }
  const fakeDb = (fail = false) => {
    const batches: Statement[][] = []
    const database = {
      prepare: (sql: string) => ({ bind: (...params: unknown[]) => ({ sql, params }) }),
      batch: async (statements: Statement[]) => {
        if (fail) throw new Error("D1 down")
        batches.push(statements)
        return []
      },
    }
    return { database: database as any, batches }
  }

  beforeEach(resetRecordedStops)

  it("upserts increments and never counts the same stop twice", async () => {
    const { database, batches } = fakeDb()
    expect(await recordPunctuality([observation()], 5, database)).toBe(1)
    expect(batches).toHaveLength(1)
    expect(batches[0][0].sql).toContain("ON CONFLICT (month, train_number, rail_id) DO UPDATE")
    expect(batches[0][0].params).toEqual(["2026-11", 244, 3500, 1, 1, 3, 3, sec("11:53"), 0])

    expect(await recordPunctuality([observation()], 5, database)).toBe(0)
    expect(batches).toHaveLength(1)
  })

  it("splits large writes to stay under D1's 100 bound parameters", async () => {
    const { database, batches } = fakeDb()
    const many = Array.from({ length: 25 }, (_, i) => observation({ trainNumber: 1000 + i }))
    expect(await recordPunctuality(many, 5, database)).toBe(25)
    expect(batches[0].map((s) => s.params.length)).toEqual([99, 99, 27])
  })

  it("returns 0 and does not throw when the write fails, so the stops can be retried", async () => {
    const failing = fakeDb(true)
    expect(await recordPunctuality([observation()], 5, failing.database)).toBe(0)
    const working = fakeDb()
    expect(await recordPunctuality([observation()], 5, working.database)).toBe(1)
  })
})

describe("reading", () => {
  it("turns sums into averages", () => {
    expect(
      toTrainPunctuality({
        train_number: 244,
        samples: 4,
        on_time: 3,
        delay_sum_min: 9,
        max_delay_min: 6,
        arrival_sum_sec: 4 * sec("11:53"),
        cancelled: 1,
      }),
    ).toEqual({
      trainNumber: 244,
      samples: 4,
      onTimeCount: 3,
      delayedCount: 1,
      onTimePercent: 75,
      averageDelayMinutes: 2.3,
      maxDelayMinutes: 6,
      averageArrivalTime: "11:53",
      cancelled: 1,
    })
  })

  it("lists the months of a period, across a year boundary", () => {
    expect(monthsEndingAt("2027-02", 3)).toEqual(["2026-12", "2027-01", "2027-02"])
    expect(monthsEndingAt("2026-11", 1)).toEqual(["2026-11"])
  })

  it("formats a post-midnight arrival on the clock", () => {
    expect(formatClock(sec("24:20"))).toBe("00:20")
    expect(formatClock(sec("08:05") + 29)).toBe("08:05")
  })
})

describe("PunctualityQuery", () => {
  it("parses the station, the train list and an optional month", () => {
    expect(PunctualityQuery.parse({ station: "3700", trains: "622,230,622" })).toEqual({
      station: 3700,
      trains: [622, 230],
      months: 1,
    })
    expect(PunctualityQuery.parse({ station: "3700", trains: "622", months: "3" }).months).toBe(3)
    expect(PunctualityQuery.parse({ station: "3700", trains: "622", month: "2026-11" }).month).toBe("2026-11")
  })

  it("rejects bad input", () => {
    expect(PunctualityQuery.safeParse({ station: "x", trains: "622" }).success).toBe(false)
    expect(PunctualityQuery.safeParse({ station: "3700", trains: "622,abc" }).success).toBe(false)
    expect(PunctualityQuery.safeParse({ station: "3700", trains: "622", month: "2026-13" }).success).toBe(false)
    expect(PunctualityQuery.safeParse({ station: "3700", trains: "622", months: "13" }).success).toBe(false)
    expect(PunctualityQuery.safeParse({ station: "3700", trains: "622", months: "0" }).success).toBe(false)
    const tooMany = Array.from({ length: 51 }, (_, i) => i + 1).join(",")
    expect(PunctualityQuery.safeParse({ station: "3700", trains: tooMany }).success).toBe(false)
  })

  it("defaults to the month on the Israel clock", () => {
    // 2026-11-30 23:30 UTC is already December 1st in Israel (UTC+2).
    expect(currentIsraelMonth(Date.parse("2026-11-30T23:30:00Z"))).toBe("2026-12")
  })
})
