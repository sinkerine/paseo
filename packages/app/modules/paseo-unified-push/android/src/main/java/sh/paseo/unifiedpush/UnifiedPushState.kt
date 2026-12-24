package sh.paseo.unifiedpush

import android.content.Context
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

internal object UnifiedPushState {
  private const val PREFS_NAME = "paseo_unified_push"
  private const val KEY_CONNECTION_TOKEN = "connection_token"
  private const val KEY_DISTRIBUTOR = "distributor_package"
  private const val KEY_ENDPOINT = "endpoint_url"

  private val registrationWaiters = CopyOnWriteArrayList<(String?) -> Unit>()
  private val endpointListeners = CopyOnWriteArrayList<(String) -> Unit>()
  private val unregisteredListeners = CopyOnWriteArrayList<() -> Unit>()
  val taps = UnifiedPushTaps()

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  @Synchronized
  fun getOrCreateConnectionToken(context: Context): String {
    val sp = prefs(context)
    val existing = sp.getString(KEY_CONNECTION_TOKEN, null)?.trim()
    if (!existing.isNullOrEmpty()) return existing
    val created = UUID.randomUUID().toString()
    sp.edit().putString(KEY_CONNECTION_TOKEN, created).apply()
    return created
  }

  fun getConnectionToken(context: Context): String? =
    prefs(context).getString(KEY_CONNECTION_TOKEN, null)?.trim()?.takeIf { it.isNotEmpty() }

  fun getDistributor(context: Context): String? =
    prefs(context).getString(KEY_DISTRIBUTOR, null)?.trim()?.takeIf { it.isNotEmpty() }

  fun setDistributor(context: Context, distributorPackage: String?) {
    val editor = prefs(context).edit()
    if (distributorPackage.isNullOrBlank()) {
      editor.remove(KEY_DISTRIBUTOR)
    } else {
      editor.putString(KEY_DISTRIBUTOR, distributorPackage.trim())
    }
    editor.apply()
  }

  fun getEndpoint(context: Context): String? =
    UnifiedPushProtocol.normalizeUnifiedPushEndpoint(prefs(context).getString(KEY_ENDPOINT, null))

  fun setEndpoint(context: Context, endpoint: String?) {
    val normalized = UnifiedPushProtocol.normalizeUnifiedPushEndpoint(endpoint)
    val editor = prefs(context).edit()
    if (normalized == null) {
      editor.remove(KEY_ENDPOINT)
    } else {
      editor.putString(KEY_ENDPOINT, normalized)
    }
    editor.apply()
  }

  fun clearRegistration(context: Context) {
    prefs(context).edit().remove(KEY_ENDPOINT).remove(KEY_DISTRIBUTOR).apply()
  }

  fun addRegistrationWaiter(waiter: (String?) -> Unit): () -> Unit {
    registrationWaiters.add(waiter)
    return { registrationWaiters.remove(waiter) }
  }

  fun resolveRegistrationWaiters(endpoint: String?) {
    val snapshot = registrationWaiters.toList()
    registrationWaiters.clear()
    for (waiter in snapshot) {
      waiter(endpoint)
    }
  }

  fun addEndpointListener(listener: (String) -> Unit): () -> Unit {
    endpointListeners.add(listener)
    return { endpointListeners.remove(listener) }
  }

  fun notifyEndpointChanged(endpoint: String) {
    for (listener in endpointListeners) {
      listener(endpoint)
    }
  }

  fun addUnregisteredListener(listener: () -> Unit): () -> Unit {
    unregisteredListeners.add(listener)
    return { unregisteredListeners.remove(listener) }
  }

  fun notifyUnregistered() {
    for (listener in unregisteredListeners) {
      listener()
    }
  }
}
