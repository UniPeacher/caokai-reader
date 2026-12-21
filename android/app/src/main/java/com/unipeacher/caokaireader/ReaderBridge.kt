package com.unipeacher.caokaireader

import android.graphics.Color
import android.webkit.JavascriptInterface

class ReaderBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun onThemeChanged(theme: String?, bgHex: String?) {
        val fallbackHex = when (theme?.lowercase()) {
            "dark" -> "#14110F"
            "sepia" -> "#EBE1CB"
            "jade" -> "#E5ECE4"
            "light" -> "#F5EFE4"
            else -> null
        }
        val color = parseColorSafe(bgHex) ?: parseColorSafe(fallbackHex) ?: return
        val isDark = if (theme.equals("dark", ignoreCase = true)) {
            true
        } else {
            isDarkColor(color)
        }
        activity.applySystemBarTheme(color, isDark)
    }

    @JavascriptInterface
    fun setKeepScreenOn(enabled: Boolean) {
        activity.setScreenKeepAwake(enabled)
    }

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun isOfflineApp(): Boolean = true

    private fun parseColorSafe(hex: String?): Int? {
        if (hex.isNullOrBlank()) return null
        return try {
            Color.parseColor(hex.trim())
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun isDarkColor(color: Int): Boolean {
        val r = Color.red(color) / 255.0
        val g = Color.green(color) / 255.0
        val b = Color.blue(color) / 255.0
        val luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
        return luminance < 0.5
    }
}
