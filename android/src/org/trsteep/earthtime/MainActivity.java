package org.trsteep.earthtime;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.*;
import android.graphics.Color;
import java.io.*;
import java.util.*;

public final class MainActivity extends Activity {
    private WebView web;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(5,11,19));
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(Color.rgb(5,11,19));
        root.addView(web, new android.widget.FrameLayout.LayoutParams(-1,-1));
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setSupportZoom(false);
        web.getSettings().setBuiltInZoomControls(false);
        web.getSettings().setDisplayZoomControls(false);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public String timezone() { return java.util.TimeZone.getDefault().getID(); }
            @JavascriptInterface public int utcOffsetSeconds() { return java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 1000; }
            @JavascriptInterface public void keepAwake(boolean enabled) { runOnUiThread(() -> {
                if(enabled) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }); }
            @JavascriptInterface public void fullscreen(boolean enabled) { runOnUiThread(() -> {
                getWindow().getDecorView().setSystemUiVisibility(enabled ? 5894 : 0);
            }); }
        }, "EarthTimeAndroid");
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMediaPlaybackRequiresUserGesture(true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                android.util.Log.println(message.messageLevel()==ConsoleMessage.MessageLevel.ERROR ? android.util.Log.ERROR : android.util.Log.INFO, "EarthTimeWeb", message.message());
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                android.net.Uri url=request.getUrl();
                String path=url.getPath();
                // Reloads must reach the bundled document. Cancelling after
                // beforeunload otherwise leaves a disposed globe on screen.
                boolean localDocument="https".equals(url.getScheme()) && "app.earthtime.local".equals(url.getHost())
                    && (url.getPort()==-1 || url.getPort()==443) && ("/".equals(path) || "/index.html".equals(path));
                return !localDocument;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String path = request.getUrl().getPath();
                if (!"app.earthtime.local".equals(request.getUrl().getHost()) || path == null || path.contains("..")) return missing();
                if (path.equals("/")) path = "/index.html";
                String mime = path.endsWith(".js") ? "application/javascript" : path.endsWith(".wasm") ? "application/wasm" : path.endsWith(".css") ? "text/css" : path.endsWith(".html") ? "text/html" : path.endsWith(".png") ? "image/png" : path.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream";
                // aapt transparently unpacks .gz assets and removes their suffix.
                if (path.endsWith(".gz")) path = path.substring(0, path.length()-3);
                try { return new WebResourceResponse(mime, "UTF-8", getAssets().open("web" + path)); }
                catch (IOException e) { return missing(); }
            }
            private WebResourceResponse missing() { return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0])); }
        });
        web.loadUrl("https://app.earthtime.local/");
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
        }
    }
    @Override public void onBackPressed() { web.evaluateJavascript("window.earthTimeBack && window.earthTimeBack()", result -> { if (!"true".equals(result)) finish(); }); }
    @Override protected void onPause() { super.onPause(); web.onPause(); web.pauseTimers(); }
    @Override protected void onResume() { super.onResume(); if (web != null) { web.onResume(); web.resumeTimers(); } }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
