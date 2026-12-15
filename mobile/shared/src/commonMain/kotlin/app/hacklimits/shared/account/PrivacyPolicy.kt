package app.hacklimits.shared.account

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.hacklimits.shared.data.ApiClient
import app.hacklimits.shared.data.ApiException
import app.hacklimits.shared.data.DashboardApi
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/** The dashboard's `viewer.policy` (openapi `PolicyStatus`, ADR-0019): the current privacy-policy
 * version, the one this account accepted (null if never) and when, and the page to read. */
@Serializable
data class PolicyStatus(
    val version: String,
    val acceptedVersion: String? = null,
    val acceptedAt: String? = null,
    val url: String = "",
)

/** Ask while the accepted version is not the current one. No policy (an older server) never blocks. */
fun needsPolicyAcceptance(policy: PolicyStatus?): Boolean = policy != null && policy.acceptedVersion != policy.version

@Serializable
data class PolicyAccepted(val ok: Boolean = true, val policy: PolicyStatus)

class PolicyApi(private val api: ApiClient) {
    /** POST /api/v2/policy/accept with the version shown. 409 = the version changed meanwhile. */
    @OptIn(ExperimentalUuidApi::class)
    suspend fun accept(version: String): PolicyStatus =
        api.unwrap<PolicyAccepted>(api.http.post("api/v2/policy/accept") {
            api.authorize(this)
            header("Idempotency-Key", Uuid.random().toString())
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject { put("version", version) })
        }).policy
}

/** The policy to ask for: one that still needs accepting and that this session has not let through
 * after a failed accept ([deferred]). Null = ask nothing. */
fun pendingPolicy(policy: PolicyStatus?, deferred: String?): PolicyStatus? =
    policy?.takeIf { needsPolicyAcceptance(it) && it.version != deferred }

/** What a failed accept means: 409 = the version changed while the screen was open (reload to show
 * the new one); anything else (offline, server error) lets the person in for this session. */
fun acceptFailure(e: Throwable): AcceptFailure = if (e is ApiException && e.status == 409) AcceptFailure.Reload else AcceptFailure.Defer

enum class AcceptFailure { Reload, Defer }

/** Holds the policy to accept, or null when nothing has to be asked. It reads the policy from the
 * dashboard loads the app already makes (DashboardApi.policy), so a cached or offline start never
 * shows it and never locks anyone out. */
class PolicyViewModel(private val dashboard: DashboardApi, private val api: PolicyApi) : ViewModel() {
    private val deferred = MutableStateFlow<String?>(null)
    val pending: StateFlow<PolicyStatus?> = combine(dashboard.policy, deferred) { policy, version -> pendingPolicy(policy, version) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)
    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    fun accept() {
        val policy = pending.value ?: return
        _busy.value = true
        viewModelScope.launch {
            runCatching { api.accept(policy.version) }
                .onSuccess { dashboard.policyChanged(it) }
                .onFailure { e ->
                    when (acceptFailure(e)) {
                        AcceptFailure.Reload -> runCatching { dashboard.load() }.onFailure { deferred.value = policy.version }
                        AcceptFailure.Defer -> deferred.value = policy.version
                    }
                }
            _busy.value = false
        }
    }
}
