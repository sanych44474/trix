package app.hacklimits.shared.workout

import app.hacklimits.shared.telemetry.Telemetry
import app.hacklimits.shared.workout.logic.SaveEvents
import app.hacklimits.shared.workout.logic.SaveStatus
import app.hacklimits.shared.workout.logic.SyncOutcome
import app.hacklimits.shared.workout.logic.saveStatus
import app.hacklimits.shared.workout.logic.syncOutcomeEvent
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Mirrors test/mini-app-save-status.test.ts.
class SaveStatusTest {
    @Test
    fun nothingToReportBeforeAnythingIsSaved() {
        assertNull(saveStatus(saving = false, failed = false, queued = false, saved = false))
        assertNull(LoggerUi().saveIndicator())
    }

    @Test
    fun aSaveInFlightIsSaving() {
        assertEquals(SaveStatus.SAVING, saveStatus(saving = true, failed = true, queued = true, saved = true))
    }

    @Test
    fun aRefusedSaveNeedsAttentionAheadOfQueuedAndSaved() {
        assertEquals(SaveStatus.ATTENTION, saveStatus(saving = false, failed = true, queued = false, saved = false))
        assertEquals(SaveStatus.ATTENTION, saveStatus(saving = false, failed = true, queued = true, saved = true))
    }

    @Test
    fun keptOnThePhoneIsWaitingForConnection() {
        assertEquals(SaveStatus.QUEUED, saveStatus(saving = false, failed = false, queued = true, saved = true))
    }

    @Test
    fun onTheServerIsSaved() {
        assertEquals(SaveStatus.SAVED, saveStatus(saving = false, failed = false, queued = false, saved = true))
    }

    @Test
    fun theLoggerReadsTheOfflineQueueState() {
        assertEquals(SaveStatus.QUEUED, LoggerUi(saved = true, queued = true, pendingSyncCount = 1).saveIndicator())
        assertEquals(SaveStatus.ATTENTION, LoggerUi(saved = true, needsAttentionCount = 1).saveIndicator(), "a row parked as needs_attention")
        assertEquals(SaveStatus.ATTENTION, LoggerUi(saveFailed = true).saveIndicator(), "the server refused the save")
        assertEquals(SaveStatus.SAVED, LoggerUi(saved = true).saveIndicator())
        assertEquals(SaveStatus.SAVING, LoggerUi(saving = true, saved = true).saveIndicator())
    }

    @Test
    fun onlyWorkoutSavesAreCountedOnSync() {
        assertEquals(SaveEvents.RECOVERED, syncOutcomeEvent(PendingSaves.WORKOUT_KIND, SyncOutcome.SENT))
        assertEquals(SaveEvents.DROPPED, syncOutcomeEvent(PendingSaves.WORKOUT_KIND, SyncOutcome.PARKED))
        assertNull(syncOutcomeEvent(PendingSaves.DRAFT_KIND, SyncOutcome.SENT))
        assertNull(syncOutcomeEvent(PendingSaves.NUTRITION_KIND, SyncOutcome.PARKED))
    }

    @Test
    fun everyEventNamePassesTheServerAllowlist() {
        listOf(SaveEvents.OK, SaveEvents.QUEUED, SaveEvents.FAILED, SaveEvents.RECOVERED, SaveEvents.DROPPED).forEach {
            assertTrue(Telemetry.isValidEvent(it), it)
        }
    }
}
