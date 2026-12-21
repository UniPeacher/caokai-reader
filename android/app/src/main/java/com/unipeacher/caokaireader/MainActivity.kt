package com.unipeacher.caokaireader

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.util.ArrayDeque
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

private const val ASSET_HOST = "appassets.androidplatform.net"
private const val ASSET_ORIGIN = "https://appassets.androidplatform.net"
private const val LOCAL_ENTRY_URL = "$ASSET_ORIGIN/assets/www/index.html"

class MainActivity : AppCompatActivity() {

    private data class ExternalEpubImport(val url: String, val filename: String)

    /** Corrects MIME types returned by older and vendor WebView asset providers. */
    private class MimeCorrectingAssetsPathHandler(context: Context) : WebViewAssetLoader.PathHandler {
        private val delegate = WebViewAssetLoader.AssetsPathHandler(context)

        override fun handle(path: String): WebResourceResponse? {
            val response = delegate.handle(path) ?: return null
            val extension = path.substringBefore('?').substringAfterLast('.').lowercase(Locale.US)
            mimeTypes[extension]?.let { mime ->
                response.mimeType = mime
                response.encoding = if (isTextMime(mime)) "utf-8" else null
            }

            val headers = LinkedHashMap<String, String>()
            response.responseHeaders?.forEach { (key, value) -> headers[key] = value }
            headers["Access-Control-Allow-Origin"] = ASSET_ORIGIN
            response.responseHeaders = headers
            return response
        }

        private fun isTextMime(mime: String): Boolean = mime == "application/javascript" ||
            mime == "text/css" || mime == "text/html" || mime == "application/json"

        companion object {
            private val mimeTypes = mapOf(
                "js" to "application/javascript",
                "mjs" to "application/javascript",
                "css" to "text/css",
                "html" to "text/html",
                "htm" to "text/html",
                "json" to "application/json",
                "webmanifest" to "application/json",
                "woff2" to "font/woff2",
                "woff" to "font/woff",
                "ttf" to "font/ttf",
                "otf" to "font/otf",
                "svg" to "image/svg+xml",
                "png" to "image/png",
                "webp" to "image/webp",
                "jpg" to "image/jpeg",
                "jpeg" to "image/jpeg",
                "epub" to "application/epub+zip"
            )
        }
    }

    /** Streams an imported EPUB directly from its content or file URI. */
    private class ExternalEpubPathHandler(
        private val contentResolver: ContentResolver,
        private val uriByToken: ConcurrentHashMap<String, Uri>
    ) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse {
            val token = path.substringBefore('?').substringAfterLast('/')
            val uri = uriByToken[token] ?: return notFoundResponse()
            val rawStream = try {
                if (uri.scheme.equals("file", ignoreCase = true) && !uri.path.isNullOrBlank()) {
                    FileInputStream(File(uri.path!!))
                } else {
                    contentResolver.openInputStream(uri)
                }
            } catch (_: Exception) {
                null
            } ?: return notFoundResponse()

            val stream = object : java.io.FilterInputStream(rawStream) {
                override fun close() {
                    try {
                        super.close()
                    } finally {
                        uriByToken.remove(token)
                    }
                }
            }

            return WebResourceResponse(
                "application/epub+zip",
                null,
                200,
                "OK",
                mapOf("Access-Control-Allow-Origin" to ASSET_ORIGIN),
                stream
            )
        }

        private fun notFoundResponse(): WebResourceResponse = WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            mapOf("Access-Control-Allow-Origin" to ASSET_ORIGIN),
            ByteArrayInputStream(ByteArray(0))
        )
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var errorView: LinearLayout
    private lateinit var errorDetail: TextView

    private val externalEpubUris = ConcurrentHashMap<String, Uri>()
    private lateinit var assetLoader: WebViewAssetLoader
    private val pendingExternalEpubs = ArrayDeque<ExternalEpubImport>()
    private var pageReady = false
    private var mainFrameFailed = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var lastBackPressTime = 0L
    private var backCheckInFlight = false
    private val mainHandler = Handler(Looper.getMainLooper())

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val uris: Array<Uri>? = when {
            result.resultCode != Activity.RESULT_OK -> null
            result.data?.data != null -> arrayOf(result.data!!.data!!)
            result.data?.clipData != null -> {
                val clip = result.data!!.clipData!!
                Array(clip.itemCount) { clip.getItemAt(it).uri }
            }
            else -> null
        }
        callback.onReceiveValue(uris)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        supportActionBar?.hide()
        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        errorView = findViewById(R.id.errorView)
        errorDetail = findViewById(R.id.errorDetail)
        findViewById<TextView>(R.id.btnRetry).setOnClickListener { reloadReader() }

        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        applySystemBarTheme(getColor(R.color.window_background), isNight)

        // Android 15 (targetSdk 35) enforces edge-to-edge. Consume the safe area here
        // so the WebView does not apply the same inset a second time.
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        setupAssetLoader()
        setupWebView()
        setupBackNavigation()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            prepareExternalEpub(intent)?.let { pendingExternalEpubs.addLast(it) }
            webView.loadUrl(LOCAL_ENTRY_URL)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val imported = prepareExternalEpub(intent) ?: return
        pendingExternalEpubs.addLast(imported)
        if (pageReady) {
            deliverPendingExternalEpub()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    @Suppress("DEPRECATION")
    fun applySystemBarTheme(bgColor: Int, isDark: Boolean) {
        runOnUiThread {
            window.statusBarColor = bgColor
            window.navigationBarColor = bgColor
            rootContainer.setBackgroundColor(bgColor)
            WindowInsetsControllerCompat(window, window.decorView).apply {
                isAppearanceLightStatusBars = !isDark
                isAppearanceLightNavigationBars = !isDark
            }
        }
    }

    fun setScreenKeepAwake(enabled: Boolean) {
        runOnUiThread {
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    private fun setupAssetLoader() {
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(ASSET_HOST)
            .addPathHandler("/assets/", MimeCorrectingAssetsPathHandler(this))
            .addPathHandler(
                "/external-epub/",
                ExternalEpubPathHandler(contentResolver, externalEpubUris)
            )
            .build()
    }

    private fun reloadReader() {
        errorView.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.reload()
    }

    private fun showError(detail: String?) {
        webView.visibility = View.INVISIBLE
        errorView.visibility = View.VISIBLE
        if (detail.isNullOrBlank()) {
            errorDetail.visibility = View.GONE
        } else {
            errorDetail.text = detail
            errorDetail.visibility = View.VISIBLE
        }
    }

    private fun hideError() {
        errorView.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            textZoom = 100
            setSupportZoom(false)
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString CaoKaiReaderOffline/${BuildConfig.VERSION_NAME}"
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)
        }

        webView.setBackgroundColor(Color.TRANSPARENT)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.addJavascriptInterface(ReaderBridge(this), "AndroidReader")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(
                view: WebView?,
                url: String?,
                favicon: android.graphics.Bitmap?
            ) {
                super.onPageStarted(view, url, favicon)
                pageReady = false
                mainFrameFailed = false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageReady = true
                if (!mainFrameFailed) hideError()
                injectThemeObserver(view)
                deliverPendingExternalEpub()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    mainFrameFailed = true
                    showError(error?.description?.toString())
                }
            }

            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = interceptRequest(request.url)

            @Suppress("DEPRECATION")
            override fun shouldInterceptRequest(view: WebView, url: String): WebResourceResponse? =
                interceptRequest(Uri.parse(url))

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                if (uri.scheme.equals("https", ignoreCase = true) &&
                    uri.host.equals(ASSET_HOST, ignoreCase = true)
                ) {
                    return false
                }

                when (uri.scheme?.lowercase(Locale.US)) {
                    "http", "https", "mailto" -> openExternal(uri)
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                progressBar.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
            }

            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val acceptTypes = params?.acceptTypes
                    ?.flatMap { it.split(",") }
                    ?.map { it.trim() }
                    ?.filter { it.isNotEmpty() }
                    .orEmpty()
                val allowMultiple = params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                val needsWildcard = acceptTypes.isEmpty() || acceptTypes.any { type ->
                    type.startsWith(".") || type == "*/*" || type.contains("epub", true) ||
                        type.contains("ttf", true) || type.contains("otf", true) ||
                        type.contains("woff", true)
                }

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                    if (needsWildcard) {
                        type = "*/*"
                    } else {
                        val resolvedMimes = acceptTypes.mapNotNull { type ->
                            if (type.contains("/")) {
                                type
                            } else {
                                MimeTypeMap.getSingleton().getMimeTypeFromExtension(
                                    type.removePrefix(".").lowercase(Locale.US)
                                )
                            }
                        }.distinct()
                        when (resolvedMimes.size) {
                            0 -> type = "*/*"
                            1 -> type = resolvedMimes.first()
                            else -> {
                                type = "*/*"
                                putExtra(Intent.EXTRA_MIME_TYPES, resolvedMimes.toTypedArray())
                            }
                        }
                    }
                }

                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = null
                    false
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: android.os.Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val popup = WebView(this@MainActivity)
                @SuppressLint("SetJavaScriptEnabled")
                popup.settings.javaScriptEnabled = true
                transport.webView = popup
                resultMsg.sendToTarget()

                var handled = false
                fun dispatch(targetUrl: String?) {
                    if (handled || targetUrl.isNullOrBlank() || targetUrl.startsWith("about:")) return
                    handled = true
                    val uri = Uri.parse(targetUrl)
                    if (uri.scheme.equals("https", ignoreCase = true) &&
                        uri.host.equals(ASSET_HOST, ignoreCase = true)
                    ) {
                        webView.loadUrl(targetUrl)
                    } else {
                        openExternal(uri)
                    }
                    popup.post { popup.destroy() }
                }

                popup.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        v: WebView,
                        request: WebResourceRequest
                    ): Boolean {
                        dispatch(request.url.toString())
                        return true
                    }

                    override fun onPageStarted(
                        v: WebView?,
                        url: String?,
                        favicon: android.graphics.Bitmap?
                    ) {
                        dispatch(url)
                    }
                }
                return true
            }
        }
    }

    private fun interceptRequest(uri: Uri): WebResourceResponse? {
        val scheme = uri.scheme?.lowercase(Locale.US)
        if (scheme != "http" && scheme != "https") {
            return null
        }
        return if (uri.host.equals(ASSET_HOST, ignoreCase = true)) {
            assetLoader.shouldInterceptRequest(uri)
        } else {
            forbiddenResponse()
        }
    }

    private fun forbiddenResponse(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "utf-8",
        403,
        "Forbidden",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0))
    )

    private fun prepareExternalEpub(intent: Intent?): ExternalEpubImport? {
        val uri = extractExternalUri(intent) ?: return null
        val scheme = uri.scheme?.lowercase(Locale.US)
        if (scheme != "content" && scheme != "file") return null

        val token = "${UUID.randomUUID()}.epub"
        externalEpubUris[token] = uri
        val url = "$ASSET_ORIGIN/external-epub/$token"
        return ExternalEpubImport(url, queryDisplayName(uri))
    }

    private fun extractExternalUri(intent: Intent?): Uri? {
        if (intent == null) return null
        return when (intent.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> {
                @Suppress("DEPRECATION")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
            }
            else -> null
        }
    }

    private fun queryDisplayName(uri: Uri): String {
        val name = try {
            contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME))
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
        return name?.takeIf { it.isNotBlank() } ?: "imported.epub"
    }

    private fun deliverPendingExternalEpub() {
        while (pendingExternalEpubs.isNotEmpty()) {
            val imported = pendingExternalEpubs.removeFirst()
            val jsonUrl = JSONObject.quote(imported.url)
            val jsonFilename = JSONObject.quote(imported.filename)
            val js = """
                (function() {
                  var item = { url: $jsonUrl, filename: $jsonFilename };
                  if (typeof window.__caokaiImportExternalEpub === 'function') {
                    window.__caokaiImportExternalEpub(item.url, item.filename);
                  } else {
                    window.__caokaiPendingExternalEpub = window.__caokaiPendingExternalEpub || [];
                    window.__caokaiPendingExternalEpub.push(item);
                    window.dispatchEvent(new CustomEvent('caokai-external-epub', { detail: item }));
                  }
                })();
            """.trimIndent()
            webView.evaluateJavascript(js, null)
        }
    }

    private fun injectThemeObserver(view: WebView?) {
        val js = """
            (function() {
              if (!window.AndroidReader || !window.AndroidReader.onThemeChanged) return;
              function rgbToHex(rgb) {
                if (!rgb) return '';
                if (rgb.charAt(0) === '#') return rgb;
                var m = rgb.match(/\d+/g);
                if (!m || m.length < 3) return '';
                var hex = function(n) {
                  var s = parseInt(n, 10).toString(16);
                  return s.length === 1 ? '0' + s : s;
                };
                return '#' + hex(m[0]) + hex(m[1]) + hex(m[2]);
              }
              function sync() {
                try {
                  var root = document.documentElement;
                  var theme = root.getAttribute('data-theme') || '';
                  var bg = getComputedStyle(root).backgroundColor ||
                    getComputedStyle(document.body).backgroundColor;
                  window.AndroidReader.onThemeChanged(theme, rgbToHex(bg));
                } catch (e) {}
              }
              sync();
              if (!window.__ckThemeObserver) {
                window.__ckThemeObserver = new MutationObserver(sync);
                window.__ckThemeObserver.observe(document.documentElement, {
                  attributes: true,
                  attributeFilter: ['data-theme', 'style']
                });
              }
            })();
        """.trimIndent()
        view?.evaluateJavascript(js, null)
    }

    private fun openExternal(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "无法打开链接：${uri.scheme}", Toast.LENGTH_SHORT).show()
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (errorView.visibility == View.VISIBLE) {
                    confirmExit()
                    return
                }
                if (backCheckInFlight) return
                backCheckInFlight = true

                val fallback = Runnable {
                    if (backCheckInFlight) {
                        backCheckInFlight = false
                        handleBackNative()
                    }
                }
                mainHandler.postDelayed(fallback, 700)

                val probeJs = """
                    (function() {
                      try {
                        if (typeof window.closeActiveOverlay === 'function' &&
                            window.closeActiveOverlay()) {
                          return true;
                        }
                        var dlg = document.querySelector('dialog[open]');
                        if (dlg && typeof dlg.close === 'function') {
                          dlg.close();
                          return true;
                        }
                        return false;
                      } catch (e) {
                        return false;
                      }
                    })();
                """.trimIndent()

                webView.evaluateJavascript(probeJs) { result ->
                    mainHandler.removeCallbacks(fallback)
                    if (!backCheckInFlight) return@evaluateJavascript
                    backCheckInFlight = false
                    val handled = result?.trim()?.equals("true", ignoreCase = true) == true
                    if (!handled) handleBackNative()
                }
            }
        })
    }

    private fun handleBackNative() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            confirmExit()
        }
    }

    private fun confirmExit() {
        val now = System.currentTimeMillis()
        if (now - lastBackPressTime < 2000) {
            finish()
        } else {
            lastBackPressTime = now
            Toast.makeText(this, R.string.exit_confirm, Toast.LENGTH_SHORT).show()
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        externalEpubUris.clear()
        pendingExternalEpubs.clear()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }
}
