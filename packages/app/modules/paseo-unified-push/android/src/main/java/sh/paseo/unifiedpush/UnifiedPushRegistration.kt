package sh.paseo.unifiedpush

import android.app.BroadcastOptions
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

internal object UnifiedPushRegistration {
  fun getDistributors(context: Context): List<String> {
    val intent = Intent(UnifiedPushProtocol.ACTION_REGISTER)
    val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.queryBroadcastReceivers(
        intent,
        PackageManager.ResolveInfoFlags.of(0),
      )
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.queryBroadcastReceivers(intent, 0)
    }
    return resolved
      .mapNotNull { it.activityInfo?.packageName?.trim() }
      .filter { it.isNotEmpty() }
      .distinct()
  }

  fun sendRegister(context: Context, distributorPackage: String, connectionToken: String) {
    val intent = Intent(UnifiedPushProtocol.ACTION_REGISTER).apply {
      setPackage(distributorPackage)
      putExtra(UnifiedPushProtocol.EXTRA_TOKEN, connectionToken)
      putExtra(UnifiedPushProtocol.EXTRA_APPLICATION, context.packageName)
      putExtra(UnifiedPushProtocol.EXTRA_DESCRIPTION, "Paseo")
      putExtra(UnifiedPushProtocol.EXTRA_PENDING_INTENT, createIdentityPendingIntent(context))
    }
    sendIdentityBroadcast(context, intent)
  }

  fun sendUnregister(context: Context, distributorPackage: String, connectionToken: String) {
    val intent = Intent(UnifiedPushProtocol.ACTION_UNREGISTER).apply {
      setPackage(distributorPackage)
      putExtra(UnifiedPushProtocol.EXTRA_TOKEN, connectionToken)
      putExtra(UnifiedPushProtocol.EXTRA_PENDING_INTENT, createIdentityPendingIntent(context))
    }
    sendIdentityBroadcast(context, intent)
  }

  fun sendMessageAck(
    context: Context,
    distributorPackage: String,
    connectionToken: String,
    messageId: String,
  ) {
    val intent = Intent(UnifiedPushProtocol.ACTION_MESSAGE_ACK).apply {
      setPackage(distributorPackage)
      putExtra(UnifiedPushProtocol.EXTRA_TOKEN, connectionToken)
      putExtra(UnifiedPushProtocol.EXTRA_MESSAGE_ID, messageId)
    }
    context.sendBroadcast(intent)
  }

  private fun createIdentityPendingIntent(context: Context): PendingIntent {
    val dummy = Intent().apply {
      setPackage(UnifiedPushProtocol.DUMMY_PACKAGE)
    }
    return PendingIntent.getBroadcast(
      context,
      0,
      dummy,
      PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun sendIdentityBroadcast(context: Context, intent: Intent) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val options = BroadcastOptions.makeBasic()
        .setShareIdentityEnabled(true)
        .toBundle()
      context.sendBroadcast(intent, null, options)
    } else {
      context.sendBroadcast(intent)
    }
  }
}
