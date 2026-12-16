package app.hacklimits.shared.workout.logic

import app.hacklimits.shared.workout.PendingSaves

// The logger's save indicator: Saving… / Waiting for connection / Needs attention / Saved, read from
// the existing offline queue (PendingSaves, sync_outbox) and the save in flight. Also the
// save-outcome event names (POST /api/v2/event), the same as the Mini App's
// (apps/mini-app/src/logic/saveStatus.ts), so failure rates can be counted.

enum class SaveStatus { SAVING, QUEUED, ATTENTION, SAVED }

/** null: nothing to report (unsaved edits, not started). */
fun saveStatus(saving: Boolean, failed: Boolean, queued: Boolean, saved: Boolean): SaveStatus? = when {
    saving -> SaveStatus.SAVING
    failed -> SaveStatus.ATTENTION
    !saved -> null
    queued -> SaveStatus.QUEUED
    else -> SaveStatus.SAVED
}

/** What became of a queued row: sent, or parked as needs_attention (refused, or out of tries). */
enum class SyncOutcome { SENT, PARKED }

object SaveEvents {
    const val OK = "app_save_ok"
    const val QUEUED = "app_save_queued"
    const val FAILED = "app_save_failed"
    const val RECOVERED = "app_save_recovered"
    const val DROPPED = "app_save_dropped"
}

/** Only finished workouts are counted; drafts, nutrition and progress rows are not saves. */
fun syncOutcomeEvent(kind: String, outcome: SyncOutcome): String? =
    if (kind != PendingSaves.WORKOUT_KIND) null else if (outcome == SyncOutcome.SENT) SaveEvents.RECOVERED else SaveEvents.DROPPED
