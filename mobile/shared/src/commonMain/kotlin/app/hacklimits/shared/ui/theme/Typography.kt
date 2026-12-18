package app.hacklimits.shared.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.hacklimits.shared.resources.Res
import app.hacklimits.shared.resources.inter_bold
import app.hacklimits.shared.resources.inter_regular
import app.hacklimits.shared.resources.inter_semibold
import org.jetbrains.compose.resources.Font

// Inter, the Mini App's typeface (SIL Open Font License, mobile/third_party/inter/OFL.txt), on the shared
// type scale (FontTokens): one family across both apps instead of Roboto here and Inter there.

@Composable
private fun inter(): FontFamily = FontFamily(
    Font(Res.font.inter_regular, FontWeight.Normal),
    Font(Res.font.inter_semibold, FontWeight.SemiBold),
    Font(Res.font.inter_bold, FontWeight.Bold),
)

/** Material's roles mapped to the shared scale: headings tight, body at 15. */
@Composable
internal fun appTypography(): Typography {
    val f = inter()
    fun style(size: Int, weight: FontWeight, line: Int, tracking: Double = 0.0) =
        TextStyle(fontFamily = f, fontSize = size.sp, fontWeight = weight, lineHeight = line.sp, letterSpacing = tracking.em)
    return Typography(
        displaySmall = style(FontTokens.XXL + 4, FontWeight.Bold, 38, -0.03),
        headlineLarge = style(FontTokens.XXL + 2, FontWeight.Bold, 36, -0.03),
        headlineMedium = style(FontTokens.XXL, FontWeight.Bold, 34, -0.03),
        headlineSmall = style(FontTokens.XL + 2, FontWeight.Bold, 30, -0.02),
        titleLarge = style(FontTokens.XL, FontWeight.Bold, 28, -0.02),
        titleMedium = style(FontTokens.LG, FontWeight.SemiBold, 24, -0.01),
        titleSmall = style(FontTokens.MD, FontWeight.SemiBold, 22),
        bodyLarge = style(FontTokens.MD + 1, FontWeight.Normal, 24),
        bodyMedium = style(FontTokens.MD - 1, FontWeight.Normal, 21),
        bodySmall = style(FontTokens.SM, FontWeight.Normal, 18),
        labelLarge = style(FontTokens.MD - 1, FontWeight.SemiBold, 20),
        labelMedium = style(FontTokens.SM - 1, FontWeight.SemiBold, 16, 0.01),
        labelSmall = style(FontTokens.XS, FontWeight.SemiBold, 16, 0.02),
    )
}

internal val AppShapes = Shapes(
    extraSmall = RoundedCornerShape((RadiusTokens.SM / 2).dp),
    small = RoundedCornerShape(RadiusTokens.SM.dp),
    medium = RoundedCornerShape(RadiusTokens.MD.dp),
    large = RoundedCornerShape(RadiusTokens.LG.dp),
    extraLarge = RoundedCornerShape((RadiusTokens.LG + 8).dp),
)
