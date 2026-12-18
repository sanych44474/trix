package app.hacklimits.shared.ui.chart

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.roundToInt

/**
 * Axis ticks for the small charts, the same rule as the Mini App's src/domain/chartScale.ts (ADR-0021):
 * round values (1, 2, 2.5 or 5 times a power of ten) that cover the data, at most [maxTicks] of them.
 * Presentation only, so it lives here rather than on the server.
 */
data class ChartScale(val min: Double, val max: Double, val ticks: List<Double>, val step: Double) {
    /** Where [v] sits on the scale, 0 at [min] and 1 at [max]. */
    fun fraction(v: Double): Double = if (max == min) 0.5 else (v - min) / (max - min)
}

private val NICE = listOf(1.0, 2.0, 2.5, 5.0, 10.0)

private fun niceStep(raw: Double): Double {
    val pow = 10.0.pow(floor(log10(raw)))
    val f = raw / pow
    return (NICE.firstOrNull { f <= it + 1e-9 } ?: 10.0) * pow
}

/** Round the float noise off a tick (0.30000000000000004 → 0.3). */
private fun clean(n: Double): Double {
    if (n == 0.0) return 0.0
    val digits = 11 - floor(log10(abs(n))).toInt()
    val f = 10.0.pow(digits.coerceIn(0, 15))
    return round(n * f) / f
}

fun chartScale(low: Double, high: Double, maxTicks: Int = 4): ChartScale {
    val count = maxOf(2, maxTicks)
    if (!low.isFinite() || !high.isFinite()) return ChartScale(0.0, 1.0, listOf(0.0, 1.0), 1.0)
    var lo = minOf(low, high)
    var hi = maxOf(low, high)
    if (lo == hi) {
        val pad = if (lo == 0.0) 1.0 else niceStep(abs(lo) / 10)
        lo -= pad
        hi += pad
    }
    var step = niceStep((hi - lo) / (count - 1))
    var min = floor(lo / step) * step
    var max = ceil(hi / step) * step
    while (((max - min) / step).roundToInt() + 1 > count) {
        step = niceStep(step * 1.01)
        min = floor(lo / step) * step
        max = ceil(hi / step) * step
    }
    val ticks = buildList {
        var v = min
        while (v <= max + step / 2) { add(clean(v)); v += step }
    }
    return ChartScale(clean(min), clean(max), ticks, clean(step))
}
