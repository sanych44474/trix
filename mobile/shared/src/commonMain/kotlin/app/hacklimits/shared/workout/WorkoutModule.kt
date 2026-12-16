package app.hacklimits.shared.workout

import app.hacklimits.shared.data.WorkoutApi
import app.hacklimits.shared.telemetry.Telemetry
import app.hacklimits.shared.workout.logic.syncOutcomeEvent
import org.koin.core.module.Module
import org.koin.core.module.dsl.viewModel
import org.koin.dsl.module

/** Wiring for the workout logger. The app adds it to its module list; sharedModule is not touched. */
val workoutModule: Module = module {
    single { WorkoutApi(get()) }
    single {
        val telemetry = get<Telemetry>()
        PendingSaves(get(), get(), get(), get(), get(), get(), get()) { operation, outcome ->
            syncOutcomeEvent(operation.kind, outcome)?.let(telemetry::track)
        }
    }
    viewModel { LoggerViewModel(get(), get(), get(), get(), get()) }
}
