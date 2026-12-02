/**
 * punctuality.ts — the server function the browser calls for a train's history (see punctuality-client.ts).
 */
import { createServerFn } from "@tanstack/react-start"
import { fetchPunctuality, validate } from "./punctuality-client"

export type { PunctualityResult, TrainPunctuality } from "./punctuality-client"

export const getPunctuality = createServerFn({ method: "POST" })
  .validator(validate)
  .handler(({ data }) => fetchPunctuality(data))
