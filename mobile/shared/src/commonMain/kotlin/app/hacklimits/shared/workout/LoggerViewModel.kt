package app.hacklimits.shared.workout

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.hacklimits.shared.data.ApiException
import app.hacklimits.shared.data.canFallbackToCache
import app.hacklimits.shared.data.AppJson
import app.hacklimits.shared.data.ExerciseInfo
import app.hacklimits.shared.data.AccountCache
import app.hacklimits.shared.data.SaveWorkoutRequest
import app.hacklimits.shared.data.SaveWorkoutResult
import app.hacklimits.shared.data.SwapChoice
import app.hacklimits.shared.data.WorkoutApi
import app.hacklimits.shared.data.WorkoutToday
import app.hacklimits.shared.data.WorkoutCopyExercise
import app.hacklimits.shared.data.WorkoutHistoryItem
import app.hacklimits.shared.platform.RestAlarm
import app.hacklimits.shared.workout.logic.DEFAULT_REST_SEC
import app.hacklimits.shared.workout.logic.settled
import app.hacklimits.shared.workout.logic.DENSITY_MIN_SESSION_SEC
import app.hacklimits.shared.workout.logic.DRAFT_KEY
import app.hacklimits.shared.muscles.MuscleLearning
import app.hacklimits.shared.workout.logic.LoggerDraft
import app.hacklimits.shared.workout.logic.LoggerExercise
import app.hacklimits.shared.workout.logic.LoggerSet
import app.hacklimits.shared.workout.logic.REST_OVERRUN_CAP_SEC
import app.hacklimits.shared.workout.logic.RestPrefs
import app.hacklimits.shared.workout.logic.Reordered
import app.hacklimits.shared.workout.logic.RunningRest
import app.hacklimits.shared.workout.logic.moveInList
import app.hacklimits.shared.workout.logic.removeFromList
import app.hacklimits.shared.workout.logic.resumableRest
import app.hacklimits.shared.workout.logic.SessionClock
import app.hacklimits.shared.workout.logic.SessionQuality
import app.hacklimits.shared.workout.logic.buildSaveEntries
import app.hacklimits.shared.telemetry.Telemetry
import app.hacklimits.shared.workout.logic.SaveEvents
import app.hacklimits.shared.workout.logic.chooseStart
import app.hacklimits.shared.workout.logic.clampRest
import app.hacklimits.shared.workout.logic.copyToLoggerExercises
import app.hacklimits.shared.workout.logic.repeatAsSuggestions
import app.hacklimits.shared.workout.logic.withTypedWeight
import app.hacklimits.shared.workout.logic.savedSets
import app.hacklimits.shared.workout.logic.summaryVolumeKg
import app.hacklimits.shared.workout.logic.countFilledSets
import app.hacklimits.shared.workout.logic.density
import app.hacklimits.shared.workout.logic.emptyLoggerSet
import app.hacklimits.shared.workout.logic.hydrateSaved
import app.hacklimits.shared.workout.logic.isExerciseFilled
import app.hacklimits.shared.workout.logic.isoWeekday
import app.hacklimits.shared.workout.logic.localDateOf
import app.hacklimits.shared.workout.logic.parseDraft
import app.hacklimits.shared.workout.logic.parseRestPrefs
import app.hacklimits.shared.workout.logic.plannedSetsFor
import app.hacklimits.shared.workout.logic.prefillFromLast
import app.hacklimits.shared.workout.logic.removeLoggerSet
import app.hacklimits.shared.workout.logic.restMetricKey
import app.hacklimits.shared.workout.logic.restProgress
import app.hacklimits.shared.workout.logic.scoreRest
import app.hacklimits.shared.workout.logic.sessionElapsedSec
import app.hacklimits.shared.workout.logic.swapExercise
import app.hacklimits.shared.workout.logic.StartSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

private const val TODAY_CACHE_KEY = "workout_today_cache"
private const val HISTORY_CACHE_KEY = "workout.history.v1"
private const val REST_PREFS_KEY = "workout_rest_prefs"
private const val REST_BY_EXERCISE_KEY = "workout_rest_by_exercise"
private const val REST_CHOSEN_KEY = "workout_rest_chosen"
// The rest that is counting down, kept on the device so reopening the app picks it up where it is.
private const val REST_RUNNING_KEY = "workout_rest_running"
private const val DRAFT_PUSH_DELAY_MS = 2_500L
private const val MAX_PLATES_KG = 600.0

/**
 * The guided workout logger (Mini App parity: TrainView + useSession + logic/logger.ts). Holds the
 * session in one [LoggerUi] state, keeps the draft on the device and on the server, times the rest and
 * the session, and saves through [WorkoutApi] or the offline queue [PendingSaves].
 */
@OptIn(ExperimentalTime::class, ExperimentalUuidApi::class)
class LoggerViewModel(
    private val api: WorkoutApi,
    private val pending: PendingSaves,
    private val cache: AccountCache,
    private val restAlarm: RestAlarm,
    private val telemetry: Telemetry,
) : ViewModel() {

    private val _ui = MutableStateFlow(LoggerUi())
    val ui: StateFlow<LoggerUi> = _ui.asStateFlow()

    /** The server's view of today (plan names for the swap check, the save state). */
    private var server: WorkoutToday? = null
    private var restStartedAtMs: Long? = null
    private var restTarget = DEFAULT_REST_SEC
    private var restJob: Job? = null
    private var draftJob: Job? = null
    private var pendingDraft: Pair<String, String>? = null
    private var restOwner: String? = null
    private var restAlarmTitle = ""
    private var restAlarmBody = ""

    init {
        viewModelScope.launch {
            // settled(): a draft queued and sent in a moment no longer flashes the sync note.
            pending.observeCounts().settled().collect { counts ->
                val current = _ui.value
                _ui.value = current.copy(
                    pendingSyncCount = counts.pending,
                    needsAttentionCount = counts.needsAttention,
                    queued = current.queued && counts.pending > 0,
                )
            }
        }
        viewModelScope.launch {
            val overrides = runCatching {
                AppJson.decodeFromString(MapSerializer(String.serializer(), Int.serializer()), cache.read(REST_BY_EXERCISE_KEY) ?: "{}")
            }.getOrDefault(emptyMap()).filterValues { it > 0 }
            val chosen = runCatching {
                AppJson.decodeFromString(MapSerializer(String.serializer(), Int.serializer()), cache.read(REST_CHOSEN_KEY) ?: "{}")
            }.getOrDefault(emptyMap()).filterValues { it > 0 }
            _ui.value = _ui.value.copy(restPrefs = parseRestPrefs(cache.read(REST_PREFS_KEY)), restOverrides = overrides, restChosen = chosen)
            resumeRest()
        }
        load()
    }

    private fun nowMs(): Long = Clock.System.now().toEpochMilliseconds()

    /** Every state change goes through here, so the draft is kept wherever the person goes. */
    private fun edit(change: (LoggerUi) -> LoggerUi) {
        val next = change(_ui.value)
        _ui.value = next
        persistDraft(next)
    }

    // ---- loading ----

    /** Opens today's logger, or the cached plan when there is no signal in the gym. */
    fun load(quiet: Boolean = false) {
        viewModelScope.launch {
            _ui.value = _ui.value.copy(
                legacyDataNeedsReview = pending.legacyCount() > 0,
                legacyDataOwnerId = cache.accountId(),
            )
            val cached = cachedToday()
            if (cached != null) applyToday(cached)
            else if (!quiet) edit { it.copy(loading = true, error = null) }
            runCatching { pending.flush() }
            val raw = try {
                api.today().also { cache.write(TODAY_CACHE_KEY, AppJson.encodeToString(WorkoutToday.serializer(), it)) }
            } catch (e: ApiException) {
                if (e.canFallbackToCache() && cached != null) cached else {
                    edit { it.copy(loading = false, error = e.code) }
                    return@launch
                }
            } catch (e: Exception) {
                if (cached == null) {
                    edit { it.copy(loading = false, error = "network") }
                    return@launch
                }
                cached
            }
            applyToday(raw)
        }
    }

    private suspend fun applyToday(raw: WorkoutToday) {
        server = raw
        val start = chooseStart(raw, readLocalDraft())
        edit { s ->
            s.copy(
                loading = false, error = null,
                date = raw.date,
                title = raw.title ?: raw.muscleGroup ?: "",
                exercises = start.exercises,
                logDate = start.logDate,
                copiedFrom = start.copiedFrom,
                saved = start.saved,
                drafted = start.drafted,
                savedAtMs = start.savedAt,
                editedAtMs = start.editedAt,
                restoredFromServer = start.source == StartSource.SERVER_DRAFT,
                sync = if (start.source == StartSource.SERVER_DRAFT) SyncState.SYNCED else SyncState.IDLE,
                clock = start.clock,
                dayLogged = raw.savedAt != null || !raw.saved.isNullOrEmpty(),
                actionError = null,
            )
        }
    }

    private suspend fun cachedToday(): WorkoutToday? = runCatching {
        cache.read(TODAY_CACHE_KEY)?.let { AppJson.decodeFromString(WorkoutToday.serializer(), it) }
    }.getOrNull()?.takeIf { it.date == localDateOf(nowMs()) }

    /** Back from the background with nothing typed: today's workout again, so a plan change shows up. */
    fun onResume() {
        val s = _ui.value
        if (!s.drafted && !s.saved && !s.focus && s.tab == LoggerTab.TODAY && s.date.isNotEmpty()) load(quiet = true)
    }

    // ---- draft ----

    private suspend fun readLocalDraft(): LoggerDraft? = parseDraft(cache.read(DRAFT_KEY))

    private fun persistDraft(s: LoggerUi) {
        if (s.loading || s.error != null || s.date.isEmpty()) return
        val draft = LoggerDraft(
            date = s.date, exercises = s.exercises, logDate = s.logDate, copiedFrom = s.copiedFrom,
            editedAt = s.editedAtMs, savedAt = s.savedAtMs, clock = s.clock,
        )
        val body = AppJson.encodeToString(LoggerDraft.serializer(), draft)
        viewModelScope.launch { cache.write(DRAFT_KEY, body) }
        draftJob?.cancel()
        // Only today's unsaved work goes to the server; a back-filled past day stays on the device.
        if (!s.drafted || s.logDate != null) {
            pendingDraft = null
            return
        }
        pendingDraft = s.date to body
        if (s.sync != SyncState.PENDING) _ui.value = _ui.value.copy(sync = SyncState.PENDING)
        draftJob = viewModelScope.launch {
            delay(DRAFT_PUSH_DELAY_MS)
            pushDraft()
        }
    }

    private suspend fun pushDraft() {
        val (date, body) = pendingDraft ?: return
        pendingDraft = null
        val queued = runCatching { pending.queueDraft(date, body) }.getOrDefault(false)
        if (!queued) {
            _ui.value = _ui.value.copy(sync = SyncState.OFFLINE, actionError = "offline_save_failed")
            return
        }
        pending.syncPending()
        val queuedCount = pending.count()
        val attentionCount = pending.needsAttentionCount()
        _ui.value = _ui.value.copy(
            sync = if (queuedCount == 0 && attentionCount == 0) SyncState.SYNCED else SyncState.OFFLINE,
            pendingSyncCount = queuedCount,
            needsAttentionCount = attentionCount,
        )
    }

    // ---- editing the session ----

    private fun mutate(change: (List<LoggerExercise>) -> List<LoggerExercise>) = edit { s ->
        s.copy(exercises = change(s.exercises), editedAtMs = nowMs(), saved = false, drafted = true, summary = null, queued = false)
    }

    private fun mapExercise(index: Int, change: (LoggerExercise) -> LoggerExercise) =
        mutate { list -> list.map { if (it.index == index) change(it) else it } }

    /** The exercise's sets as they are shown: a finished set's numbers, else the row's suggestion. */
    fun writeSet(index: Int, setIndex: Int, set: LoggerSet) {
        markActive()
        mapExercise(index) { ex ->
            val sets = ex.done.toMutableList()
            while (sets.size <= setIndex) sets += emptyLoggerSet(ex.metric)
            sets[setIndex] = set
            ex.copy(setsDone = sets)
        }
    }

    /** A load typed before the reps: kept on the open set (and the open ones after it), see withTypedWeight. */
    fun keepTypedWeight(index: Int, row: Int, weight: Double, rows: Int) =
        mapExercise(index) { ex -> ex.copy(setsDone = withTypedWeight(ex, row, weight, rows)) }

    /**
     * The person's own weight ceiling for an exercise (kg; null clears it). Saved on the server
     * (Settings, action "progression"), then the exercise's target is re-read so the suggestion
     * respects it right away. Sets already logged are left alone.
     */
    fun setCap(index: Int, kg: Double?, all: Boolean = false) {
        val s = _ui.value
        val ex = s.exercises.firstOrNull { it.index == index } ?: return
        viewModelScope.launch {
            try {
                api.setCap(if (all) "@dumbbell" else ex.name, kg, Uuid.random().toString())
                val fresh = api.today(s.logDate)
                val next = fresh.exercises.firstOrNull { it.name == ex.name }
                mapExercise(index) { cur ->
                    cur.copy(
                        capKg = next?.capKg ?: kg,
                        capShared = next?.capShared ?: false,
                        target = next?.target ?: cur.target,
                        weightKg = next?.weightKg ?: cur.weightKg,
                        reps = next?.reps ?: cur.reps,
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(actionError = "cap_failed") }
            }
        }
    }

    fun fillPlanned(index: Int) {
        val backfill = _ui.value.logDate != null
        mapExercise(index) { ex -> if (backfill) ex.copy(setsDone = plannedSetsFor(ex)) else ex.copy(prefill = null) }
    }

    fun fillPlannedAll() = mutate { list -> list.map { it.copy(setsDone = plannedSetsFor(it)) } }

    fun fillLast(index: Int) {
        val backfill = _ui.value.logDate != null
        mapExercise(index) { ex ->
            val last = ex.last
            when {
                last.isNullOrEmpty() -> ex
                backfill -> ex.copy(setsDone = last.map { set ->
                    LoggerSet(weight = set.w, reps = set.r, seconds = set.sec.takeIf { it != 0.0 }, meters = set.m.takeIf { it != 0.0 })
                })
                else -> prefillFromLast(ex)
            }
        }
    }

    fun addSet(index: Int) = mapExercise(index) { ex -> ex.copy(setsDone = ex.done + emptyLoggerSet(ex.metric)) }

    fun removeSet(index: Int, setIndex: Int) = mapExercise(index) { ex -> removeLoggerSet(ex, setIndex) }

    /** Indexes are renumbered after a reorder, so focus follows the exercise that was on screen (logic/LoggerOrder.kt). */
    private fun applyReorder(index: Int, change: (length: Int, at: Int, focus: Int?) -> Reordered?): Boolean {
        val list = _ui.value.exercises
        val at = list.indexOfFirst { it.index == index }
        val focused = _ui.value.focusIndex?.let { f -> list.indexOfFirst { it.index == f } }?.takeIf { it >= 0 }
        val result = change(list.size, at, focused) ?: return false
        mutate { l -> result.order.mapIndexed { i, from -> l[from].copy(index = i) } }
        if (_ui.value.focusIndex != null && result.focus != null) edit { it.copy(focusIndex = result.focus) }
        return true
    }

    fun moveExercise(index: Int, direction: Int) {
        applyReorder(index) { length, at, focus -> moveInList(length, at, direction, focus) }
    }

    /** Asks first when the exercise has typed numbers in it. */
    fun removeExercise(index: Int) {
        val ex = _ui.value.exercises.firstOrNull { it.index == index } ?: return
        if (ex.done.any { it.reps != 0.0 || (it.seconds ?: 0.0) != 0.0 || (it.meters ?: 0.0) != 0.0 || it.weight != 0.0 }) {
            edit { it.copy(removeConfirm = index, menuOpen = false) }
            return
        }
        confirmRemove(index)
    }

    fun confirmRemove(index: Int) {
        applyReorder(index, ::removeFromList)
        edit { it.copy(removeConfirm = null, menuOpen = false) }
    }

    fun dismissRemove() = edit { it.copy(removeConfirm = null) }

    /** Replaces the whole list from somewhere else (history, a past day): unsaved by definition. */
    private fun replaceWith(exercises: List<LoggerExercise>, logDate: String?, copiedFrom: String?) = edit { s ->
        s.copy(
            exercises = exercises, logDate = logDate, copiedFrom = copiedFrom,
            editedAtMs = nowMs(), saved = false, drafted = true, savedAtMs = null, summary = null,
            restoredFromServer = false, tab = LoggerTab.TODAY,
        )
    }

    // ---- focus mode and menus ----

    fun openFocus(index: Int) {
        telemetry.track("app_focus_open")
        edit { it.copy(focus = true, focusIndex = index, menuOpen = false) }
    }

    fun closeFocus() = edit { it.copy(focus = false, menuOpen = false) }

    fun goToExercise(index: Int) = edit { it.copy(focusIndex = index, menuOpen = false) }

    fun toggleMenu() = edit { it.copy(menuOpen = !it.menuOpen) }

    fun closeMenu() = edit { it.copy(menuOpen = false) }

    fun toggleMuscles() = edit { it.copy(musclesOpen = !it.musclesOpen) }

    fun toggleRestPrefs(index: Int) = edit { it.copy(restPrefsFor = if (it.restPrefsFor == index) null else index) }

    fun setRowDraft(key: String, draft: RowDraft?) = edit { s ->
        s.copy(rowDrafts = if (draft == null) s.rowDrafts - key else s.rowDrafts + (key to draft))
    }

    fun setRestTexts(title: String, body: String) {
        restAlarmTitle = title
        restAlarmBody = body
    }

    fun setTab(tab: LoggerTab) {
        edit { it.copy(tab = tab) }
        if (tab == LoggerTab.HISTORY && _ui.value.history == null) loadHistory()
    }

    fun restSecFor(ex: LoggerExercise): Int = clampRest(
        _ui.value.restOverrides[ex.name]
            ?: _ui.value.restChosen[restMetricKey(ex.metric)]
            ?: ex.restSec
            ?: _ui.value.restPrefs.forMetric(ex.metric),
    )

    /** A rest picked on an exercise: applies to that exercise by name, and is remembered on the device. */
    fun pickRest(exerciseName: String, seconds: Int) {
        val overrides = _ui.value.restOverrides + (exerciseName to clampRest(seconds))
        edit { it.copy(restOverrides = overrides) }
        persistOverrides(overrides)
        rememberChosen(exerciseName, clampRest(seconds))
    }

    /** A hand-picked rest also becomes the start for exercises of the same kind without their own. */
    private fun rememberChosen(exerciseName: String, seconds: Int) {
        val metric = _ui.value.exercises.firstOrNull { it.name == exerciseName }?.metric
        val chosen = _ui.value.restChosen + (restMetricKey(metric) to seconds)
        edit { it.copy(restChosen = chosen) }
        viewModelScope.launch {
            cache.write(REST_CHOSEN_KEY, AppJson.encodeToString(MapSerializer(String.serializer(), Int.serializer()), chosen))
        }
    }

    fun patchRestPrefs(auto: Boolean? = null, sound: Boolean? = null) {
        val prefs = _ui.value.restPrefs.copy(auto = auto ?: _ui.value.restPrefs.auto, sound = sound ?: _ui.value.restPrefs.sound)
        edit { it.copy(restPrefs = prefs) }
        viewModelScope.launch { cache.write(REST_PREFS_KEY, AppJson.encodeToString(RestPrefs.serializer(), prefs)) }
    }

    private fun persistOverrides(overrides: Map<String, Int>) {
        viewModelScope.launch {
            cache.write(REST_BY_EXERCISE_KEY, AppJson.encodeToString(MapSerializer(String.serializer(), Int.serializer()), overrides))
        }
    }

    // ---- session clock and rest timer ----

    /** Starts the session clock at the first logged set or rest; no-op once it runs. */
    private fun markActive() = edit { s -> if (s.clock == null) s.copy(clock = SessionClock(startedAt = nowMs())) else s }

    /** The rest that is open (armed until now, overrun included), scored against its target; consumed once. */
    private fun takeOpenRest(now: Long): (SessionQuality) -> SessionQuality {
        val startedAt = restStartedAtMs ?: return { it }
        restStartedAtMs = null
        val actual = max(0, ((now - startedAt) / 1000.0).roundToInt())
        val target = restTarget
        return { q -> scoreRest(q, actual, target) }
    }

    /** Arms a rest: scores the previous one, shows the countdown and schedules the local alarm. */
    fun startRest(seconds: Int, label: String, exerciseName: String? = null) {
        val bounded = clampRest(seconds)
        val target = bounded
        armRest(bounded, label, target, exerciseName)
    }

    private fun armRest(seconds: Int, label: String, target: Int, owner: String?) {
        val now = nowMs()
        val score = takeOpenRest(now)
        restOwner = owner ?: restOwner
        edit { s ->
            val clock = s.clock
            val next = when {
                clock?.endedAt != null -> clock
                else -> (clock ?: SessionClock(startedAt = now)).let { it.copy(quality = score(it.quality)) }
            }
            s.copy(clock = next, rest = RestUi(endAtMs = now + seconds * 1000L, left = seconds, over = 0, done = false, target = target, label = label))
        }
        restStartedAtMs = now
        restTarget = target
        // The local notification is the app's "rest is over". No server timer: that one is the Mini
        // App's and arrives as a Telegram bot message, which made the app send both.
        restAlarm.schedule(seconds, restAlarmTitle, restAlarmBody)
        startTicker(now + seconds * 1000L)
        persistRest()
    }

    private fun persistRest() {
        val rest = _ui.value.rest
        val endAt = rest.endAtMs
        val startedAt = restStartedAtMs
        viewModelScope.launch {
            if (endAt == null || startedAt == null) cache.remove(REST_RUNNING_KEY)
            else cache.write(REST_RUNNING_KEY, AppJson.encodeToString(RunningRest.serializer(), RunningRest(endAt = endAt, startedAt = startedAt, target = restTarget, label = rest.label)))
        }
    }

    /** A rest still running (or within its overrun window) when the app was closed comes back as it is now. */
    private suspend fun resumeRest() {
        if (_ui.value.rest.endAtMs != null) return
        val raw = cache.read(REST_RUNNING_KEY) ?: return
        val saved = resumableRest(runCatching { AppJson.parseToJsonElement(raw) }.getOrNull(), nowMs(), DEFAULT_REST_SEC)
        if (saved == null) { cache.remove(REST_RUNNING_KEY); return }
        restStartedAtMs = saved.startedAt
        restTarget = saved.target
        edit { it.copy(rest = RestUi(endAtMs = saved.endAt, target = saved.target, label = saved.label)) }
        startTicker(saved.endAt)
    }

    private fun startTicker(endAtMs: Long) {
        restJob?.cancel()
        restJob = viewModelScope.launch {
            while (true) {
                val now = nowMs()
                val tick = restProgress(endAtMs, now)
                // Only phase changes reach the state (the flow skips an equal value); RestBar runs
                // its own clock for the seconds.
                _ui.value = _ui.value.let { s -> s.copy(rest = nextRestUi(s.rest, endAtMs, now)) }
                if (tick.done && tick.over >= REST_OVERRUN_CAP_SEC) {
                    persistRest()
                    break
                }
                delay(500)
            }
        }
    }

    /** "Next" on the rest bar: scores the rest as it ran and clears it. */
    fun stopRest() {
        val score = takeOpenRest(nowMs())
        edit { s ->
            val clock = s.clock
            if (clock != null && clock.endedAt == null) s.copy(clock = clock.copy(quality = score(clock.quality))) else s
        }
        clearRest()
    }

    private fun clearRest() {
        restJob?.cancel()
        restJob = null
        restAlarm.cancel()
        _ui.value = _ui.value.let { s -> s.copy(rest = RestUi(target = s.rest.target)) }
        persistRest()
        viewModelScope.launch { runCatching { api.cancelRestTimer() } }
    }

    /** −15 / +15 on a running rest: moves the deadline, and the target with it, so a deliberate change isn't "missed". */
    fun adjustRest(delta: Int) {
        val rest = _ui.value.rest
        val endAt = rest.endAtMs ?: return
        val now = nowMs()
        val remaining = max(0, ((endAt - now) / 1000.0).roundToInt())
        val next = clampRest(remaining + delta)
        val elapsed = restStartedAtMs?.let { max(0, ((now - it) / 1000.0).roundToInt()) } ?: 0
        restTarget = elapsed + next
        val owner = restOwner
        edit { s ->
            val overrides = if (owner == null) s.restOverrides
            else s.restOverrides + (owner to clampRest((s.restOverrides[owner] ?: rest.target) + delta))
            s.copy(
                rest = rest.copy(endAtMs = now + next * 1000L, left = next, over = 0, done = false),
                restOverrides = overrides,
            )
        }
        if (owner != null) {
            persistOverrides(_ui.value.restOverrides)
            _ui.value.restOverrides[owner]?.let { rememberChosen(owner, it) }
        }
        restAlarm.schedule(next, restAlarmTitle, restAlarmBody)
        startTicker(now + next * 1000L)
        persistRest()
    }

    private fun finalClock(clock: SessionClock?, now: Long): SessionClock? {
        if (clock == null) return null
        if (clock.endedAt != null) return clock
        val startedAt = restStartedAtMs
        val quality = if (startedAt == null) clock.quality
        else scoreRest(clock.quality, max(0, ((now - startedAt) / 1000.0).roundToInt()), restTarget)
        return clock.copy(quality = quality, endedAt = now)
    }

    // ---- saving ----

    /** The dock's button: finishing asks first; the other actions save straight away. */
    fun pressSave() {
        val s = _ui.value
        if (s.saving || s.exercises.none(::isExerciseFilled)) return
        when (s.dockAction) {
            DockAction.Saved -> Unit
            DockAction.Finish -> edit { it.copy(finishConfirm = true) }
            else -> save()
        }
    }

    fun confirmFinish() {
        edit { it.copy(finishConfirm = false) }
        save()
    }

    fun dismissFinish() = edit { it.copy(finishConfirm = false) }

    /**
     * "Retry" on Needs attention. A save the server refused is sent again (no second "finish?"
     * question); rows the offline queue parked as needs_attention go back to the queue.
     */
    fun retrySave() {
        val s = _ui.value
        if (s.saving) return
        if (s.saveFailed) {
            if (s.exercises.any(::isExerciseFilled)) save(retry = true)
            return
        }
        viewModelScope.launch {
            pending.needsAttentionOperations().forEach { runCatching { pending.retry(it) } }
        }
    }

    private fun save(retry: Boolean = false) {
        val s = _ui.value
        // A save the offline queue had to park shows as saved; retrying it sends the day again as an update.
        val action = if (retry && s.dockAction == DockAction.Saved) (s.logDate?.let { DockAction.Backfill(it) } ?: DockAction.Update) else s.dockAction
        val startedSave = nowMs()
        val final = if (action == DockAction.Finish) finalClock(s.clock, startedSave) else null
        val elapsed = sessionElapsedSec(final, startedSave)
        val targetDate = s.logDate
        val entries = buildSaveEntries(s.exercises).map { ex ->
            SaveWorkoutRequest.Entry(
                name = ex.name,
                sets = savedSets(ex).map { set ->
                    SaveWorkoutRequest.SetDone(reps = set.reps, weight = set.weight, seconds = set.seconds, meters = set.meters, rpe = set.rpe)
                },
                rpe = ex.rpe,
                planName = ex.planName,
            )
        }
        val timing = if (final != null && elapsed > 0) {
            Pair(elapsed, min(final.quality.restTotalSec, elapsed))
        } else null
        val key = Uuid.random().toString()
        val request = SaveWorkoutRequest(
            entries = entries,
            date = targetDate,
            durationSec = timing?.first,
            restTotalSec = timing?.second,
        )
        edit { it.copy(saving = true, actionError = null, queued = false, saveFailed = false) }
        viewModelScope.launch {
            draftJob?.cancel()
            pendingDraft = null
            try {
                pending.removeDraft(targetDate ?: s.date)
                val result = api.save(request, key)
                telemetry.track(SaveEvents.OK)
                val doneAt = nowMs()
                if (action == DockAction.Finish) restStartedAtMs = null
                if (saveEndsRest(action) && _ui.value.rest.endAtMs != null) clearRest()
                edit { current ->
                    current.copy(
                        saving = false, saved = true, drafted = false, savedAtMs = doneAt, sync = SyncState.IDLE,
                        restoredFromServer = false,
                        clock = if (action == DockAction.Finish) final else current.clock,
                        summary = if (action != DockAction.Update) summaryOf(s, result, final, elapsed, doneAt) else current.summary,
                        summaryDate = if (action != DockAction.Update) targetDate else current.summaryDate,
                        feel = null, feelState = FeelState.IDLE,
                    )
                }
                cache.remove(DRAFT_KEY)
                if (targetDate != null) load()
            } catch (e: ApiException) {
                if (e.status >= 500 || e.status == 429) queueOffline(key, request, action, final)
                else {
                    telemetry.track(SaveEvents.FAILED)
                    _ui.value = _ui.value.copy(saving = false, actionError = e.code, saveFailed = true)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                queueOffline(key, request, action, final)
            }
        }
    }

    /** No signal: the save stays on the phone with its key and date, and goes out when the network is back. */
    private suspend fun queueOffline(key: String, request: SaveWorkoutRequest, action: DockAction, final: SessionClock?) {
        val safelyQueued = runCatching { pending.add(PendingSaves.Pending(key, request)) }.getOrDefault(false)
        if (!safelyQueued) {
            telemetry.track(SaveEvents.FAILED)
            edit { it.copy(saving = false, actionError = "offline_save_failed", saveFailed = true) }
            return
        }
        telemetry.track(SaveEvents.QUEUED)
        pending.removeDraft(request.date ?: _ui.value.date)
        val queuedCount = pending.count()
        val attentionCount = pending.needsAttentionCount()
        val now = nowMs()
        edit { s ->
            s.copy(
                saving = false, saved = true, drafted = false, savedAtMs = now, queued = queuedCount > 0,
                pendingSyncCount = queuedCount,
                needsAttentionCount = attentionCount,
                clock = if (action == DockAction.Finish) final else s.clock,
                restoredFromServer = false,
            )
        }
        if (queuedCount == 0 && attentionCount == 0) load(quiet = true)
        if (action == DockAction.Finish) restStartedAtMs = null
        if (saveEndsRest(action) && _ui.value.rest.endAtMs != null) clearRest()
    }

    private fun summaryOf(s: LoggerUi, result: SaveWorkoutResult, final: SessionClock?, elapsed: Int, doneAt: Long): SaveSummary {
        val volume = summaryVolumeKg(result.volumeKg, s.exercises)
        return SaveSummary(
            prExercises = result.prExercises,
            newBadges = result.newBadges,
            level = result.level,
            leveledUp = result.leveledUp,
            totalWorkouts = result.totalWorkouts,
            sets = countFilledSets(s.exercises),
            elapsedSec = elapsed,
            densityPct = if (final != null && elapsed >= DENSITY_MIN_SESSION_SEC) {
                density(final.startedAt, final.quality.restTotalSec, final.endedAt ?: doneAt)
            } else null,
            bestStreak = final?.quality?.bestStreak ?: 0,
            volumeKg = volume,
            plannedSets = s.exercises.sumOf { max(it.sets, it.done.size) },
            dropoffs = result.dropoffs.orEmpty(),
            kcal = result.kcal,
        )
    }

    fun sendFeel(value: String) {
        telemetry.track("app_feel_$value")
        val s = _ui.value
        val date = s.summaryDate ?: s.date
        edit { it.copy(feel = value, feelState = FeelState.BUSY) }
        viewModelScope.launch {
            val ok = runCatching { api.feel(date, value) }.isSuccess
            edit { it.copy(feelState = if (ok) FeelState.DONE else FeelState.FAILED) }
        }
    }

    /** Leaves the summary screen. */
    fun doneWithSummary() = edit { it.copy(summary = null, focus = false, menuOpen = false) }

    fun dismissActionError() = edit { it.copy(actionError = null) }

    fun dismissLegacyDataReview() { _ui.value = _ui.value.copy(legacyDataNeedsReview = false) }

    fun claimLegacyDataForCurrentAccount() {
        viewModelScope.launch {
            val claimed = runCatching { pending.claimLegacyForCurrentAccount() }.getOrDefault(false)
            if (claimed) {
                _ui.value = _ui.value.copy(legacyDataNeedsReview = false)
                load()
            } else {
                _ui.value = _ui.value.copy(actionError = "legacy_restore_failed")
            }
        }
    }

    fun dismissPlanNotice() = edit { it.copy(planNoticeName = null) }

    // ---- history ----

    fun loadHistory() {
        edit { it.copy(historyError = null) }
        viewModelScope.launch {
            try {
                val logs = api.history()
                cache.write(HISTORY_CACHE_KEY, AppJson.encodeToString(ListSerializer(WorkoutHistoryItem.serializer()), logs))
                edit { it.copy(history = logs) }
            } catch (e: ApiException) {
                val cached = cachedHistory()
                edit { it.copy(history = cached, historyError = if (cached == null) e.code else null) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val cached = cachedHistory()
                edit { it.copy(history = cached, historyError = if (cached == null) "network" else null) }
            }
        }
    }

    private fun withHistoryBusy(key: String, block: suspend () -> Unit) {
        viewModelScope.launch {
            edit { it.copy(historyBusy = key) }
            try {
                block()
            } catch (e: ApiException) {
                edit { it.copy(historyError = e.code) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(historyError = "network") }
            } finally {
                edit { it.copy(historyBusy = null) }
            }
        }
    }

    /** "Repeat": the exercises and sets of a past day, copied into today's logger. */
    fun repeatDay(date: String) = withHistoryBusy("repeat:$date") {
        replaceWith(repeatAsSuggestions(copyToLoggerExercises(cachedPast(date))), null, date)
    }

    /** "Edit this saved day": that day's sets, saved back onto the same date. */
    fun editSavedDay(date: String) = fillFromPast(targetDate = date, sourceDate = date)

    /** Log a missed day from another day's exercises. */
    fun fillFromPast(targetDate: String, sourceDate: String) = withHistoryBusy("fill:$sourceDate") {
        val exercises = copyToLoggerExercises(cachedPast(sourceDate))
        replaceWith(exercises, targetDate, sourceDate)
    }

    private suspend fun cachedHistory(): List<WorkoutHistoryItem>? = runCatching {
        cache.read(HISTORY_CACHE_KEY)?.let { AppJson.decodeFromString(ListSerializer(WorkoutHistoryItem.serializer()), it) }
    }.getOrNull()

    private suspend fun cachedPast(date: String): List<WorkoutCopyExercise> {
        val key = "workout.past.v1.$date"
        try {
            val exercises = api.past(date)
            cache.write(key, AppJson.encodeToString(ListSerializer(WorkoutCopyExercise.serializer()), exercises))
            return exercises
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val raw = cache.read(key) ?: throw e
            return AppJson.decodeFromString(ListSerializer(WorkoutCopyExercise.serializer()), raw)
        }
    }

    /** Log a missed day from scratch: the plan for that weekday. */
    fun startBlankDay(date: String) = withHistoryBusy("blank:$date") {
        val data = api.today(date)
        replaceWith(hydrateSaved(data), date, null)
    }

    fun setMissedDate(date: String) = edit { it.copy(missedDate = date) }

    /** Discards a repeat of a past session (and its server copy) and reloads today. */
    fun backToToday() {
        val s = _ui.value
        viewModelScope.launch {
            if (s.copiedFrom != null && s.logDate == null) runCatching { api.deleteDraft(s.date) }
            pending.removeDraft(s.date)
            pendingDraft = null
            cache.remove(DRAFT_KEY)
            restStartedAtMs = null
            edit { it.copy(summary = null, clock = null, copiedFrom = null) }
            load()
        }
    }

    // ---- swap, custom exercises, technique ----

    private fun planNameOf(ex: LoggerExercise): String = ex.planName ?: ex.name

    fun openSwap(index: Int) {
        val ex = _ui.value.exercises.firstOrNull { it.index == index } ?: return
        edit { it.copy(swapFor = index, busy = "swap:$index") }
        viewModelScope.launch {
            try {
                val data = api.swap(index, planNameOf(ex))
                edit { it.copy(swapChoices = data.alternatives) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(actionError = (e as? ApiException)?.code ?: "network") }
            } finally {
                edit { it.copy(busy = null) }
            }
        }
    }

    /** A typed muscle ("трицепс") lists exercises for it; anything else is the person's own exercise. */
    fun searchSwap(index: Int, text: String) {
        val q = text.trim()
        val ex = _ui.value.exercises.firstOrNull { it.index == index } ?: return
        if (q.length < 2) return
        edit { it.copy(busy = "swap:$index") }
        viewModelScope.launch {
            try {
                val data = api.swap(index, planNameOf(ex), muscle = q)
                if (data.muscle != null) {
                    edit { it.copy(swapChoices = data.alternatives) }
                    return@launch
                }
                val own = api.addCustom(q, Uuid.random().toString())
                own.muscles?.let { MuscleLearning.remember(own.name, it.primary, it.secondary) }
                applySwap(SwapChoice(name = own.name), own.videoUrl, own.videoTitle)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(actionError = (e as? ApiException)?.code ?: "network") }
            } finally {
                edit { it.copy(busy = null) }
            }
        }
    }

    fun pickSwap(choice: SwapChoice) = applySwap(choice)

    private fun applySwap(choice: SwapChoice, videoUrl: String? = null, videoTitle: String? = null) {
        val s = _ui.value
        val index = s.swapFor ?: return
        val current = s.exercises.firstOrNull { it.index == index }
        val planName = current?.let(::planNameOf)
        mutate { swapExercise(it, index, choice.name, videoUrl, videoTitle) }
        edit { it.copy(swapFor = null, swapChoices = emptyList()) }
        // Only an exercise that is in the saved plan can be rewritten there, and that asks first.
        val inPlan = planName != null && server?.exercises?.any { it.name == planName } == true
        if (!inPlan || planName == choice.name) return
        edit { it.copy(planSwapConfirm = PlanSwapConfirm(planName!!, choice)) }
    }

    fun confirmPlanSwap() {
        val confirm = _ui.value.planSwapConfirm ?: return
        edit { it.copy(planSwapConfirm = null) }
        viewModelScope.launch {
            val s = _ui.value
            try {
                api.swapInPlan(
                    weekday = isoWeekday(s.logDate ?: s.date),
                    expectName = confirm.planName,
                    value = confirm.choice.name,
                    catalogId = confirm.choice.id.takeIf { it.isNotEmpty() },
                )
                edit { it.copy(planNoticeName = confirm.choice.name) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(actionError = (e as? ApiException)?.code ?: "network") }
            }
        }
    }

    fun dismissPlanSwap() = edit { it.copy(planSwapConfirm = null) }

    fun closeSwap() = edit { it.copy(swapFor = null, swapChoices = emptyList()) }

    fun setCustomOpen(open: Boolean) = edit { it.copy(customOpen = open) }

    fun setCustomName(name: String) = edit { it.copy(customName = name) }

    fun addCustom() {
        val name = _ui.value.customName.trim()
        if (name.length < 2) return
        edit { it.copy(busy = "custom") }
        viewModelScope.launch {
            try {
                val result = api.addCustom(name, Uuid.random().toString())
                result.muscles?.let { MuscleLearning.remember(result.name, it.primary, it.secondary) }
                mutate { list ->
                    list + LoggerExercise(
                        index = list.size,
                        name = result.name,
                        metric = "reps",
                        sets = 1,
                        videoUrl = result.videoUrl,
                        videoTitle = result.videoTitle,
                    )
                }
                edit { it.copy(customName = "", customOpen = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                edit { it.copy(actionError = (e as? ApiException)?.code ?: "network") }
            } finally {
                edit { it.copy(busy = null) }
            }
        }
    }

    /** The info panel: the plan's own technique and video when it has them, else looked up by name. */
    fun openInfo(exercise: LoggerExercise) {
        val s = _ui.value
        if (s.infoFor == exercise.index) {
            edit { it.copy(infoFor = null, info = null) }
            return
        }
        if (!exercise.technique.isNullOrEmpty() || !exercise.videoUrl.isNullOrEmpty()) {
            edit {
                it.copy(
                    infoFor = exercise.index,
                    info = ExerciseInfo(technique = exercise.technique.orEmpty(), videoUrl = exercise.videoUrl, videoTitle = exercise.videoTitle),
                )
            }
            return
        }
        edit { it.copy(infoFor = exercise.index, info = null, busy = "info:${exercise.index}") }
        viewModelScope.launch {
            val info = runCatching { api.exerciseInfo(exercise.name) }.getOrNull()
            edit { it.copy(info = info, busy = null) }
        }
    }

    /** Technique steps for a free-exercise-db id, translated and cached by the server. */
    suspend fun techniqueSteps(id: String): List<String> = runCatching { api.steps(id).steps }.getOrDefault(emptyList())

    // ---- plates ----

    fun setPlatesText(text: String) = edit { it.copy(plates = it.plates.copy(kgText = text)) }

    fun calcPlates() {
        val kg = _ui.value.plates.kgText.replace(',', '.').toDoubleOrNull() ?: return
        if (kg <= 0 || kg > MAX_PLATES_KG) return
        edit { it.copy(plates = it.plates.copy(busy = true)) }
        viewModelScope.launch {
            val result = runCatching { api.plates(kg) }.getOrNull()
            edit { it.copy(plates = PlatesUi(kgText = it.plates.kgText, result = result, busy = false, failed = result == null)) }
        }
    }
}
