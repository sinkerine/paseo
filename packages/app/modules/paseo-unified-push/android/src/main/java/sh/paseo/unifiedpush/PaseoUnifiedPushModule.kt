package sh.paseo.unifiedpush

import android.content.Intent
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean

class PaseoUnifiedPushModule : Module() {
  private var removeEndpointListener: (() -> Unit)? = null
  private var removeUnregisteredListener: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("PaseoUnifiedPush")

    Events("onEndpointChange", "onUnregistered", "onNotificationTap")

    OnCreate {
      removeEndpointListener = UnifiedPushState.addEndpointListener { endpoint ->
        sendEvent("onEndpointChange", mapOf("endpoint" to endpoint))
      }
      removeUnregisteredListener = UnifiedPushState.addUnregisteredListener {
        sendEvent("onUnregistered", emptyMap<String, Any>())
      }
    }

    // The Activity can be recreated without recreating the module or receiving OnNewIntent.
    OnActivityEntersForeground {
      captureTapFromIntent(appContext.currentActivity?.intent)?.let(::emitTap)
    }

    OnStartObserving("onNotificationTap") {
      val tap = captureTapFromIntent(appContext.currentActivity?.intent) ?: UnifiedPushState.taps.pending
      tap?.let(::emitTap)
    }

    OnDestroy {
      removeEndpointListener?.invoke()
      removeEndpointListener = null
      removeUnregisteredListener?.invoke()
      removeUnregisteredListener = null
    }

    OnNewIntent { intent ->
      captureTapFromIntent(intent)?.let(::emitTap)
    }

    Function("getDistributors") {
      val context = appContext.reactContext ?: return@Function emptyList<String>()
      UnifiedPushRegistration.getDistributors(context)
    }

    Function("getEndpoint") {
      val context = appContext.reactContext ?: return@Function null
      UnifiedPushState.getEndpoint(context)
    }

    AsyncFunction("register") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve(null)
        return@AsyncFunction
      }

      val distributors = UnifiedPushRegistration.getDistributors(context)
      val selected = UnifiedPushProtocol.selectPreferredDistributor(
        installed = distributors,
        saved = UnifiedPushState.getDistributor(context),
      )
      if (selected == null) {
        promise.resolve(null)
        return@AsyncFunction
      }

      UnifiedPushState.setDistributor(context, selected)
      val connectionToken = UnifiedPushState.getOrCreateConnectionToken(context)
      val cachedEndpoint = UnifiedPushState.getEndpoint(context)

      val settled = AtomicBoolean(false)
      val handler = Handler(Looper.getMainLooper())
      var removeWaiter: (() -> Unit)? = null

      val timeoutRunnable = Runnable {
        if (settled.compareAndSet(false, true)) {
          removeWaiter?.invoke()
          promise.resolve(UnifiedPushState.getEndpoint(context) ?: cachedEndpoint)
        }
      }

      removeWaiter = UnifiedPushState.addRegistrationWaiter { endpoint ->
        if (settled.compareAndSet(false, true)) {
          handler.removeCallbacks(timeoutRunnable)
          promise.resolve(endpoint ?: cachedEndpoint)
        }
      }

      handler.postDelayed(timeoutRunnable, REGISTRATION_TIMEOUT_MS)
      UnifiedPushRegistration.sendRegister(context, selected, connectionToken)
    }

    AsyncFunction("unregister") {
      val context = appContext.reactContext
      if (context != null) {
        val distributor = UnifiedPushState.getDistributor(context)
        val connectionToken = UnifiedPushState.getConnectionToken(context)
        if (!distributor.isNullOrEmpty() && !connectionToken.isNullOrEmpty()) {
          UnifiedPushRegistration.sendUnregister(context, distributor, connectionToken)
        }
        UnifiedPushState.clearRegistration(context)
      }
    }

    Function("getLastNotificationTap") {
      val tap = UnifiedPushState.taps.pending ?: return@Function null
      mapOf("id" to tap.id, "dataJson" to tap.dataJson)
    }

    Function("clearLastNotificationTap") { id: String ->
      UnifiedPushState.taps.acknowledge(id)
    }
  }

  @Synchronized
  private fun captureTapFromIntent(intent: Intent?): UnifiedPushTap? {
    intent ?: return null
    val tap = UnifiedPushState.taps.capture(
      intent.getStringExtra(UnifiedPushProtocol.EXTRA_TAP_ID),
      intent.getStringExtra(UnifiedPushProtocol.EXTRA_TAP_DATA_JSON),
    ) ?: return null
    // Transfer ownership to pending until JS acknowledges; resume must not replay the intent.
    intent.removeExtra(UnifiedPushProtocol.EXTRA_TAP_ID)
    intent.removeExtra(UnifiedPushProtocol.EXTRA_TAP_DATA_JSON)
    return tap
  }

  private fun emitTap(tap: UnifiedPushTap) {
    sendEvent("onNotificationTap", mapOf("id" to tap.id, "dataJson" to tap.dataJson))
  }

  companion object {
    private const val REGISTRATION_TIMEOUT_MS = 8_000L
  }
}
