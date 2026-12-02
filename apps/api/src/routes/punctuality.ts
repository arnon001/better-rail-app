/**
 * punctuality.ts — `/punctuality`: how late trains usually are at a station.
 *
 *   GET /punctuality?station=3700&trains=622,230[&month=2026-11][&months=3]
 *     -> { month, months, fromMonth, station, onTimeMinutes, trains: [{ trainNumber, samples, onTimeCount,
 *          delayedCount, onTimePercent, averageDelayMinutes, maxDelayMinutes, averageArrivalTime, cancelled }] }
 *
 * `month` is the last month of the period and defaults to the current month in Israel; `months` (1-12,
 * default 1) is how many months the period spans, so early in a month the app can still show a solid
 * average. Trains with nothing recorded in the period are left out of `trains`. The numbers come from
 * the SIRI poller (siri/punctuality-store.ts); they change slowly, so the reply may be cached a while.
 */
import { Elysia } from "elysia"
import { z } from "zod"

import { config } from "../config"
import { logNames, logger } from "../logs"
import { monthsEndingAt, readPunctuality } from "../siri/punctuality-store"
import { createRateLimiter } from "../utils/rate-limiter"
import { israelWallClockMs } from "../utils/israel-time"
import { json, rateLimited } from "./helpers"

const MAX_TRAINS = 50
const MAX_MONTHS = 12

export const PunctualityQuery = z.object({
  station: z.coerce.number().int().positive(),
  trains: z
    .string()
    .regex(/^\d{1,6}(,\d{1,6})*$/)
    .transform((value) => [...new Set(value.split(",").map(Number))])
    .refine((trains) => trains.length <= MAX_TRAINS),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  months: z.coerce.number().int().min(1).max(MAX_MONTHS).default(1),
})

/** "YYYY-MM" of the Israel wall clock now. */
export const currentIsraelMonth = (realMs = Date.now()) => new Date(israelWallClockMs(realMs)).toISOString().slice(0, 7)

const limiter = createRateLimiter(10 * 60 * 1000, 1000)

export const punctualityRoutes = new Elysia({ prefix: "/punctuality" })
  .onBeforeHandle(rateLimited(limiter))
  .get("/", async (ctx) => {
    const parsed = PunctualityQuery.safeParse(ctx.query)
    if (!parsed.success) {
      return json(ctx, 400, {
        error: `Expected a numeric \`station\`, \`trains\` as a comma-separated list of up to ${MAX_TRAINS} train numbers, an optional \`month\` (YYYY-MM) and an optional \`months\` (1-${MAX_MONTHS})`,
      })
    }

    const { station, trains, months } = parsed.data
    const month = parsed.data.month ?? currentIsraelMonth()
    const period = monthsEndingAt(month, months)
    try {
      const results = await readPunctuality(period, station, trains)
      ctx.set.headers["cache-control"] = "public, max-age=600"
      return {
        month,
        months,
        fromMonth: period[0],
        station,
        onTimeMinutes: config.punctualityOnTimeMinutes,
        trains: results,
      }
    } catch (error) {
      logger.error(logNames.punctuality.readFailed, { error })
      return json(ctx, 500, { error: "Punctuality is not available right now" })
    }
  })
