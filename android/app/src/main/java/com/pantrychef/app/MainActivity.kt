package com.pantrychef.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pantry Chef as an Android app.
 *
 * The main view shows the Pantry Chef website, so the app always has its latest version. Links to
 * other sites (the recipe searches, a recipe's original page) open in a built-in browser laid over
 * it, with a "Save to Pantry Chef" button. The button runs the website's own recipe reader
 * (MyRecipes.extractorCode()) on the page being viewed, and hands what it read back to Pantry Chef
 * (window.PantryChefSave), which keeps it in My recipes.
 *
 * A recipe page can also be saved without tapping the button: share it to Pantry Chef from
 * another app (Chrome's Share menu), or paste its address into Pantry Chef's "Add from a web
 * address" box. The page opens in the built-in browser and is saved as soon as it has loaded.
 */
class MainActivity : Activity() {

    private lateinit var app: WebView
    private lateinit var browser: WebView
    private lateinit var browserPanel: LinearLayout
    private lateinit var browserTitle: TextView
    private lateinit var saveButton: Button

    /** The recipe reader, as code, read from the Pantry Chef website once it has loaded. */
    private var extractor: String? = null

    /** Save the page in the browser as soon as it has loaded (shared or pasted address). */
    private var autoSave = false

    /** An address shared to the app before Pantry Chef itself had loaded. */
    private var pendingShare: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        app = WebView(this)
        app.settings.javaScriptEnabled = true
        app.settings.domStorageEnabled = true
        app.settings.setSupportMultipleWindows(true)
        // Only the Pantry Chef pages get this bridge: it lets them open links in the app's browser.
        app.addJavascriptInterface(Bridge(), "PantryChefAndroid")
        app.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (isPantryChef(url)) return false
                openBrowser(url.toString())
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                view.evaluateJavascript("window.MyRecipes ? window.MyRecipes.extractorCode() : null") { result ->
                    if (result != null && result != "null") extractor = jsString(result)
                    pendingShare?.let { pendingShare = null; saveFromUrl(it) }
                }
            }
        }
        app.webChromeClient = object : WebChromeClient() {
            // A link that opens a new window (target="_blank") goes to the app's browser instead.
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val catcher = WebView(this@MainActivity)
                catcher.webViewClient = object : WebViewClient() {
                    private var done = false
                    private fun take(v: WebView, url: String) {
                        if (done) return
                        done = true
                        v.stopLoading()
                        openBrowser(url)
                    }
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        take(v, request.url.toString())
                        return true
                    }
                    override fun onPageStarted(v: WebView, url: String, favicon: android.graphics.Bitmap?) {
                        take(v, url)
                    }
                }
                (resultMsg.obj as WebView.WebViewTransport).webView = catcher
                resultMsg.sendToTarget()
                return true
            }
        }

        browser = WebView(this)
        browser.settings.javaScriptEnabled = true
        browser.settings.domStorageEnabled = true
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.scheme == "http" || url.scheme == "https") {
                    if (isPantryChef(url)) {
                        closeBrowser()
                        app.loadUrl(url.toString())
                        return true
                    }
                    return false
                }
                // mailto:, tel:, intent: and the like go to the phone's other apps.
                try { startActivity(Intent(Intent.ACTION_VIEW, url)) } catch (_: Exception) {}
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (!autoSave || !url.startsWith("http")) return
                autoSave = false
                // Give pages that add their recipe details with a script a moment to do so.
                view.postDelayed({ if (browserPanel.visibility == View.VISIBLE) saveRecipe(automatic = true) }, 1500)
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView, title: String?) {
                browserTitle.text = title ?: ""
            }
        }

        browserPanel = buildBrowserPanel()
        browserPanel.visibility = View.GONE

        val root = FrameLayout(this)
        root.addView(app, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        root.addView(browserPanel, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        // Android 15 and later draw apps edge to edge, under the status bar and the navigation
        // buttons. Keep the app clear of them, so the title bar and Save button can be tapped.
        root.setBackgroundColor(ACCENT)
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val keyboard = insets.getInsets(WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        setContentView(root)

        if (savedInstanceState != null) app.restoreState(savedInstanceState) else app.loadUrl(APP_URL)
        handleShare(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShare(intent)
    }

    /** A page shared from another app: its address is somewhere in the shared text. */
    private fun handleShare(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        val url = Regex("https?://\\S+").find(text)?.value?.trimEnd('.', ',', ')', '"', '\'') ?: run {
            Toast.makeText(this, "That didn't include a web address.", Toast.LENGTH_LONG).show()
            return
        }
        if (extractor == null) pendingShare = url else saveFromUrl(url)
    }

    /** Opens a recipe page in the built-in browser and saves it once it has loaded. */
    private fun saveFromUrl(url: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        autoSave = true
        Toast.makeText(this, "Opening the recipe to save it…", Toast.LENGTH_SHORT).show()
        openBrowser(url)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        app.saveState(outState)
    }

    /** The browser: a bar with the page title and Close, the page, and the Save button. */
    private fun buildBrowserPanel(): LinearLayout {
        val dp = resources.displayMetrics.density
        val panel = LinearLayout(this)
        panel.orientation = LinearLayout.VERTICAL
        panel.setBackgroundColor(Color.WHITE)

        val bar = LinearLayout(this)
        bar.orientation = LinearLayout.HORIZONTAL
        bar.gravity = Gravity.CENTER_VERTICAL
        bar.setBackgroundColor(ACCENT)
        bar.setPadding((12 * dp).toInt(), 0, 0, 0)
        browserTitle = TextView(this)
        browserTitle.setTextColor(Color.WHITE)
        browserTitle.textSize = 15f
        browserTitle.maxLines = 1
        browserTitle.ellipsize = android.text.TextUtils.TruncateAt.END
        bar.addView(browserTitle, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        val close = Button(this, null, android.R.attr.borderlessButtonStyle)
        close.text = "Close"
        close.setTextColor(Color.WHITE)
        close.setOnClickListener { closeBrowser() }
        bar.addView(close, LinearLayout.LayoutParams(WRAP_CONTENT, (48 * dp).toInt()))
        panel.addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, (48 * dp).toInt()))

        panel.addView(browser, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))

        saveButton = Button(this)
        saveButton.text = "Save to Pantry Chef"
        saveButton.setTypeface(saveButton.typeface, Typeface.BOLD)
        saveButton.setTextColor(Color.WHITE)
        saveButton.setBackgroundColor(ACCENT)
        saveButton.setOnClickListener { saveRecipe() }
        panel.addView(saveButton, LinearLayout.LayoutParams(MATCH_PARENT, (56 * dp).toInt()))
        return panel
    }

    private fun openBrowser(url: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        browserTitle.text = ""
        browser.loadUrl(url)
        browserPanel.visibility = View.VISIBLE
    }

    private fun closeBrowser() {
        autoSave = false
        browserPanel.visibility = View.GONE
        browser.loadUrl("about:blank")
    }

    /** Reads the recipe on the page in the browser and gives it to Pantry Chef. */
    private fun saveRecipe(automatic: Boolean = false) {
        val code = extractor
        if (code == null) {
            Toast.makeText(this, "Pantry Chef is still loading. Try again in a moment.", Toast.LENGTH_SHORT).show()
            return
        }
        browser.evaluateJavascript(code) { result ->
            val json = if (result == null || result == "null") "" else jsString(result)
            if (json.isEmpty()) {
                Toast.makeText(this,
                    if (automatic) "No recipe found on this page. If it's a list or a home page, open the recipe itself and tap Save."
                    else "No recipe found on this page.",
                    Toast.LENGTH_LONG).show()
                return@evaluateJavascript
            }
            // `result` is the JSON as a JavaScript string literal, so this passes it on unchanged.
            app.evaluateJavascript("window.PantryChefSave && window.PantryChefSave(JSON.parse($result))") { ok ->
                if (ok == "true") {
                    Toast.makeText(this, "Saved to My recipes", Toast.LENGTH_SHORT).show()
                    closeBrowser()
                } else {
                    // Pantry Chef answers with the reason (no ingredient list, storage full…).
                    val why = if (ok != null && ok.startsWith("\"")) jsString(ok) else ""
                    Toast.makeText(this, why.ifEmpty { "That recipe couldn't be saved." }, Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    @Deprecated("Back still comes here for this simple app")
    override fun onBackPressed() {
        when {
            browserPanel.visibility == View.VISIBLE && browser.canGoBack() -> browser.goBack()
            browserPanel.visibility == View.VISIBLE -> closeBrowser()
            app.canGoBack() -> app.goBack()
            else -> @Suppress("DEPRECATION") super.onBackPressed()
        }
    }

    /** Called from the Pantry Chef pages. */
    inner class Bridge {
        @JavascriptInterface
        fun openBrowser(url: String) {
            runOnUiThread { this@MainActivity.openBrowser(url) }
        }

        @JavascriptInterface
        fun saveFromUrl(url: String) {
            runOnUiThread { this@MainActivity.saveFromUrl(url) }
        }

        /** Backup: lets you choose where to save the file (Downloads, Google Drive…). */
        @JavascriptInterface
        fun saveFile(name: String, text: String) {
            runOnUiThread { this@MainActivity.saveFile(name, text) }
        }

        /** Backup: lets you choose a file to import; its text goes to window.PantryChefImportText. */
        @JavascriptInterface
        fun openFile() {
            runOnUiThread { this@MainActivity.openFile() }
        }
    }

    // ---- backup files ------------------------------------------------------------------

    private var pendingSave: String? = null

    private fun saveFile(name: String, text: String) {
        pendingSave = text
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/json"
            putExtra(Intent.EXTRA_TITLE, name.replace(Regex("[^A-Za-z0-9._-]"), "-").take(80))
        }
        try {
            @Suppress("DEPRECATION") startActivityForResult(intent, REQUEST_SAVE)
        } catch (_: Exception) {
            Toast.makeText(this, "This phone has no way to save files.", Toast.LENGTH_LONG).show()
        }
    }

    private fun openFile() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"   // a backup can arrive as .json or .txt, from Drive, email or Downloads
        }
        try {
            @Suppress("DEPRECATION") startActivityForResult(intent, REQUEST_OPEN)
        } catch (_: Exception) {
            Toast.makeText(this, "This phone has no way to choose files.", Toast.LENGTH_LONG).show()
        }
    }

    @Deprecated("Activity results still come here for this simple app")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) { pendingSave = null; return }
        when (requestCode) {
            REQUEST_SAVE -> {
                val text = pendingSave ?: return
                pendingSave = null
                try {
                    contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray(Charsets.UTF_8)) }
                    Toast.makeText(this, "Backup saved", Toast.LENGTH_SHORT).show()
                    app.evaluateJavascript("window.PantryChefFileSaved && window.PantryChefFileSaved(true)", null)
                } catch (_: Exception) {
                    Toast.makeText(this, "The backup couldn't be saved there. Try another place.", Toast.LENGTH_LONG).show()
                }
            }
            REQUEST_OPEN -> {
                try {
                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return
                    if (bytes.size > MAX_BACKUP) {
                        Toast.makeText(this, "That file is too big to be a Pantry Chef backup.", Toast.LENGTH_LONG).show()
                        return
                    }
                    val text = String(bytes, Charsets.UTF_8)
                    app.evaluateJavascript("window.PantryChefImportText && window.PantryChefImportText(${JSONObject.quote(text)})", null)
                } catch (_: Exception) {
                    Toast.makeText(this, "That file couldn't be opened.", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun isPantryChef(url: Uri): Boolean =
        url.host == APP_HOST && (url.path ?: "").startsWith(APP_PATH)

    /** A JavaScript string literal (as evaluateJavascript returns it) as plain text. */
    private fun jsString(literal: String): String =
        try { JSONArray("[$literal]").optString(0, "") } catch (_: Exception) { "" }

    companion object {
        private const val APP_HOST = "inobscurity.github.io"
        private const val APP_PATH = "/pantry_chef"
        private const val APP_URL = "https://$APP_HOST$APP_PATH/"
        private val ACCENT = Color.parseColor("#C2410C")
        private const val REQUEST_SAVE = 41
        private const val REQUEST_OPEN = 42
        private const val MAX_BACKUP = 20_000_000
    }
}
