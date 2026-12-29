package dev.readalong.native_tts

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NarrationFocusTest {
    private fun playing() = NarrationFocus().apply {
        started()
        held = true
    }

    @Test
    fun playAfterAnotherAppTookTheAudioAsksForItBack() {
        val focus = playing()
        focus.lost()
        assertFalse(focus.reported(false))
        assertTrue(focus.reported(true))
    }

    @Test
    fun aStateSentBeforeTheAppHeardOfTheLossDoesNotTakeTheAudioBack() {
        val focus = playing()
        focus.lostForNow(true)
        assertFalse(focus.reported(true))
        assertTrue(focus.gained())
    }

    @Test
    fun resumesAfterAPromptFollowedByACall() {
        val focus = playing()
        focus.lostForNow(true)
        focus.reported(false)
        focus.lostForNow(false)
        assertTrue(focus.gained())
        assertFalse(focus.gained())
    }

    @Test
    fun staysPausedWhenTheUserPausedBeforeTheCall() {
        val focus = playing()
        focus.reported(false)
        focus.lostForNow(false)
        assertFalse(focus.gained())
    }

    @Test
    fun aPauseAfterResumingDuringTheLossIsKept() {
        val focus = playing()
        focus.lostForNow(true)
        focus.reported(false)
        assertTrue(focus.reported(true))
        focus.reported(false)
        assertFalse(focus.gained())
    }

    @Test
    fun anOrdinaryPauseAndPlayKeepsTheFocusItHas() {
        val focus = playing()
        assertFalse(focus.reported(false))
        assertFalse(focus.reported(true))
    }
}
