/**
 * train-punctuality-note.tsx — under a train's arrival station: how late it usually gets there, how many
 * of its recent arrivals were on time or late, and the arrival time to expect from that history.
 *
 * The numbers are the server's record of past arrivals (`/punctuality`), not today's live delay. When the
 * request fails or there's too little history, the note isn't shown at all.
 */
import React from "react"
import { Image, View } from "react-native"
import { StyleSheet } from "react-native-unistyles"
import { useQuery } from "react-query"
import { Text } from "@/components"
import { translate } from "@/i18n"
import { punctualityApi } from "@/services/api"
import { formatTime } from "@/utils/helpers/date-helpers"
import { labelFontStyle } from "@/theme/theme-fonts"
import { summarizePunctuality } from "./train-punctuality"

const clockIcon = require("../../../../assets/clock.png")

// The history only grows once a day per train, so there's no point asking more often.
const PUNCTUALITY_STALE_TIME = 6 * 60 * 60 * 1000

type Props = {
  trainNumber: number
  /** The station the rider gets off at (3700-style id). */
  stationId: number
  /** Scheduled arrival there, epoch ms. */
  scheduledArrival: number
}

export const TrainPunctualityNote = ({ trainNumber, stationId, scheduledArrival }: Props) => {
  const { data } = useQuery(
    ["punctuality", stationId, trainNumber],
    () => punctualityApi.getTrainPunctuality(stationId, trainNumber),
    { staleTime: PUNCTUALITY_STALE_TIME, retry: 1 },
  )

  const summary = summarizePunctuality(scheduledArrival, data?.train, data?.onTimeMinutes ?? 5)
  if (!summary) return null

  const title =
    summary.averageDelayMinutes === 0
      ? translate("routeDetails.punctualityOnTime")
      : translate("routeDetails.punctualityLate", { minutes: summary.averageDelayMinutes })
  const counts = translate("routeDetails.punctualityCounts", { onTime: summary.onTimeCount, late: summary.delayedCount })
  const estimate = translate("routeDetails.punctualityEstimatedArrival", { time: formatTime(summary.estimatedArrival) })

  return (
    <View
      style={styles.wrapper}
      accessible
      accessibilityLabel={`${title}. ${counts}. ${estimate}`}
      testID={`train-punctuality-${trainNumber}`}
    >
      <Image style={styles.icon} source={clockIcon} />
      <View style={styles.details}>
        <Text style={styles.title} maxFontSizeMultiplier={1.2}>
          {title}
        </Text>
        <Text style={styles.text} maxFontSizeMultiplier={1.2}>
          {counts}
        </Text>
        <Text style={styles.text} maxFontSizeMultiplier={1.2}>
          {estimate}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create((theme) => ({
  wrapper: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: theme.spacing[3],
    paddingHorizontal: theme.spacing[5],
    backgroundColor: theme.colors.secondaryBackground,
  },
  icon: {
    width: 22,
    height: 22,
    marginEnd: theme.spacing[3],
    tintColor: theme.colors.label,
  },
  details: {
    flexShrink: 1,
  },
  title: {
    ...labelFontStyle(theme, 15, "bold"),
    textAlign: "left",
  },
  text: {
    ...labelFontStyle(theme, 14),
    color: theme.colors.label,
    textAlign: "left",
  },
}))
