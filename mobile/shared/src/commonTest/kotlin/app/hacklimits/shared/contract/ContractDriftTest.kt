package app.hacklimits.shared.contract

import app.hacklimits.shared.data.AppJson
import app.hacklimits.shared.data.Dashboard
import app.hacklimits.shared.data.NutritionDay
import app.hacklimits.shared.data.Plan
import app.hacklimits.shared.data.WorkoutToday
import app.hacklimits.shared.settings.ProfileResponse
import app.hacklimits.shared.trainer.business.TemplatesResult
import app.hacklimits.shared.trainertools.TemplatePreview
import kotlinx.serialization.KSerializer
import kotlinx.serialization.serializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.fail

/**
 * The DTOs the app decodes must read responses shaped like packages/contracts/openapi.yaml (ADR-0005).
 * The fixtures are generated from the spec (scripts/gen-contract-fixtures.mjs): "minimal" has only the
 * required fields, which is all the server is obliged to send; "full" has every documented field.
 * A failure here means the spec and a Kotlin DTO disagree: fix the DTO (a field the spec allows to be
 * absent needs a default) or the spec, not the fixture.
 */
class ContractDriftTest {
    private val decoders: Map<String, KSerializer<*>> = mapOf(
        "dashboard" to serializer<Dashboard>(),
        "workoutToday" to serializer<WorkoutToday>(),
        "plan" to serializer<Plan>(),
        "nutrition" to serializer<NutritionDay>(),
        "trainerTemplates" to serializer<TemplatesResult>(),
        "trainerTemplatePreview" to serializer<TemplatePreview>(),
        "profile" to serializer<ProfileResponse>(),
    )

    @Test
    fun everyGeneratedFixtureHasADecoderAndTheOtherWayRound() {
        assertEquals(decoders.keys, CONTRACT_FIXTURES.map { it.name }.toSet())
    }

    @Test
    fun minimalSpecResponsesDecode() = decodeAll("minimal") { it.minimal }

    @Test
    fun fullSpecResponsesDecode() = decodeAll("full") { it.full }

    private fun decodeAll(kind: String, pick: (ContractFixture) -> String) {
        val failures = CONTRACT_FIXTURES.mapNotNull { fixture ->
            val serializer = decoders.getValue(fixture.name)
            runCatching { AppJson.decodeFromString(serializer, pick(fixture)) }
                .exceptionOrNull()?.let { "${fixture.name} (${fixture.path}, $kind): ${it.message?.lineSequence()?.firstOrNull()}" }
        }
        if (failures.isNotEmpty()) fail("Kotlin DTOs cannot decode spec-shaped responses:\n" + failures.joinToString("\n"))
    }
}
