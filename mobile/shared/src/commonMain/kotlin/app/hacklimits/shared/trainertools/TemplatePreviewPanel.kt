package app.hacklimits.shared.trainertools

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.hacklimits.shared.plan.weekdayLabel
import app.hacklimits.shared.resources.*
import app.hacklimits.shared.ui.errorText
import org.jetbrains.compose.resources.stringResource
import org.koin.compose.viewmodel.koinViewModel
import org.koin.core.parameter.parametersOf

/**
 * Read-only preview of one saved template: what the client will get, before the trainer assigns it.
 * Days start collapsed; a tap opens one to its exercises with sets×reps and the start weight.
 * Not scrollable itself: it sits inside the caller's scrolling column.
 */
@Composable
fun TemplatePreviewPanel(templateId: Long) {
    val vm: TemplatePreviewViewModel = koinViewModel(key = "template-preview:$templateId", parameters = { parametersOf(templateId) })
    val s by vm.state.collectAsStateWithLifecycle()
    var openDay by rememberSaveable(templateId) { mutableStateOf<Int?>(null) }
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer), modifier = Modifier.fillMaxWidth()) {
        Column(
            Modifier.padding(14.dp).semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(stringResource(Res.string.tpl_preview_title), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val preview = s.preview
            when {
                s.loading && preview == null -> CircularProgressIndicator()
                s.error != null -> {
                    Text(stringResource(Res.string.tpl_preview_error), color = MaterialTheme.colorScheme.error)
                    Text(stringResource(errorText(s.error!!)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    OutlinedButton(onClick = { vm.load() }) { Text(stringResource(Res.string.tpl_preview_retry), maxLines = 1) }
                }
                preview != null -> {
                    Text(preview.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    val totals = templateTotals(preview.days)
                    if (totals.days == 0) {
                        Text(stringResource(Res.string.tpl_preview_empty))
                    } else {
                        Text(
                            stringResource(Res.string.tpl_preview_totals, totals.days, totals.exercises),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        preview.days.sortedBy { it.weekday }.forEach { day ->
                            val open = openDay == day.weekday
                            Column {
                                Row(
                                    Modifier.fillMaxWidth()
                                        .clickable(role = Role.Button) { openDay = if (open) null else day.weekday }
                                        .padding(vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        stringResource(weekdayLabel(day.weekday)),
                                        color = MaterialTheme.colorScheme.primary,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.weight(0.25f),
                                    )
                                    Column(Modifier.weight(1f)) {
                                        Text(day.muscleGroup.ifBlank { day.name }, fontWeight = FontWeight.SemiBold)
                                        Text(
                                            stringResource(Res.string.tpl_preview_day_meta, day.exercises.size),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    Text(if (open) "⌃" else "⌄", style = MaterialTheme.typography.titleMedium)
                                }
                                if (open) {
                                    Column(Modifier.padding(start = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        day.exercises.forEach { ex ->
                                            Column {
                                                Text(ex.name, fontWeight = FontWeight.SemiBold)
                                                Text(exerciseMeta(ex), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                                ex.note?.takeIf { it.isNotBlank() }?.let {
                                                    Text("💬 $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    preview.methodology?.takeIf { it.isNotBlank() }?.let {
                        Text(stringResource(Res.string.tpl_preview_notes) + ": " + it, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}
