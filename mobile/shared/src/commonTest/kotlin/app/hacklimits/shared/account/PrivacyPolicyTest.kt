package app.hacklimits.shared.account

import app.hacklimits.shared.data.ApiClient
import app.hacklimits.shared.data.ApiException
import app.hacklimits.shared.data.DashboardApi
import app.hacklimits.shared.data.InMemorySessionStore
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The privacy-policy gate (ADR-0019): when to ask, the dashboard field, and the accept route. */
class PrivacyPolicyTest {
    private val current = PolicyStatus("2026-12-15", null, null, "https://api.example.test/privacy.html")

    @Test
    fun asksUntilTheCurrentVersionIsAccepted() {
        assertTrue(needsPolicyAcceptance(current))
        assertTrue(needsPolicyAcceptance(current.copy(acceptedVersion = "2026-10-20")))
        assertFalse(needsPolicyAcceptance(current.copy(acceptedVersion = "2026-12-15")))
        assertFalse(needsPolicyAcceptance(null), "an older server sends no policy: never block")
    }

    @Test
    fun dashboardViewerCarriesThePolicyAndToleratesItsAbsence() = runTest {
        val with = dashboardFrom(
            """{"data":{"viewer":{"id":1,"role":"solo","onboarded":true,"policy":""" +
                """{"version":"2026-12-15","acceptedVersion":null,"acceptedAt":null,"url":"https://api.example.test/privacy.html"}},""" +
                """"today":"2026-12-15"},"meta":{"version":2}}""",
        )
        assertEquals(current, with.viewer.policy)
        val without = dashboardFrom("""{"data":{"viewer":{"id":1,"role":"solo","onboarded":true},"today":"2026-12-15"},"meta":{"version":2}}""")
        assertNull(without.viewer.policy)
    }

    @Test
    fun pendingSkipsAVersionThisSessionDeferred() {
        assertEquals(current, pendingPolicy(current, null))
        assertNull(pendingPolicy(current, "2026-12-15"), "deferred after a failed accept: let the person in")
        assertEquals(current, pendingPolicy(current, "2026-10-20"), "a newer version asks again")
        assertNull(pendingPolicy(current.copy(acceptedVersion = "2026-12-15"), null))
        assertNull(pendingPolicy(null, null), "no fresh dashboard yet (offline start): never block")
    }

    @Test
    fun aConflictReloadsAndEverythingElseLetsThePersonIn() {
        assertEquals(AcceptFailure.Reload, acceptFailure(ApiException(409, "conflict", "policy_version_changed")))
        assertEquals(AcceptFailure.Defer, acceptFailure(ApiException(503, "dependency_unavailable", null)))
        assertEquals(AcceptFailure.Defer, acceptFailure(IllegalStateException("offline")))
    }

    @Test
    fun theGateReadsThePolicyFromTheDashboardLoadTheAppAlreadyMakes() = runTest {
        var requests = 0
        val dashboard = DashboardApi(client {
            requests++
            HttpStatusCode.OK to """{"data":{"viewer":{"id":1,"role":"solo","onboarded":true,"policy":""" +
                """{"version":"2026-12-15","acceptedVersion":null,"acceptedAt":null,"url":"https://api.example.test/privacy.html"}},""" +
                """"today":"2026-12-15"},"meta":{"version":2}}"""
        })
        assertNull(dashboard.policy.value, "nothing until the server answered")
        dashboard.load()
        assertEquals(current, dashboard.policy.value)
        assertEquals(1, requests, "one dashboard request, no second one for the gate")
        dashboard.policyChanged(current.copy(acceptedVersion = "2026-12-15"))
        assertFalse(needsPolicyAcceptance(dashboard.policy.value))
    }

    @Test
    fun acceptPostsTheShownVersionWithAnIdempotencyKey() = runTest {
        val api = policyApi { request ->
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("/api/v2/policy/accept", request.url.encodedPath)
            assertNotNull(request.headers["Idempotency-Key"])
            assertContains(body(request), "\"version\":\"2026-12-15\"")
            HttpStatusCode.OK to """{"data":{"ok":true,"policy":{"version":"2026-12-15","acceptedVersion":"2026-12-15",""" +
                """"acceptedAt":"2026-12-15T10:00:00.000Z","url":"https://api.example.test/privacy.html"}},"meta":{"version":2}}"""
        }
        val accepted = api.accept("2026-12-15")
        assertEquals("2026-12-15", accepted.acceptedVersion)
        assertFalse(needsPolicyAcceptance(accepted))
    }

    @Test
    fun aChangedVersionIsAConflict() = runTest {
        val api = policyApi {
            HttpStatusCode.Conflict to """{"error":{"code":"conflict","message":"policy_version_changed","retryable":false}}"""
        }
        val e = assertFailsWith<ApiException> { api.accept("2026-10-20") }
        assertEquals(409, e.status)
    }

    private fun client(handler: (HttpRequestData) -> Pair<HttpStatusCode, String>) = ApiClient(
        "https://api.example.test",
        InMemorySessionStore("t".repeat(64)),
        HttpClient(MockEngine { request ->
            val (status, json) = handler(request)
            respond(json, status, headersOf(HttpHeaders.ContentType, "application/json"))
        }),
    )

    private fun policyApi(handler: (HttpRequestData) -> Pair<HttpStatusCode, String>) = PolicyApi(client(handler))

    private suspend fun dashboardFrom(json: String) = DashboardApi(client { HttpStatusCode.OK to json }).load()

    private suspend fun body(request: HttpRequestData): String =
        (request.body as OutgoingContent.ByteArrayContent).bytes().decodeToString()
}
