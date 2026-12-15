package app.hacklimits.shared.workout.logic

import app.hacklimits.shared.data.WorkoutToday
import kotlin.math.roundToLong

// "Last: 60 kg × 8" under each set row of the logger: the same set of the previous session, shown
// without tapping "Repeat last". Reads `exercise.last` from /workout/today (what "Repeat last"
// copies in), never the prefill. Port of apps/mini-app/src/logic/lastSet.ts.

data class LastSetUnits(val kg: String, val sec: String, val m: String, val bw: String)

private fun num(n: Double): String {
    val rounded = (n * 100).roundToLong() / 100.0
    return if (rounded % 1.0 == 0.0) rounded.toLong().toString() else rounded.toString()
}

/** One past set as text, or null when the measured field was not logged. */
fun formatLastSet(set: WorkoutToday.PastSet, metric: String, units: LastSetUnits): String? {
    val load = if (set.w > 0) "${num(set.w)} ${units.kg}" else ""
    if (metric == "time" || metric == "distance") {
        val value = if (metric == "time") set.sec else set.m
        if (value <= 0) return null
        val main = "${num(value)} ${if (metric == "time") units.sec else units.m}"
        return if (load.isNotEmpty()) "$load · $main" else main
    }
    if (set.r <= 0) return null
    return "${load.ifEmpty { units.bw }} × ${num(set.r)}"
}

/** The hint for each of today's rows: the same set of the last session, null where there is none. */
fun lastSetHints(exercise: LoggerExercise, rows: Int, units: LastSetUnits): List<String?> {
    val last = exercise.last.orEmpty()
    return List(rows) { i -> last.getOrNull(i)?.let { formatLastSet(it, exercise.metric, units) } }
}
