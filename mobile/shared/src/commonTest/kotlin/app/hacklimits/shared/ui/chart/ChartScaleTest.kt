package app.hacklimits.shared.ui.chart

import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// Same cases as test/chart-scale.test.ts, so both apps label an axis the same way.
class ChartScaleTest {
    @Test
    fun bodyWeightGetsRoundKilogramTicks() {
        assertEquals(listOf(80.0, 82.0, 84.0, 86.0), chartScale(81.3, 84.7).ticks)
    }

    @Test
    fun ticksAreEvenRoundAndCapped() {
        val cases = listOf(Triple(0.0, 17.5, 4), Triple(3.0, 7.0, 3), Triple(120.0, 162.5, 5), Triple(0.12, 0.47, 4), Triple(-3.0, 9.0, 4))
        for ((lo, hi, n) in cases) {
            val s = chartScale(lo, hi, n)
            assertTrue(s.ticks.size in 2..n, "$lo..$hi: ${s.ticks}")
            assertTrue(s.min <= lo && s.max >= hi, "$lo..$hi covered by ${s.min}..${s.max}")
            s.ticks.zipWithNext().forEach { (a, b) -> assertTrue(abs(b - a - s.step) < 1e-9, "$lo..$hi: ${s.ticks}") }
        }
    }

    @Test
    fun floatNoiseIsRoundedOff() {
        chartScale(0.1, 0.7, 4).ticks.forEach { assertTrue(it.toString().length <= 4, "tick $it") }
    }

    @Test
    fun flatSwappedAndJunkInputStillGiveAnAxis() {
        val flat = chartScale(80.0, 80.0)
        assertTrue(flat.min < 80.0 && flat.max > 80.0)
        assertEquals(chartScale(2.0, 10.0), chartScale(10.0, 2.0))
        assertEquals(ChartScale(0.0, 1.0, listOf(0.0, 1.0), 1.0), chartScale(Double.NaN, 5.0))
        val s = chartScale(0.0, 10.0, 3)
        assertEquals(0.0, s.fraction(s.min))
        assertEquals(1.0, s.fraction(s.max))
    }
}

class ShortDateTest {
    @Test
    fun isoDatesShortenToDayAndMonthOthersStay() {
        assertEquals("18.12", app.hacklimits.shared.progress.ui.shortDate("2026-12-18"))
        assertEquals("01.02", app.hacklimits.shared.progress.ui.shortDate("2026-02-01T10:00:00Z"))
        assertEquals("W12", app.hacklimits.shared.progress.ui.shortDate("W12"))
    }
}
