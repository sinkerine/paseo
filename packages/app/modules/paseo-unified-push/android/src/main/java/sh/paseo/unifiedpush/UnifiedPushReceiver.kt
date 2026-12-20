package sh.paseo.unifiedpush

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import java.nio.charset.StandardCharsets

class UnifiedPushReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    val token = intent.getStringExtra(UnifiedPushProtocol.EXTRA_TOKEN)?.trim()
    val expectedToken = UnifiedPushState.getConnectionToken(context)
    if (token.isNullOrEmpty() || expectedToken == null || token != expectedToken) {
      return
    }

    val distributor = UnifiedPushState.getDistributor(context)
    val messageId = intent.getStringExtra(UnifiedPushProtocol.EXTRA_MESSAGE_ID)?.trim()

    when (action) {
      UnifiedPushProtocol.ACTION_NEW_ENDPOINT -> {
        val endpoint = UnifiedPushProtocol.normalizeUnifiedPushEndpoint(
          intent.getStringExtra(UnifiedPushProtocol.EXTRA_ENDPOINT),
        )
        if (!messageId.isNullOrEmpty() && !distributor.isNullOrEmpty()) {
          UnifiedPushRegistration.sendMessageAck(context, distributor, token, messageId)
        }
        if (endpoint == null) {
          Log.w(TAG, "Ignoring UnifiedPush NEW_ENDPOINT with invalid URL")
          return
        }
        UnifiedPushState.setEndpoint(context, endpoint)
        UnifiedPushState.resolveRegistrationWaiters(endpoint)
        UnifiedPushState.notifyEndpointChanged(endpoint)
      }

      UnifiedPushProtocol.ACTION_MESSAGE -> {
        if (!messageId.isNullOrEmpty() && !distributor.isNullOrEmpty()) {
          UnifiedPushRegistration.sendMessageAck(context, distributor, token, messageId)
        }
        val bytes = intent.getByteArrayExtra(UnifiedPushProtocol.EXTRA_BYTES_MESSAGE)
          ?: intent.getStringExtra(UnifiedPushProtocol.EXTRA_LEGACY_MESSAGE)
            ?.toByteArray(StandardCharsets.UTF_8)
          ?: return
        UnifiedPushNotificationDisplay.showFromBytes(context, bytes, messageId)
      }

      UnifiedPushProtocol.ACTION_UNREGISTERED -> {
        val nextDistributor = intent.getStringExtra(UnifiedPushProtocol.EXTRA_USE_DISTRIBUTOR)?.trim()
        UnifiedPushState.setEndpoint(context, null)
        UnifiedPushState.resolveRegistrationWaiters(null)
        UnifiedPushState.notifyUnregistered()
        if (!nextDistributor.isNullOrEmpty()) {
          UnifiedPushState.setDistributor(context, nextDistributor)
          UnifiedPushRegistration.sendRegister(context, nextDistributor, token)
        }
      }

      UnifiedPushProtocol.ACTION_REGISTRATION_FAILED,
      UnifiedPushProtocol.ACTION_TEMP_UNAVAILABLE -> {
        val reason = intent.getStringExtra(UnifiedPushProtocol.EXTRA_REASON)
        Log.w(TAG, "UnifiedPush registration failed ($action): ${reason ?: "unknown"}")
        UnifiedPushState.resolveRegistrationWaiters(UnifiedPushState.getEndpoint(context))
      }
    }
  }

  companion object {
    private const val TAG = "PaseoUnifiedPush"
  }
}
