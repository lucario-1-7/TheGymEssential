package com.thegymessential.app;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private float sentHeight = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        webView.getViewTreeObserver().addOnGlobalLayoutListener(() -> sendStatusBarHeight(webView, false));
        // A new page doesn't know the height yet.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                sendStatusBarHeight(view, true);
            }

            @Override
            public void onPageLoaded(WebView view) {
                sendStatusBarHeight(view, true);
            }
        });
    }

    // Tells the page how much of it the status bar covers, as --status-bar. On some phones
    // env(safe-area-inset-top) is too large, so this measures where the page really starts.
    private void sendStatusBarHeight(WebView webView, boolean newPage) {
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(webView);
        if (insets == null) return;
        int bar = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top;
        // Without a status bar the camera can still be in the way.
        if (bar == 0) bar = insets.getInsets(WindowInsetsCompat.Type.displayCutout()).top;
        int[] position = new int[2];
        webView.getLocationInWindow(position);
        float height = Math.max(0, bar - position[1]) / getResources().getDisplayMetrics().density;
        if (!newPage && height == sentHeight) return;
        sentHeight = height;
        webView.evaluateJavascript(
            String.format(Locale.US, "document.documentElement.style.setProperty('--status-bar', '%.2fpx')", height),
            null
        );
    }
}
