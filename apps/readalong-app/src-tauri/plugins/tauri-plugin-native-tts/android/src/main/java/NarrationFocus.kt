package dev.readalong.native_tts

// Whether the narration has the phone's audio, and whether losing it is what
// paused the book. Separate from the service so it can be tested on the JVM.
internal class NarrationFocus {
    var held = false
    private var resumeOnGain = false
    // The last state the app reported, not what the service paused by itself.
    private var reportedPlaying = false

    fun started() {
        reportedPlaying = true
        resumeOnGain = false
    }

    // Returns whether to play again: only if the loss interrupted the book.
    fun gained(): Boolean {
        held = true
        return resumeOnGain.also { resumeOnGain = false }
    }

    // A prompt or a call. A second loss (a prompt, then a call) finds the book
    // already paused and must not forget that it was playing.
    fun lostForNow(playing: Boolean) {
        held = false
        if (playing) resumeOnGain = true
    }

    fun lost() {
        held = false
        resumeOnGain = false
    }

    // The user paused or stopped, so nothing resumes by itself.
    fun forgetResume() {
        resumeOnGain = false
    }

    // Returns whether focus has to be asked for: the app went from paused to
    // playing without it. A "playing" with no pause before it was sent before
    // the app heard of the loss, and must not take the audio from a call.
    fun reported(playing: Boolean): Boolean {
        val resumed = playing && !reportedPlaying
        reportedPlaying = playing
        if (resumed) resumeOnGain = false
        return resumed && !held
    }
}
