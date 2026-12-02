/**
 * punctuality-store.ts — how late each train usually is, kept as monthly totals.
 *
 * The SIRI feed is forward-looking: a stop's visit leaves the feed the moment the
 * train departs it, and the snapshot then carries the stop's last entry forward
 * (`seenAt`, see snapshot.ts). That carry is the stop's final word — its last
 * expected arrival and delay — so each stop is recorded exactly once, in the cycle
 * where it goes from live to carried.
 *
 * Nothing per ride is stored. Every observation is added into one row per (month,
 * train, station) of running sums (train_punctuality_monthly), so the table grows
 * by about 7-8k rows a month for the whole network however many days are observed.
 * The averages are sums divided by samples when read.
 */
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types"
import { db, query } from "../db"
import { logNames, logger } from "../logs"
import { serviceMidnightMs } from "../utils/gtfs-time"
import type { SiriSnapshot } from "./types"

/** One stop's final observation, taken when the train left it. */
export type StopObservation = {
  serviceDate: string
  trainNumber: number
  railId: number
  /** Minutes late against the scheduled arrival; null when unusable (noReport, no prediction). */
  delayMin: number | null
  /** The last expected arrival, as a naive wall-clock epoch (gtfs-time convention). */
  expectedArr?: number
  cancelled: boolean
}

/** One row's increments. */
export type MonthlyTotals = {
  month: string
  trainNumber: number
  railId: number
  samples: number
  onTime: number
  delaySumMin: number
  maxDelayMin: number
  arrivalSumSec: number
  cancelled: number
}

const observationKey = (o: Pick<StopObservation, "serviceDate" | "trainNumber" | "railId">) =>
  `${o.serviceDate}#${o.trainNumber}#${o.railId}`

/**
 * The stops whose visit left the feed in this cycle: carried in `snapshot`, live in `previous`.
 * A stop that was already carried before, or that `previous` never saw, is not new.
 */
export const departedStops = (snapshot: SiriSnapshot, previous: SiriSnapshot | null | undefined): StopObservation[] => {
  if (!previous) return []
  const out: StopObservation[] = []
  for (const [key, train] of Object.entries(snapshot.trains)) {
    const prevTrain = previous.trains[key]
    if (!prevTrain) continue
    const [serviceDate, trainNumberText] = key.split("#")
    const trainNumber = Number(trainNumberText)
    if (!serviceDate || !Number.isInteger(trainNumber)) continue

    for (const [railIdText, station] of Object.entries(train.stations)) {
      const before = prevTrain.stations[railIdText]
      if (station.seenAt === undefined || !before || before.seenAt !== undefined) continue
      out.push({
        serviceDate,
        trainNumber,
        railId: Number(railIdText),
        delayMin: station.delayMin,
        expectedArr: station.expectedArr,
        cancelled: station.status === "cancelled" || train.cancelled === true,
      })
    }
  }
  return out
}

/** Folds observations into per-(month, train, station) increments. Unusable ones are skipped. */
export const aggregateMonthly = (observations: StopObservation[], onTimeMinutes: number): MonthlyTotals[] => {
  const rows = new Map<string, MonthlyTotals>()
  for (const o of observations) {
    const isSample = !o.cancelled && o.delayMin !== null && o.expectedArr !== undefined
    if (!o.cancelled && !isSample) continue

    const month = o.serviceDate.slice(0, 7)
    const key = `${month}#${o.trainNumber}#${o.railId}`
    let row = rows.get(key)
    if (!row) {
      row = {
        month,
        trainNumber: o.trainNumber,
        railId: o.railId,
        samples: 0,
        onTime: 0,
        delaySumMin: 0,
        maxDelayMin: 0,
        arrivalSumSec: 0,
        cancelled: 0,
      }
      rows.set(key, row)
    }

    if (o.cancelled) {
      row.cancelled++
      continue
    }
    // Trains here don't run early; an early prediction is noise and counts as on time.
    const delay = Math.max(0, o.delayMin!)
    row.samples++
    row.delaySumMin += delay
    row.maxDelayMin = Math.max(row.maxDelayMin, delay)
    if (delay <= onTimeMinutes) row.onTime++
    row.arrivalSumSec += Math.round((o.expectedArr! - serviceMidnightMs(o.serviceDate)) / 1000)
  }
  return [...rows.values()]
}

const PARAMS_PER_ROW = 9
// D1 binds at most 100 parameters per statement.
const ROWS_PER_STATEMENT = Math.floor(100 / PARAMS_PER_ROW)

// Stops already counted by this isolate. A stop is recorded on its live-to-carried edge, which
// happens once, but a visit that briefly reappears in the feed would cross that edge again.
const recorded = new Map<string, string>() // key -> service date, for pruning
const PRUNE_AFTER_DAYS = 2

const prune = (today: string) => {
  const cutoff = serviceMidnightMs(today) - PRUNE_AFTER_DAYS * 86_400_000
  for (const [key, date] of recorded) if (serviceMidnightMs(date) < cutoff) recorded.delete(key)
}

/** Tests: forget which stops were counted. */
export const resetRecordedStops = () => recorded.clear()

/**
 * Adds the observations into the monthly totals. Returns the number of stops counted.
 * Never throws: a failed write is logged and those stops are lost for the month, which only
 * thins the sample.
 */
export const recordPunctuality = async (
  observations: StopObservation[],
  onTimeMinutes: number,
  database: D1Database = db(),
): Promise<number> => {
  const fresh = observations.filter((o) => !recorded.has(observationKey(o)))
  const rows = aggregateMonthly(fresh, onTimeMinutes)
  if (rows.length === 0) return 0

  const statements: D1PreparedStatement[] = []
  for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(i, i + ROWS_PER_STATEMENT)
    const values = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")
    const params = chunk.flatMap((r) => [
      r.month,
      r.trainNumber,
      r.railId,
      r.samples,
      r.onTime,
      r.delaySumMin,
      r.maxDelayMin,
      r.arrivalSumSec,
      r.cancelled,
    ])
    statements.push(
      database
        .prepare(
          `INSERT INTO train_punctuality_monthly
             (month, train_number, rail_id, samples, on_time, delay_sum_min, max_delay_min, arrival_sum_sec, cancelled)
           VALUES ${values}
           ON CONFLICT (month, train_number, rail_id) DO UPDATE SET
             samples         = samples + excluded.samples,
             on_time         = on_time + excluded.on_time,
             delay_sum_min   = delay_sum_min + excluded.delay_sum_min,
             max_delay_min   = MAX(max_delay_min, excluded.max_delay_min),
             arrival_sum_sec = arrival_sum_sec + excluded.arrival_sum_sec,
             cancelled       = cancelled + excluded.cancelled,
             updated_at      = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
        )
        .bind(...params),
    )
  }

  try {
    await database.batch(statements)
  } catch (error) {
    logger.error(logNames.punctuality.writeFailed, { error, rows: rows.length })
    return 0
  }

  let latest = ""
  for (const o of fresh) {
    recorded.set(observationKey(o), o.serviceDate)
    if (o.serviceDate > latest) latest = o.serviceDate
  }
  if (latest) prune(latest)
  return rows.reduce((sum, r) => sum + r.samples + r.cancelled, 0)
}

// --- reading ---------------------------------------------------------------------

export type TrainPunctuality = {
  trainNumber: number
  /** Arrivals measured in the period. */
  samples: number
  /** Of those, how many were late by at most the on-time threshold... */
  onTimeCount: number
  /** ...and how many were later than that (onTimeCount + delayedCount = samples). */
  delayedCount: number
  /** Share of those that were on time, 0-100, rounded. */
  onTimePercent: number
  averageDelayMinutes: number
  maxDelayMinutes: number
  /** The average actual arrival at the station, "HH:MM" (Israel time). */
  averageArrivalTime: string
  cancelled: number
}

const pad = (n: number) => String(n).padStart(2, "0")

/** Seconds from service-day midnight -> "HH:MM" on the clock (a post-midnight arrival wraps to 00:xx). */
export const formatClock = (offsetSec: number) => {
  const minutes = Math.round(offsetSec / 60)
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
}

type Row = {
  train_number: number
  samples: number
  on_time: number
  delay_sum_min: number
  max_delay_min: number
  arrival_sum_sec: number
  cancelled: number
}

export const toTrainPunctuality = (row: Row): TrainPunctuality => ({
  trainNumber: row.train_number,
  samples: row.samples,
  onTimeCount: row.on_time,
  delayedCount: row.samples - row.on_time,
  onTimePercent: row.samples ? Math.round((row.on_time / row.samples) * 100) : 0,
  averageDelayMinutes: row.samples ? Math.round((row.delay_sum_min / row.samples) * 10) / 10 : 0,
  maxDelayMinutes: row.max_delay_min,
  averageArrivalTime: row.samples ? formatClock(row.arrival_sum_sec / row.samples) : "",
  cancelled: row.cancelled,
})

/** The `count` months ending at `month` ("YYYY-MM"), oldest first. */
export const monthsEndingAt = (month: string, count: number): string[] => {
  const [year, monthNumber] = month.split("-").map(Number)
  const out: string[] = []
  for (let back = count - 1; back >= 0; back--) {
    const date = new Date(Date.UTC(year, monthNumber - 1 - back, 1))
    out.push(date.toISOString().slice(0, 7))
  }
  return out
}

/**
 * The totals for these trains at one station over the given months, added together (each train's
 * months summed, its max the largest). Trains with nothing recorded in them are left out.
 */
export const readPunctuality = async (
  months: string[],
  railId: number,
  trainNumbers: number[],
  database: D1Database = db(),
): Promise<TrainPunctuality[]> => {
  if (trainNumbers.length === 0 || months.length === 0) return []
  const monthList = months.map(() => "?").join(", ")
  const trainList = trainNumbers.map(() => "?").join(", ")
  const { rows } = await query<Row>(
    `SELECT train_number,
            SUM(samples) AS samples, SUM(on_time) AS on_time, SUM(delay_sum_min) AS delay_sum_min,
            MAX(max_delay_min) AS max_delay_min, SUM(arrival_sum_sec) AS arrival_sum_sec, SUM(cancelled) AS cancelled
       FROM train_punctuality_monthly
      WHERE month IN (${monthList}) AND rail_id = ? AND train_number IN (${trainList})
      GROUP BY train_number
      ORDER BY train_number`,
    [...months, railId, ...trainNumbers],
    database,
  )
  return rows.map(toTrainPunctuality)
}
