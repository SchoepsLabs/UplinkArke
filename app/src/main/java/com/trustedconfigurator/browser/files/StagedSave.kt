package com.trustedconfigurator.browser.files

import java.io.Closeable
import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile

/** Android keeps an unlinked temporary file alive until its descriptor closes. */
internal class StagedSave(cache: File) : Closeable {
    private val file = File.createTempFile("export-", ".tmp", cache)
    private val data = RandomAccessFile(file, "rw").also { file.delete() }

    fun append(bytes: ByteArray) = data.write(bytes)

    fun commit(destination: () -> OutputStream): Long {
        data.seek(0)
        val buffer = ByteArray(64 * 1024)
        destination().use { out ->
            while (true) {
                val n = data.read(buffer)
                if (n < 0) break
                out.write(buffer, 0, n)
            }
            out.flush()
        }
        return data.length()
    }

    override fun close() {
        try { data.close() } finally { file.delete() }
    }
}
