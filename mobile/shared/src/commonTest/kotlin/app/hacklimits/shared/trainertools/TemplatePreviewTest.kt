package app.hacklimits.shared.trainertools

import app.hacklimits.shared.data.ApiClient
import app.hacklimits.shared.data.InMemorySessionStore
import app.hacklimits.shared.data.Plan
import app.hacklimits.shared.telemetry.Telemetry
import app.hacklimits.shared.trainer.clients.TrainerClientsApi
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.MockRequestHandler
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The trainer's template preview: the pure helpers, and the funnel events the view models send. */
@OptIn(ExperimentalCoroutinesApi::class)
class TemplatePreviewTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")

    private fun ex(sets: String, weight: String) = Plan.Exercise(index = 0, name = "X", sets = sets, startWeight = weight)

    @Test
    fun totalsCountTrainingDaysAndExercises() {
        val days = listOf(
            Plan.Day(weekday = 1, exercises = listOf(ex("3x8", ""), ex("3x8", ""))),
            Plan.Day(weekday = 4, exercises = listOf(ex("4x6", ""))),
        )
        assertEquals(TemplateTotals(days = 2, exercises = 3), templateTotals(days))
        assertEquals(TemplateTotals(days = 0, exercises = 0), templateTotals(emptyList()))
    }

    @Test
    fun anExerciseLineShowsSetsTimesRepsAndTheWeightOnlyWhenThereIsOne() {
        assertEquals("3×8-10 · 60 kg", exerciseMeta(ex("3x8-10", "60 kg")))
        assertEquals("3×8", exerciseMeta(ex("3x8", "—")))
        assertEquals("4×6", exerciseMeta(ex("4x6", "")))
        assertEquals("AMRAP 10 min", exerciseMeta(ex("AMRAP 10 min", "")))
    }

    @Test
    fun theFunnelEventsPassTheServerAllowlist() {
        assertTrue(Telemetry.isValidEvent(TEMPLATE_PREVIEW_OPEN))
        assertTrue(Telemetry.isValidEvent(TEMPLATE_ASSIGN_DONE))
    }

    @Test
    fun openingAPreviewLoadsTheTemplateAndTracksIt() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val event = CompletableDeferred<String>()
            val client = client(event) { path ->
                if (path == "/api/v2/trainer/templates/7") {
                    """{"data":{"id":7,"name":"PPL","days":[{"weekday":1,"muscleGroup":"Push","exercises":[{"index":0,"name":"Bench","sets":"3x8"}]}]},"meta":{"version":2}}"""
                } else "{}"
            }
            val telemetry = Telemetry(client, CoroutineScope(StandardTestDispatcher(testScheduler)))
            val vm = TemplatePreviewViewModel(TrainerToolsApi(client), telemetry, templateId = 7)
            awaitEvent(event)

            assertEquals("PPL", vm.state.value.preview?.name)
            assertNull(vm.state.value.error)
            assertEquals("""{"events":["app_template_preview_open"]}""", event.getCompleted())
        } finally {
            Dispatchers.resetMain()
        }
    }

    @Test
    fun aSuccessfulAssignTracksTheFunnelEnd() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        try {
            val event = CompletableDeferred<String>()
            val client = client(event) { path ->
                when (path) {
                    "/api/v2/trainer/templates" -> """{"data":{"templates":[{"id":7,"name":"PPL"}]},"meta":{"version":2}}"""
                    "/api/v2/dashboard" -> """{"data":{"trainer":{"clients":[{"id":20,"name":"Ann"}]}},"meta":{"version":2}}"""
                    "/api/v2/trainer/share/assign" -> """{"data":{"ok":true,"assigned":1,"total":1},"meta":{"version":2}}"""
                    else -> "{}"
                }
            }
            val telemetry = Telemetry(client, CoroutineScope(StandardTestDispatcher(testScheduler)))
            val vm = ProgramSharingViewModel(TrainerToolsApi(client), TrainerClientsApi(client), telemetry)
            pump { vm.state.value.templates != null }
            vm.pickTemplate(7)
            vm.toggleClient(20)
            vm.assign()
            awaitEvent(event)

            assertEquals(ProgramSharingViewModel.Done.Assigned(1, 1), vm.state.value.done)
            assertEquals("""{"events":["app_template_assign_done"]}""", event.getCompleted())
        } finally {
            Dispatchers.resetMain()
        }
    }

    private fun client(event: CompletableDeferred<String>, routes: (String) -> String): ApiClient {
        val handler: MockRequestHandler = { request ->
            if (request.url.encodedPath == "/api/v2/event") {
                event.complete((request.body as TextContent).text)
                respond("""{"data":{"ok":true,"counted":1},"meta":{"version":2}}""", HttpStatusCode.OK, json)
            } else {
                respond(routes(request.url.encodedPath), HttpStatusCode.OK, json)
            }
        }
        return ApiClient("https://api.example.test", InMemorySessionStore("t".repeat(64)), HttpClient(MockEngine(handler)))
    }

    /** MockEngine answers on its own thread, outside the test scheduler (mobile/CLAUDE.md): advance
     * the scheduler between short real-time waits until [done], bounded. */
    private suspend fun TestScope.pump(done: () -> Boolean) {
        repeat(400) {
            if (done()) return
            advanceUntilIdle()
            withContext(Dispatchers.Default) { delay(25) }
        }
    }

    private suspend fun TestScope.awaitEvent(event: CompletableDeferred<String>) {
        pump { event.isCompleted }
        assertTrue(event.isCompleted, "no event was posted")
    }
}
