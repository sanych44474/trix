package app.hacklimits.shared.workout

import app.hacklimits.shared.data.ApiClient
import app.hacklimits.shared.data.InMemoryKeyValueStore
import app.hacklimits.shared.data.InMemoryOfflineStore
import app.hacklimits.shared.data.InMemorySessionStore
import app.hacklimits.shared.data.NoOfflineSyncScheduler
import app.hacklimits.shared.data.NutritionApi
import app.hacklimits.shared.data.ProgressApi
import app.hacklimits.shared.data.SaveWorkoutRequest
import app.hacklimits.shared.data.WorkoutApi
import app.hacklimits.shared.workout.logic.SyncOutcome
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** The offline queue reports what happened to each row, so save failure rates can be counted. */
class SaveOutcomeTest {
    private val json = headersOf(HttpHeaders.ContentType, "application/json")
    private fun failure(retryable: Boolean) = """{"error":{"code":"x","message":"m","retryable":$retryable}}"""

    @Test
    fun sentAndParkedRowsAreReportedAndStillQueuedOnesAreNot() = runTest {
        val engine = MockEngine { request ->
            when (request.headers["Idempotency-Key"]) {
                "key-refused-1234" -> respond(failure(retryable = false), HttpStatusCode.BadRequest, json)
                "key-later-123456" -> respond(failure(retryable = true), HttpStatusCode.ServiceUnavailable, json)
                else -> respond("""{"data":{"ok":true,"prExercises":[],"newBadges":[],"level":1,"leveledUp":false,"totalWorkouts":1}}""", HttpStatusCode.OK, json)
            }
        }
        val sessions = InMemorySessionStore("t".repeat(64), 1L)
        val client = ApiClient("https://api.example.test", sessions, HttpClient(engine))
        val outcomes = mutableListOf<String>()
        val queue = PendingSaves(
            InMemoryKeyValueStore(), InMemoryOfflineStore(), WorkoutApi(client), NutritionApi(client), ProgressApi(client), sessions, NoOfflineSyncScheduler,
        ) { operation, outcome -> outcomes += "${operation.id}:$outcome" }
        val request = SaveWorkoutRequest(entries = listOf(SaveWorkoutRequest.Entry("Squat", listOf(SaveWorkoutRequest.SetDone(5.0, 80.0)))))
        queue.add(PendingSaves.Pending("key-sent-1234567", request))
        queue.add(PendingSaves.Pending("key-refused-1234", request))
        queue.add(PendingSaves.Pending("key-later-123456", request))

        queue.syncPending()

        assertEquals(listOf("key-sent-1234567:${SyncOutcome.SENT}", "key-refused-1234:${SyncOutcome.PARKED}"), outcomes)
    }
}
