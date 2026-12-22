package com.trustedconfigurator.browser

import com.trustedconfigurator.browser.files.StagedSave
import com.trustedconfigurator.browser.usb.ReceiveWindow
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.IOException

class ReliabilityTest {
    @get:Rule val temp = TemporaryFolder()

    @Test fun stagedBytesArePrivateUntilCommit() {
        val out = ByteArrayOutputStream()
        StagedSave(temp.root).use { it.append(byteArrayOf(9)) }
        val data = ByteArray(150000) { it.toByte() }
        StagedSave(temp.root).use { stage ->
            stage.append(data)
            stage.append(data)
            assertEquals(0, out.size())
            assertEquals(300000L, stage.commit { out })
        }
        assertArrayEquals(data + data, out.toByteArray())
        assertEquals(0, temp.root.listFiles()!!.size)
    }

    @Test fun destinationFailuresPropagateAndReleaseResources() {
        for (step in listOf("flush", "close", "write")) {
            var closed = false
            val out = object : ByteArrayOutputStream() {
                override fun write(bytes: ByteArray, off: Int, len: Int) {
                    if (step == "write") throw IOException(step)
                }
                override fun flush() { if (step == "flush") throw IOException(step) }
                override fun close() {
                    closed = true
                    if (step == "close") throw IOException(step)
                }
            }
            val failure = assertThrows(IOException::class.java) {
                StagedSave(temp.root).use {
                    it.append(byteArrayOf(1))
                    it.commit { out }
                }
            }
            assertEquals(step, failure.message)
            assertTrue(closed)
            assertEquals(0, temp.root.listFiles()!!.size)
        }
    }

    @Test fun boundedWindowIgnoresOldAndFutureAcknowledgements() {
        val window = ReceiveWindow()
        repeat(256) { assertTrue(window.reserve()) }
        window.acknowledge(32)
        window.acknowledge(12)
        window.acknowledge(999)
        repeat(32) { assertTrue(window.reserve()) }
        assertFalse(window.reserve())
        assertTrue(window.overflow)
    }
}
