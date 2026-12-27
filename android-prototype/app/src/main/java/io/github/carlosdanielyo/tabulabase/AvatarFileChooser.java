package io.github.carlosdanielyo.tabulabase;

import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Toast;

import java.util.Locale;

/** Uses Android's document picker and grants the WebView only the selected image URI. */
final class AvatarFileChooser extends WebChromeClient {
    interface PickerHost {
        void openImagePicker(ValueCallback<Uri[]> callback);
    }

    private final PickerHost host;

    AvatarFileChooser(PickerHost host) {
        this.host = host;
    }

    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        String[] types = params.getAcceptTypes();
        if (types != null) {
            for (String type : types) {
                if (type != null && !type.trim().isEmpty()
                        && !type.trim().toLowerCase(Locale.ROOT).startsWith("image/")) {
                    callback.onReceiveValue(null);
                    Toast.makeText(view.getContext(), "Este seletor aceita apenas imagens.", Toast.LENGTH_SHORT).show();
                    return true;
                }
            }
        }
        host.openImagePicker(callback);
        return true;
    }
}
