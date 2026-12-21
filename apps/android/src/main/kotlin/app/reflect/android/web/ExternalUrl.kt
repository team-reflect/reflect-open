package app.reflect.android.web

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

private val EXTERNAL_SCHEMES = setOf("http", "https", "mailto")

/** Opens an `http`, `https`, or `mailto` URL in another app. Returns whether an app opened it. */
internal fun openExternalUrl(context: Context, uri: Uri): Boolean {
    val normalized = uri.normalizeScheme()
    if (normalized.scheme !in EXTERNAL_SCHEMES) return false
    return try {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, normalized).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}
