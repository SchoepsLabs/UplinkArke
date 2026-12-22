package com.trustedconfigurator.browser.usb

/** At most 256 outstanding 4 KiB chunks per port, even if the WebView freezes. */
class ReceiveWindow {
    @Volatile var sent = 0L
        private set
    @Volatile var overflow = false
        private set
    private var acknowledged = 0L

    @Synchronized
    fun reserve(): Boolean {
        if (sent - acknowledged >= 256) {
            overflow = true
            return false
        }
        sent++
        return true
    }

    @Synchronized
    fun acknowledge(sequence: Long) {
        if (sequence in (acknowledged + 1)..sent) acknowledged = sequence
    }
}
