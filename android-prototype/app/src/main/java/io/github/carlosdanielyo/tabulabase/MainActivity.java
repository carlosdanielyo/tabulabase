package io.github.carlosdanielyo.tabulabase;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import java.net.IDN;

/** Minimal, security-focused WebView shell for testing the existing public site. */
public final class MainActivity extends ComponentActivity implements AvatarFileChooser.PickerHost {
    static final String START_URL = "https://carlosdanielyo.github.io/tabulabase/";
    private static final int PICK_IMAGE_REQUEST = 3417;

    private WebView webView;
    private FrameLayout root;
    private OfflinePanel offlinePanel;
    private ValueCallback<Uri[]> pendingFileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) webView.goBack();
                else finish();
            }
        });
        configureSystemBars();
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets safe = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return windowInsets;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        offlinePanel = new OfflinePanel(this, () -> {
            offlinePanel.hide();
            webView.stopLoading();
            webView.loadUrl(START_URL);
        });
        root.addView(offlinePanel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        offlinePanel.hide();
        setContentView(root);

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), root);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }
        configureWebView();

        boolean restored = false;
        if (savedInstanceState != null) {
            try {
                webView.restoreState(savedInstanceState);
                restored = NavigationPolicy.isInternalUrl(webView.getUrl());
            } catch (RuntimeException ignored) {
                restored = false;
            }
        }
        if (!restored) {
            webView.clearHistory();
            webView.loadUrl(START_URL);
        }
    }

    private void configureSystemBars() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        // Android 7.x cannot draw dark navigation-bar icons; use the existing dark
        // theme color there so the system's light icons remain legible.
        if (android.os.Build.VERSION.SDK_INT < 26) {
            window.setNavigationBarColor(Color.rgb(16, 33, 43)); // #10212B
        } else {
            window.setNavigationBarColor(Color.TRANSPARENT);
        }
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        WindowCompat.setDecorFitsSystemWindows(window, false);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true); // Required by the existing web app.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setDatabaseEnabled(false);
        if (android.os.Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);
        CookieManager.getInstance().setAcceptCookie(true);
        webView.setWebViewClient(new TrustedSiteWebViewClient(this));
        webView.setWebChromeClient(new AvatarFileChooser(this));
    }

    boolean routeNavigation(Uri uri) {
        if (NavigationPolicy.isInternalUri(uri)) return false;
        if (NavigationPolicy.isSafeExternalHttps(uri)) confirmExternal(uri);
        else Toast.makeText(this, "Link bloqueado por segurança.", Toast.LENGTH_SHORT).show();
        return true;
    }

    private void confirmExternal(Uri uri) {
        String host;
        try {
            host = IDN.toASCII(uri.getHost());
        } catch (RuntimeException exception) {
            host = uri.getHost();
        }
        new AlertDialog.Builder(this)
                .setTitle("Abrir link externo?")
                .setMessage("O link vai abrir fora do app, em “" + host + "”.")
                .setNegativeButton("Cancelar", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Abrir", (dialog, which) -> openExternal(uri))
                .show();
    }

    private void openExternal(Uri uri) {
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri);
        } catch (ActivityNotFoundException exception) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException ignored) {
                Toast.makeText(this, "Nenhum navegador disponível para este link.", Toast.LENGTH_SHORT).show();
            }
        }
    }

    void showOffline() {
        if (offlinePanel != null) offlinePanel.show();
    }

    void hideOffline() {
        if (offlinePanel != null) offlinePanel.hide();
    }

    @Override
    public void openImagePicker(ValueCallback<Uri[]> callback) {
        if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
        pendingFileCallback = callback;
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType("image/*");
        try {
            startActivityForResult(picker, PICK_IMAGE_REQUEST);
        } catch (ActivityNotFoundException exception) {
            pendingFileCallback = null;
            callback.onReceiveValue(null);
            Toast.makeText(this, "Não foi possível abrir o seletor de imagens.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_IMAGE_REQUEST) return;
        if (pendingFileCallback != null) {
            Uri[] result = resultCode == RESULT_OK && data != null && data.getData() != null
                    ? new Uri[]{data.getData()} : null;
            pendingFileCallback.onReceiveValue(result);
            pendingFileCallback = null;
        }
    }

    @Override
    protected void onDestroy() {
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
