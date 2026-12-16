package app.hacklimits.shared.workout

import app.hacklimits.shared.data.WorkoutToday
import app.hacklimits.shared.workout.logic.LastSetUnits
import app.hacklimits.shared.workout.logic.LoggerExercise
import app.hacklimits.shared.workout.logic.formatLastSet
import app.hacklimits.shared.workout.logic.lastSetHints
import app.hacklimits.shared.workout.logic.prefillFromLast
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// Mirrors test/mini-app-last-set.test.ts.
class LastSetTest {
    private val units = LastSetUnits(kg = "kg", sec = "s", m = "m", bw = "BW")
    private fun set(w: Double, r: Double, sec: Double = 0.0, m: Double = 0.0) = WorkoutToday.PastSet(w, r, sec, m)
    private fun ex(metric: String = "reps", last: List<WorkoutToday.PastSet>? = null) = LoggerExercise(index = 0, name = "Bench press", metric = metric, sets = 3, last = last)

    @Test
    fun weightTimesRepsAndBodyweight() {
        assertEquals("60 kg × 8", formatLastSet(set(60.0, 8.0), "reps", units))
        assertEquals("62.5 kg × 6", formatLastSet(set(62.5, 6.0), "reps", units))
        assertEquals("BW × 12", formatLastSet(set(0.0, 12.0), "reps", units))
    }

    @Test
    fun timedAndDistanceSetsShowSecondsAndMeters() {
        assertEquals("45 s", formatLastSet(set(0.0, 0.0, sec = 45.0), "time", units))
        assertEquals("10 kg · 60 s", formatLastSet(set(10.0, 0.0, sec = 60.0), "time", units))
        assertEquals("400 m", formatLastSet(set(0.0, 0.0, m = 400.0), "distance", units))
    }

    @Test
    fun nothingLoggedInTheMeasuredFieldGivesNoHint() {
        assertNull(formatLastSet(set(60.0, 0.0), "reps", units))
        assertNull(formatLastSet(set(0.0, 10.0), "time", units))
        assertNull(formatLastSet(set(0.0, 0.0), "distance", units))
    }

    @Test
    fun hintsShowFromThePayloadWithoutTappingRepeatLast() {
        val exercise = ex(last = listOf(set(60.0, 8.0), set(60.0, 7.0), set(57.5, 8.0)))
        assertNull(exercise.prefill)
        assertEquals(listOf("60 kg × 8", "60 kg × 7", "57.5 kg × 8"), lastSetHints(exercise, 3, units))
    }

    @Test
    fun repeatLastDoesNotChangeTheHints() {
        val exercise = ex(last = listOf(set(60.0, 8.0), set(60.0, 7.0)))
        assertEquals(lastSetHints(exercise, 2, units), lastSetHints(prefillFromLast(exercise), 2, units))
    }

    @Test
    fun noHistoryGivesNoHints() {
        assertEquals(listOf<String?>(null, null, null), lastSetHints(ex(), 3, units))
        assertEquals(listOf<String?>(null, null), lastSetHints(ex(last = emptyList()), 2, units))
    }

    @Test
    fun differentSetCounts() {
        assertEquals(listOf("60 kg × 8", null, null), lastSetHints(ex(last = listOf(set(60.0, 8.0))), 3, units))
        val four = listOf(set(60.0, 8.0), set(60.0, 8.0), set(60.0, 6.0), set(60.0, 5.0))
        assertEquals(listOf("60 kg × 8", "60 kg × 8"), lastSetHints(ex(last = four), 2, units))
    }

    @Test
    fun timedExercise() {
        assertEquals(listOf("45 s", "40 s"), lastSetHints(ex(metric = "time", last = listOf(set(0.0, 0.0, sec = 45.0), set(0.0, 0.0, sec = 40.0))), 2, units))
    }
}
