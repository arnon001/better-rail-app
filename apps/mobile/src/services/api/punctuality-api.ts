/**
 * punctuality-api.ts — how late a train usually is at a station, from the server's history (`/punctuality`).
 *
 * The server adds every observed arrival into monthly totals; the app asks for a few months at a time so
 * there are enough arrivals to average even early in a month.
 */
import axios, { AxiosInstance, AxiosResponse } from "axios"
import { API_CONFIG } from "@/config/api-config"

export type TrainPunctuality = {
  trainNumber: number
  /** Arrivals measured in the period. */
  samples: number
  /** Arrivals late by at most `onTimeMinutes`... */
  onTimeCount: number
  /** ...and the ones later than that. */
  delayedCount: number
  onTimePercent: number
  averageDelayMinutes: number
  maxDelayMinutes: number
  /** "HH:MM" */
  averageArrivalTime: string
  cancelled: number
}

export type PunctualityResult = {
  month: string
  months: number
  fromMonth: string
  station: number
  onTimeMinutes: number
  trains: TrainPunctuality[]
}

/** How many months of history the app asks for. */
export const PUNCTUALITY_MONTHS = 3

export class PunctualityApi {
  axiosInstance: AxiosInstance

  constructor() {
    this.axiosInstance = axios.create({
      baseURL: API_CONFIG.PUNCTUALITY,
      timeout: 15000,
      headers: { Accept: "application/json" },
    })
  }

  /** The train's history at the station, or null when nothing was recorded for it. */
  async getTrainPunctuality(
    stationId: number,
    trainNumber: number,
  ): Promise<PunctualityResult & { train: TrainPunctuality | null }> {
    const response: AxiosResponse<PunctualityResult> = await this.axiosInstance.get("", {
      params: { station: stationId, trains: trainNumber, months: PUNCTUALITY_MONTHS },
    })
    const train = response.data.trains.find((t) => t.trainNumber === trainNumber) ?? null
    return { ...response.data, train }
  }
}

export const punctualityApi = new PunctualityApi()
