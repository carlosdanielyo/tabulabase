package io.github.carlosdanielyo.tabulabase;

import android.net.Uri;

import java.util.Locale;

/** Strict URL policy for top-level navigation and restored WebView state. */
final class NavigationPolicy {
    private static final String HOST = "carlosdanielyo.github.io";
    private static final String PATH = "/tabulabase";

    private NavigationPolicy() { }

    static boolean isInternalUrl(String value) {
        if (value == null) return false;
        try {
            return isInternalUri(Uri.parse(value));
        } catch (RuntimeException exception) {
            return false;
        }
    }

    static boolean isInternalUri(Uri uri) {
        if (!hasSafeHttpsAuthority(uri) || !HOST.equalsIgnoreCase(uri.getHost())) return false;
        String rawPath = uri.getEncodedPath();
        String path = uri.getPath();
        if (rawPath == null || path == null || rawPath.indexOf('\\') >= 0 || path.indexOf('\\') >= 0) return false;
        String lower = rawPath.toLowerCase(Locale.ROOT);
        if (lower.contains("%2f") || lower.contains("%5c")) return false;
        for (String segment : path.split("/", -1)) {
            if (".".equals(segment) || "..".equals(segment)) return false;
        }
        return path.equals(PATH) || path.startsWith(PATH + "/");
    }

    static boolean isSafeExternalHttps(Uri uri) {
        return hasSafeHttpsAuthority(uri) && uri.getHost() != null && !uri.getHost().trim().isEmpty();
    }

    private static boolean hasSafeHttpsAuthority(Uri uri) {
        String scheme = uri.getScheme();
        return scheme != null && "https".equalsIgnoreCase(scheme)
                && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }
}
