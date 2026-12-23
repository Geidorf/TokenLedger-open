package com.jeidorf.tokenledger.mobile.coordinator

import com.jeidorf.tokenledger.mobile.DashboardDataSource
import com.jeidorf.tokenledger.mobile.DashboardErrorKind
import com.jeidorf.tokenledger.mobile.DashboardSessionState
import com.jeidorf.tokenledger.mobile.DashboardUiError
import com.jeidorf.tokenledger.mobile.MobileSession
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.RangeKey
import com.jeidorf.tokenledger.mobile.StatsData
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SessionSignInErrorTest {
    private class FailingSource(private val failure: Throwable) : DashboardDataSource {
        override val isConfigured: Boolean = true
        override suspend fun signIn(email: String, password: String): MobileSession = throw failure
        override suspend fun restoreSession(): MobileSession? = null
        override suspend fun clearSession() = Unit
        override suspend fun persistSession(session: MobileSession) = Unit
        override suspend fun fetchStats(
            session: MobileSession,
            range: RangeKey,
            machine: String
        ): Pair<MobileSession, StatsData> = error("unused")
    }

    private fun TestScope.signInErrors(failure: Throwable): List<DashboardUiError> {
        val coordinator = SessionCoordinator(FailingSource(failure), this)
        val errors = mutableListOf<DashboardUiError>()
        coordinator.signIn(
            email = "a@example.com",
            password = "secret",
            attemptGeneration = coordinator.sessionGeneration,
            sessionClearBarrier = Job().apply { complete() },
            barriers = emptyList(),
            onSuccess = { error("sign-in must fail") },
            onError = { errors += it }
        )
        runCurrent()
        assertEquals(DashboardSessionState.SignedOut, coordinator.sessionState.value)
        return errors
    }

    @Test
    fun offlineSignInShowsTheLocalizedNetworkMessage() = runTest {
        assertEquals(
            listOf<DashboardUiError>(
                DashboardUiError.Local(DashboardErrorKind.Network, R.string.dashboard_error_network)
            ),
            signInErrors(IOException("Unable to resolve host"))
        )
    }

    @Test
    fun serverRejectionKeepsItsOwnMessage() = runTest {
        assertEquals(
            listOf<DashboardUiError>(
                DashboardUiError.Remote(DashboardErrorKind.Unexpected, "邮箱或密码不正确")
            ),
            signInErrors(IllegalStateException("邮箱或密码不正确"))
        )
    }
}
