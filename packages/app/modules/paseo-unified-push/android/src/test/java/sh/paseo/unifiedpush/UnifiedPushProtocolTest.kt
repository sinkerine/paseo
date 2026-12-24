package sh.paseo.unifiedpush

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UnifiedPushProtocolTest {
  @Test
  fun retainsTapAcrossListenerGapUntilAcknowledgedAndAcceptsNextLaunch() {
    val taps = UnifiedPushTaps()
    val data = """{"serverId":"host","agentId":"agent"}"""
    taps.capture("one", data)
    assertNull(taps.capture(null, null))
    assertEquals(UnifiedPushTap("one", data), taps.pending)
    taps.acknowledge("one")
    assertNull(taps.pending)
    val next = """{"serverId":"host","agentId":"second"}"""
    assertEquals(UnifiedPushTap("two", next), taps.capture("two", next))
    taps.acknowledge("one")
    assertEquals(next, taps.pending?.dataJson)
  }

  @Test
  fun selectPreferredDistributorPrefersSavedWhenInstalled() {
    val selected = UnifiedPushProtocol.selectPreferredDistributor(
      installed = listOf("io.heckel.ntfy", "org.example.push"),
      saved = "org.example.push",
    )
    assertEquals("org.example.push", selected)
  }

  @Test
  fun selectPreferredDistributorPrefersNtfyOverOthersWhenUnsetOrRemoved() {
    assertEquals(
      "io.heckel.ntfy",
      UnifiedPushProtocol.selectPreferredDistributor(
        installed = listOf("org.example.push", "io.heckel.ntfy"),
        saved = null,
      ),
    )
    assertEquals(
      "io.heckel.ntfy",
      UnifiedPushProtocol.selectPreferredDistributor(
        installed = listOf("org.example.push", "io.heckel.ntfy"),
        saved = "org.removed.distributor",
      ),
    )
  }

  @Test
  fun selectPreferredDistributorFallsBackToFirstInstalledOrNull() {
    assertEquals(
      "org.example.push",
      UnifiedPushProtocol.selectPreferredDistributor(
        installed = listOf("org.example.push", "org.other.push"),
        saved = null,
      ),
    )
    assertNull(
      UnifiedPushProtocol.selectPreferredDistributor(
        installed = emptyList(),
        saved = "io.heckel.ntfy",
      ),
    )
  }

  @Test
  fun normalizeUnifiedPushEndpointAcceptsHttpAndHttpsOnly() {
    assertEquals(
      "https://ntfy.sh/upAbc123?up=1",
      UnifiedPushProtocol.normalizeUnifiedPushEndpoint("  https://ntfy.sh/upAbc123?up=1  "),
    )
    assertEquals(
      "http://ntfy.local:8080/upAbc123?up=1",
      UnifiedPushProtocol.normalizeUnifiedPushEndpoint("http://ntfy.local:8080/upAbc123?up=1"),
    )
    assertNull(UnifiedPushProtocol.normalizeUnifiedPushEndpoint("ExponentPushToken[abc]"))
    assertNull(UnifiedPushProtocol.normalizeUnifiedPushEndpoint(""))
    assertNull(UnifiedPushProtocol.normalizeUnifiedPushEndpoint(null))
  }
}
