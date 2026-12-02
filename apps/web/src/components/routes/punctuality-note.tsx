/**
 * punctuality-note.tsx — under a train's arrival station: how late it usually gets there, how many of its recent
 * arrivals were on time or late, and the arrival time to expect from that history.
 *
 * The numbers are the API's record of past arrivals (`/punctuality`), not today's live delay. With too little
 * history, or when the request fails, nothing is shown.
 */
import { useQuery } from "@tanstack/react-query"
import { History } from "lucide-react"
import { getPunctuality } from "@/lib/api/punctuality"
import { summarizePunctuality } from "@/lib/punctuality"
import { formatClock, type NaiveTime } from "@/lib/time"
import { useT } from "@/i18n"

// The history grows once a day per train, so there's no point asking more often.
const STALE_MS = 6 * 60 * 60 * 1000

export function PunctualityNote({
  trainNumber,
  stationId,
  scheduledArrival,
}: {
  trainNumber: number
  stationId: string
  scheduledArrival: NaiveTime
}) {
  const t = useT()
  const { data } = useQuery({
    queryKey: ["punctuality", stationId, trainNumber],
    queryFn: () => getPunctuality({ data: { stationId, trainNumber } }),
    staleTime: STALE_MS,
    gcTime: STALE_MS,
    retry: 1,
  })

  const summary = summarizePunctuality(scheduledArrival, data?.train)
  if (!summary) return null

  return (
    <div className="flex items-start gap-3 rounded-xl bg-surface-2 p-3" data-testid={`punctuality-${trainNumber}`}>
      <History className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0 flex-1 leading-snug">
        <p className="text-[15px] font-bold">
          {summary.averageDelayMinutes === 0
            ? t("details.punctualityOnTime")
            : t("details.punctualityLate", { minutes: summary.averageDelayMinutes })}
        </p>
        <p className="text-[13.5px] text-muted">
          {t("details.punctualityCounts", { onTime: summary.onTimeCount, late: summary.delayedCount })}
        </p>
        <p className="text-[13.5px] text-muted">
          {t("details.punctualityEstimatedArrival", { time: formatClock(summary.estimatedArrival) })}
        </p>
      </div>
    </div>
  )
}
