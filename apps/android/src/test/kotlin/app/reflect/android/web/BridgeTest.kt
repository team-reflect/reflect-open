package app.reflect.android.web

import app.reflect.android.core.NativeCore
import java.nio.BufferUnderflowException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BridgeTest {
    private fun frame(id: Int, command: String, headers: String, body: String): ByteArray {
        val name = command.toByteArray()
        val head = headers.toByteArray()
        val tail = body.toByteArray()
        return ByteBuffer.allocate(4 + 2 + name.size + 4 + head.size + tail.size)
            .order(ByteOrder.LITTLE_ENDIAN)
            .putInt(id)
            .putShort(name.size.toShort())
            .put(name)
            .putInt(head.size)
            .put(head)
            .put(tail)
            .array()
    }

    @Test
    fun decodesJsonCommand() {
        val call = decodeCall(frame(7, "note_read", "", """{"path":"a.md"}"""))
        assertEquals(7, call.id)
        assertEquals("note_read", call.command)
        assertArrayEquals("""{"path":"a.md"}""".toByteArray(), call.args)
        assertNull(call.headers)
        assertNull(call.body)
    }

    @Test
    fun decodesBinaryCommand() {
        val call = decodeCall(frame(8, "host.http_start", "{}", "body"))
        assertNull(call.args)
        assertArrayEquals("{}".toByteArray(), call.headers)
        assertArrayEquals("body".toByteArray(), call.body)
    }

    @Test(expected = BufferUnderflowException::class)
    fun refusesHeadersLongerThanFrame() {
        val bytes = frame(9, "x", "{}", "")
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).putInt(4 + 2 + 1, 100)
        decodeCall(bytes)
    }

    @Test
    fun encodesReply() {
        val reply = encodeReply(0x01020304, NativeCore.STATUS_BYTES, byteArrayOf(9))
        assertArrayEquals(byteArrayOf(4, 3, 2, 1, 1, 9), reply)
    }

    @Test
    fun encodesLargeReplyAsError() {
        val reply = encodeReply(1, NativeCore.STATUS_BYTES, ByteArray(MAX_FRAME_BYTES))
        assertEquals(NativeCore.STATUS_ERROR.toByte(), reply[4])
        assertEquals(
            """{"kind":"io","message":"The reply is larger than 16 MiB."}""",
            reply.copyOfRange(5, reply.size).decodeToString(),
        )
    }
}
