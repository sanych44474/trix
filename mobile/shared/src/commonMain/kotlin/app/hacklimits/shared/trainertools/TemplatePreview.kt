package app.hacklimits.shared.trainertools

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.hacklimits.shared.data.ApiException
import app.hacklimits.shared.data.Plan
import app.hacklimits.shared.telemetry.Telemetry
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Feature events for the "template to assigned" funnel, the same names the Mini App sends. */
const val TEMPLATE_PREVIEW_OPEN = "app_template_preview_open"
const val TEMPLATE_ASSIGN_DONE = "app_template_assign_done"

data class TemplateTotals(val days: Int, val exercises: Int)

fun templateTotals(days: List<Plan.Day>): TemplateTotals = TemplateTotals(days.size, days.sumOf { it.exercises.size })

private val SETS_X = Regex("^(\\d+)\\s*[xх×*]\\s*", RegexOption.IGNORE_CASE)

/** "3x8-10" + "60 kg" -> "3×8-10 · 60 kg". A missing or "—" weight is left out. */
fun exerciseMeta(ex: Plan.Exercise): String {
    val sets = SETS_X.replace(ex.sets.trim()) { "${it.groupValues[1]}×" }
    val weight = ex.startWeight.trim()
    return if (weight.isNotEmpty() && weight != "—") "$sets · $weight" else sets
}

/** One template's content (GET /api/v2/trainer/templates/{id}), read before it is assigned. */
class TemplatePreviewViewModel(
    private val api: TrainerToolsApi,
    private val telemetry: Telemetry,
    private val templateId: Long,
) : ViewModel() {
    data class State(val preview: TemplatePreview? = null, val loading: Boolean = true, val error: String? = null)

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state

    init { load() }

    fun load() {
        viewModelScope.launch {
            _state.update { it.copy(loading = true, error = null) }
            try {
                val preview = api.template(templateId)
                _state.update { it.copy(loading = false, preview = preview) }
                telemetry.track(TEMPLATE_PREVIEW_OPEN)
            } catch (e: ApiException) {
                _state.update { it.copy(loading = false, error = e.code) }
            } catch (e: Exception) {
                _state.update { it.copy(loading = false, error = "network") }
            }
        }
    }
}
