package app.hacklimits.shared.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import app.hacklimits.shared.settings.Accent
import app.hacklimits.shared.settings.DisplayPrefs
import app.hacklimits.shared.settings.ResolvedTheme

/** App-level accessibility preference consumed by animated screens and effects. */
internal val LocalReducedMotion = compositionLocalOf { false }

// Colours come from the shared design tokens (src/domain/designTokens.ts → TokensGenerated.kt), the same
// values the Mini App's tokens.css carries: near-black ground, electric-lime accent (ADR-0021).

private val Dark = with(DarkTokens) {
    darkColorScheme(
        primary = accent, onPrimary = onAccent, primaryContainer = accentContainer, onPrimaryContainer = onAccentContainer,
        // Without these, selected chips and tonal buttons fall back to Material's default lavender.
        secondary = accent, onSecondary = onAccent, secondaryContainer = accentContainer, onSecondaryContainer = onAccentContainer,
        tertiary = accent, onTertiary = onAccent, tertiaryContainer = accentContainer, onTertiaryContainer = onAccentContainer,
        background = bg, onBackground = text, surface = bg, onSurface = text,
        surfaceContainer = surface, surfaceContainerHigh = surface2, surfaceVariant = surface2,
        onSurfaceVariant = muted, outline = iconMuted, outlineVariant = line, error = bad, onError = onAccent,
    )
}

private val Light = with(LightTokens) {
    lightColorScheme(
        primary = accent, onPrimary = onAccent, primaryContainer = accentContainer, onPrimaryContainer = onAccentContainer,
        secondary = accent, onSecondary = onAccent, secondaryContainer = accentContainer, onSecondaryContainer = onAccentContainer,
        tertiary = accent, onTertiary = onAccent, tertiaryContainer = accentContainer, onTertiaryContainer = onAccentContainer,
        background = bg, onBackground = text, surface = bg, onSurface = text,
        surfaceContainer = surface, surfaceContainerHigh = surface2, surfaceVariant = surface2,
        onSurfaceVariant = muted, outline = iconMuted, outlineVariant = line, error = bad,
    )
}

private fun ColorScheme.withAccent(t: AccentTokens) = copy(
    primary = t.accent, onPrimary = t.onAccent, primaryContainer = t.accentContainer, onPrimaryContainer = t.onAccentContainer,
    secondary = t.accent, onSecondary = t.onAccent, secondaryContainer = t.accentContainer, onSecondaryContainer = t.onAccentContainer,
    tertiary = t.accent, onTertiary = t.onAccent, tertiaryContainer = t.accentContainer, onTertiaryContainer = t.onAccentContainer,
)

private fun accentScheme(base: ColorScheme, accent: Accent, dark: Boolean): ColorScheme {
    val set = AccentTokenSets[accent.name] ?: return base // GREEN (lime) is the base palette itself
    return base.withAccent(if (dark) set.first else set.second)
}

private val Contrast = with(ContrastTokens) {
    lightColorScheme(
        primary = accent, onPrimary = onAccent, primaryContainer = accentContainer, onPrimaryContainer = onAccentContainer,
        secondary = accent, onSecondary = onAccent, secondaryContainer = accentContainer, onSecondaryContainer = onAccentContainer,
        tertiary = accent, onTertiary = onAccent, tertiaryContainer = accentContainer, onTertiaryContainer = onAccentContainer,
        background = bg, onBackground = text, surface = bg, onSurface = text,
        surfaceContainer = surface, surfaceContainerHigh = surface2, onSurfaceVariant = muted,
        outline = line, error = bad,
    )
}

/** Chart series and status colours that Material's colour scheme has no role for. */
internal data class BrandColors(val chart: List<Color>, val good: Color, val warn: Color, val bad: Color, val track: Color, val line: Color)

internal val LocalBrandColors = compositionLocalOf {
    BrandColors(DarkTokens.chart, DarkTokens.good, DarkTokens.warn, DarkTokens.bad, DarkTokens.track, DarkTokens.line)
}

/** The user's display choice (More -> Display) applied over the device's dark/light setting. */
@Composable
fun HackLimitsTheme(prefs: DisplayPrefs = DisplayPrefs(), content: @Composable () -> Unit) {
    val accent = prefs.effectiveAccent() ?: Accent.GREEN
    val resolved = prefs.resolvedTheme(isSystemInDarkTheme())
    val scheme = when (resolved) {
        ResolvedTheme.CONTRAST -> Contrast
        ResolvedTheme.DARK -> accentScheme(Dark, accent, dark = true)
        ResolvedTheme.LIGHT -> accentScheme(Light, accent, dark = false)
    }
    val brand = when (resolved) {
        ResolvedTheme.CONTRAST -> with(ContrastTokens) { BrandColors(chart, good, warn, bad, track, line) }
        ResolvedTheme.DARK -> with(DarkTokens) { BrandColors(chart, good, warn, bad, track, line) }
        ResolvedTheme.LIGHT -> with(LightTokens) { BrandColors(chart, good, warn, bad, track, line) }
    }
    MaterialTheme(colorScheme = scheme, typography = appTypography(), shapes = AppShapes) {
        CompositionLocalProvider(LocalReducedMotion provides prefs.reducedMotion, LocalBrandColors provides brand, content = content)
    }
}
