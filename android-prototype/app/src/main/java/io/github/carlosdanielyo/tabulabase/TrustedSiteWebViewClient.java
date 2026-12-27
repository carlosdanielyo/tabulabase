package io.github.carlosdanielyo.tabulabase;

import android.graphics.Bitmap;
import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.util.Locale;

/** Keeps page navigation pinned to the public Tabulabase path; HTTPS assets may load cross-origin. */
final class TrustedSiteWebViewClient extends WebViewClient {
    private final MainActivity host;

    TrustedSiteWebViewClient(MainActivity host) {
        this.host = host;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return host.routeNavigation(request.getUrl());
    }

    @SuppressWarnings("deprecation")
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return host.routeNavigation(android.net.Uri.parse(url));
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String scheme = request.getUrl().getScheme();
        if (scheme != null && "https".equals(scheme.toLowerCase(Locale.ROOT))) return null;
        return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        if (NavigationPolicy.isInternalUrl(url)) host.hideOffline();
        else {
            view.stopLoading();
            view.loadUrl(MainActivity.START_URL);
        }
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) host.showOffline();
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (request.isForMainFrame() && response.getStatusCode() >= 500) host.showOffline();
    }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        handler.cancel();
        host.showOffline();
    }
}
