package com.jeidorf.tokenledger.mobile

import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

/**
 * Process-wide request identities keep cache writes ordered even when an old ViewModel outlives a
 * replacement. A new process gets a new writer ID, so reset counters never compare against an
 * identity from a previous process lifetime.
 */
internal object DashboardRequestIdentity {
    val writerId: String = UUID.randomUUID().toString()
    private val requestCounter = AtomicLong(0L)
    private val sessionGenerationCounter = AtomicLong(0L)

    fun nextId(): Long = requestCounter.incrementAndGet()

    fun nextSessionGeneration(): Long = sessionGenerationCounter.incrementAndGet()
}
