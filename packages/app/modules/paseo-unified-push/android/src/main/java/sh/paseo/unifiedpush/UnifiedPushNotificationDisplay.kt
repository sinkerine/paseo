package sh.paseo.unifiedpush

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.UUID

internal object UnifiedPushNotificationDisplay {
  private const val TAG = "PaseoUnifiedPush"

  fun showFromBytes(context: Context, rawBytes: ByteArray, messageId: String?) {
    val text = rawBytes.toString(StandardCharsets.UTF_8).trim()
    if (text.isEmpty()) return

    var title = "Paseo"
    var body = text
    var dataJson = "{}"

    try {
      val json = JSONObject(text)
      val parsedTitle = json.optString("title", "").trim()
      val parsedBody = json.optString("body", "").trim()
      val dataObj = json.optJSONObject("data")
      if (parsedTitle.isNotEmpty()) {
        title = parsedTitle
      }
      body = parsedBody
      if (dataObj != null) {
        dataJson = dataObj.toString()
      }
    } catch (_: Exception) {
      // Non-JSON payload fallback: display the raw UTF-8 text as the notification body.
    }

    val notificationManager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val inForeground = isAppInForeground(context)
    val channelId = if (inForeground) {
      UnifiedPushProtocol.NOTIFICATION_SILENT_CHANNEL_ID
    } else {
      UnifiedPushProtocol.NOTIFICATION_CHANNEL_ID
    }
    ensureChannels(notificationManager)

    val tapId = messageId?.trim()?.takeIf { it.isNotEmpty() } ?: "up-${UUID.randomUUID()}"
    val notificationIntId = tapId.hashCode()

    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      putExtra(UnifiedPushProtocol.EXTRA_TAP_ID, tapId)
      putExtra(UnifiedPushProtocol.EXTRA_TAP_DATA_JSON, dataJson)
    }

    val contentIntent = if (launchIntent != null) {
      PendingIntent.getActivity(
        context,
        notificationIntId,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    } else {
      null
    }

    val smallIcon = resolveSmallIcon(context)
    val builder = Notification.Builder(context, channelId)
      .setSmallIcon(smallIcon)
      .setColor(UnifiedPushProtocol.NOTIFICATION_ACCENT_COLOR)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setWhen(System.currentTimeMillis())
      .setShowWhen(true)

    if (contentIntent != null) {
      builder.setContentIntent(contentIntent)
    }

    try {
      notificationManager.notify(notificationIntId, builder.build())
    } catch (error: SecurityException) {
      Log.w(TAG, "POST_NOTIFICATIONS permission missing; dropping UnifiedPush notification", error)
    }
  }

  private fun ensureChannels(notificationManager: NotificationManager) {
    if (notificationManager.getNotificationChannel(UnifiedPushProtocol.NOTIFICATION_CHANNEL_ID) == null) {
      val channel = NotificationChannel(
        UnifiedPushProtocol.NOTIFICATION_CHANNEL_ID,
        "Notifications",
        NotificationManager.IMPORTANCE_HIGH,
      )
      notificationManager.createNotificationChannel(channel)
    }
    // Match Paseo's foreground push policy: keep the notification in Notification Center
    // without a banner or sound when the app is already in the foreground.
    if (notificationManager.getNotificationChannel(UnifiedPushProtocol.NOTIFICATION_SILENT_CHANNEL_ID) == null) {
      val silentChannel = NotificationChannel(
        UnifiedPushProtocol.NOTIFICATION_SILENT_CHANNEL_ID,
        "Foreground notifications",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        setSound(null, null)
        enableVibration(false)
      }
      notificationManager.createNotificationChannel(silentChannel)
    }
  }

  private fun resolveSmallIcon(context: Context): Int {
    val customIcon = context.resources.getIdentifier(
      "notification_icon",
      "drawable",
      context.packageName,
    )
    if (customIcon != 0) return customIcon
    return context.applicationInfo.icon
  }

  private fun isAppInForeground(context: Context): Boolean {
    val activityManager =
      context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
    val running = activityManager.runningAppProcesses ?: return false
    return running.any { process ->
      process.processName == context.packageName &&
        process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }
  }
}
