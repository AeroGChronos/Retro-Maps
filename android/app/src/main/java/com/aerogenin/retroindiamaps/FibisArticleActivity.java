package com.aerogenin.retroindiamaps;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/**
 * v22: separate, isolated in-app viewer for original FIBIwiki article pages (2.0.0-beta.2, MIT).
 * It is its own Activity with its own plain WebView: no Capacitor bridge, no JavaScript interfaces,
 * no file or content access. Only https pages on FIBIS hosts load here; any other link is handed to
 * the external browser. The main app WebView is not changed.
 */
public class FibisArticleActivity extends Activity {

    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";

    private WebView web;
    private TextView titleView;

    /** Only https://wiki.fibis.org/... (and fibis.org / www.fibis.org) may load inside this viewer. */
    static boolean isFibisUrl(String u) {
        if (u == null || u.length() > 2000) return false;
        try {
            Uri uri = Uri.parse(u);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getUserInfo() != null) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String host = uri.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            return host.equals("wiki.fibis.org") || host.equals("fibis.org") || host.equals("www.fibis.org");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isWebLink(Uri uri) {
        String s = uri.getScheme();
        return s != null && (s.equalsIgnoreCase("https") || s.equalsIgnoreCase("http"));
    }

    private void openExternally(Uri uri) {
        if (!isWebLink(uri)) return; // never hand other schemes (intent:, file:, javascript:) to the system
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No browser app found to open this link", Toast.LENGTH_SHORT).show();
        }
    }

    private Button barButton(String text) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTextSize(15);
        return b;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String url = getIntent() != null ? getIntent().getStringExtra(EXTRA_URL) : null;
        if (!isFibisUrl(url)) { finish(); return; }
        String title = getIntent().getStringExtra(EXTRA_TITLE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        root.setFitsSystemWindows(true);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#0b6fb8"));
        Button back = barButton("\u2039 Back");
        back.setOnClickListener(v -> goBack());
        titleView = new TextView(this);
        titleView.setText(title != null && !title.isEmpty() ? title : "FIBIwiki");
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(16);
        titleView.setSingleLine(true);
        titleView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        titleView.setPadding(8, 0, 8, 0);
        Button ext = barButton("Open in browser ↗");
        ext.setOnClickListener(v -> {
            String cur = web != null ? web.getUrl() : null;
            if (cur != null && isFibisUrl(cur)) openExternally(Uri.parse(cur));
        });
        bar.addView(back);
        bar.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        bar.addView(ext);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // the original page's own scripts; no bridge is exposed to it
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.setDownloadListener((u, ua, cd, mt, len) -> { /* downloads are not offered from the article viewer */ });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (isFibisUrl(uri.toString())) return false;
                if (request.isForMainFrame()) openExternally(uri);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onReceivedTitle(WebView view, String t) {
                if (t != null && !t.isEmpty() && titleView != null) titleView.setText(t.replaceAll("\\s+-\\s+FIBI[wW]iki\\s*$", ""));
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                // target=_blank links: load FIBIS pages in this viewer, send others to the external browser.
                WebView tmp = new WebView(view.getContext());
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (isFibisUrl(uri.toString())) { if (web != null) web.loadUrl(uri.toString()); }
                        else openExternally(uri);
                        v.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport tr = (WebView.WebViewTransport) resultMsg.obj;
                tr.setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);
        web.loadUrl(url);
    }

    private void goBack() {
        if (web != null && web.canGoBack()) web.goBack(); else finish();
    }

    @Override
    public void onBackPressed() {
        goBack();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            ViewGroup p = (ViewGroup) web.getParent();
            if (p != null) p.removeView(web);
            web.stopLoading();
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
