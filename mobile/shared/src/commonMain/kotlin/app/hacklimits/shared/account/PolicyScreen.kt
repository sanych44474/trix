package app.hacklimits.shared.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import app.hacklimits.shared.resources.Res
import app.hacklimits.shared.resources.policy_accept
import app.hacklimits.shared.resources.policy_body
import app.hacklimits.shared.resources.policy_body_updated
import app.hacklimits.shared.resources.policy_read
import app.hacklimits.shared.resources.policy_title
import org.jetbrains.compose.resources.stringResource

/** Shown instead of the app until the current privacy policy is accepted (ADR-0019). */
@Composable
fun PolicyScreen(policy: PolicyStatus, busy: Boolean, onAccept: () -> Unit) {
    val uri = LocalUriHandler.current
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(stringResource(Res.string.policy_title), style = MaterialTheme.typography.headlineMedium)
        Text(
            stringResource(if (policy.acceptedVersion != null) Res.string.policy_body_updated else Res.string.policy_body),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 12.dp, bottom = 24.dp),
        )
        OutlinedButton(
            onClick = { runCatching { uri.openUri(policy.url) } },
            modifier = Modifier.fillMaxWidth().height(52.dp),
        ) { Text(stringResource(Res.string.policy_read), maxLines = 1) }
        Button(
            onClick = onAccept,
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp).height(52.dp),
        ) { Text(stringResource(Res.string.policy_accept), maxLines = 1) }
    }
}
