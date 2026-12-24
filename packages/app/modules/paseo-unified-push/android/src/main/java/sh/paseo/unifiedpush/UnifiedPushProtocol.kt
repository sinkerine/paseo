package sh.paseo.unifiedpush

internal data class UnifiedPushTap(
  val id: String,
  val dataJson: String,
)

internal class UnifiedPushTaps {
  @Volatile
  var pending: UnifiedPushTap? = null
    private set

  @Synchronized
  fun capture(id: String?, dataJson: String?): UnifiedPushTap? {
    val tapId = id?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return UnifiedPushTap(tapId, dataJson ?: "{}").also { pending = it }
  }

  @Synchronized
  fun acknowledge(id: String) {
    if (pending?.id == id) pending = null
  }
}

internal object UnifiedPushProtocol {
  const val ACTION_REGISTER = "org.unifiedpush.android.distributor.REGISTER"
  const val ACTION_UNREGISTER = "org.unifiedpush.android.distributor.UNREGISTER"
  const val ACTION_MESSAGE_ACK = "org.unifiedpush.android.distributor.MESSAGE_ACK"

  const val ACTION_NEW_ENDPOINT = "org.unifiedpush.android.connector.NEW_ENDPOINT"
  const val ACTION_MESSAGE = "org.unifiedpush.android.connector.MESSAGE"
  const val ACTION_UNREGISTERED = "org.unifiedpush.android.connector.UNREGISTERED"
  const val ACTION_REGISTRATION_FAILED = "org.unifiedpush.android.connector.REGISTRATION_FAILED"
  const val ACTION_TEMP_UNAVAILABLE = "org.unifiedpush.android.connector.TEMP_UNAVAILABLE"

  const val EXTRA_TOKEN = "token"
  const val EXTRA_ENDPOINT = "endpoint"
  const val EXTRA_BYTES_MESSAGE = "bytesMessage"
  const val EXTRA_LEGACY_MESSAGE = "message"
  const val EXTRA_MESSAGE_ID = "id"
  const val EXTRA_PENDING_INTENT = "pi"
  const val EXTRA_APPLICATION = "application"
  const val EXTRA_DESCRIPTION = "message"
  const val EXTRA_REASON = "reason"
  const val EXTRA_USE_DISTRIBUTOR = "useDistributor"

  const val DUMMY_PACKAGE = "org.unifiedpush.dummy_app"
  const val PREFERRED_NTFY_PACKAGE = "io.heckel.ntfy"

  const val EXTRA_TAP_ID = "sh.paseo.unifiedpush.NOTIFICATION_ID"
  const val EXTRA_TAP_DATA_JSON = "sh.paseo.unifiedpush.NOTIFICATION_DATA_JSON"
  const val NOTIFICATION_CHANNEL_ID = "default"
  const val NOTIFICATION_SILENT_CHANNEL_ID = "default_silent"
  const val NOTIFICATION_ACCENT_COLOR = 0xFF20744A.toInt()

  fun selectPreferredDistributor(installed: List<String>, saved: String?): String? {
    val clean = installed.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    if (clean.isEmpty()) return null
    val normalizedSaved = saved?.trim().orEmpty()
    if (normalizedSaved.isNotEmpty() && clean.contains(normalizedSaved)) {
      return normalizedSaved
    }
    if (clean.contains(PREFERRED_NTFY_PACKAGE)) {
      return PREFERRED_NTFY_PACKAGE
    }
    return clean.first()
  }

  fun normalizeUnifiedPushEndpoint(raw: String?): String? {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    return if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
      trimmed
    } else {
      null
    }
  }
}
