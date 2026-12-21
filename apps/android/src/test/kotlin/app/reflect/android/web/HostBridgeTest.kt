package app.reflect.android.web

import app.reflect.android.NativeCore
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class HostBridgeTest {
    @Test
    fun decodesCall() {
        val frame =
            byteArrayOf(8, 0, 0, 0, 3, 0) +
                "a.b".toByteArray() +
                byteArrayOf(2, 0, 0, 0) +
                "{}body".toByteArray()
        val call = decodeCall(frame)
        assertEquals(8, call.id)
        assertEquals("a.b", call.command)
        assertArrayEquals("{}".toByteArray(), call.headers)
        assertArrayEquals("body".toByteArray(), call.body)
    }

    @Test
    fun encodesReply() {
        val reply = encodeReply(0x01020304, NativeCore.STATUS_BYTES, byteArrayOf(9))
        assertArrayEquals(byteArrayOf(4, 3, 2, 1, 1, 9), reply)
    }

    @Test
    fun encodesLargeReplyAsError() {
        val reply = encodeReply(0x01020304, NativeCore.STATUS_BYTES, ByteArray(MAX_FRAME_BYTES))
        assertArrayEquals(byteArrayOf(4, 3, 2, 1), reply.copyOf(4))
        assertEquals(NativeCore.STATUS_ERROR.toByte(), reply[4])
    }
}
