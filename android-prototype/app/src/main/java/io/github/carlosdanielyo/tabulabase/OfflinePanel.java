package io.github.carlosdanielyo.tabulabase;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Clear retry panel shown for main-frame network or TLS errors. */
final class OfflinePanel extends LinearLayout {
    OfflinePanel(Context context, Runnable retryAction) {
        super(context);
        setOrientation(VERTICAL);
        setGravity(Gravity.CENTER);
        setPadding(dp(24), dp(22), dp(24), dp(22));
        GradientDrawable card = new GradientDrawable();
        card.setColor(Color.WHITE);
        card.setCornerRadius(dp(18));
        card.setStroke(dp(1), Color.rgb(210, 220, 225));
        setBackground(card);
        setElevation(dp(6));

        TextView title = new TextView(context);
        title.setText("Sem conexão com o Tabulabase");
        title.setTextColor(Color.rgb(20, 38, 49));
        title.setTextSize(20);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(null, Typeface.BOLD);
        addView(title, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        TextView message = new TextView(context);
        message.setText("Confira a internet e tente novamente. O app precisa carregar o site online.");
        message.setTextColor(Color.rgb(52, 65, 72));
        message.setTextSize(16);
        message.setGravity(Gravity.CENTER);
        LayoutParams messageParams = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(12);
        addView(message, messageParams);

        Button retry = new Button(context);
        retry.setText("Tentar novamente");
        retry.setTextColor(Color.WHITE);
        retry.setAllCaps(false);
        retry.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.rgb(36, 90, 107)));
        retry.setOnClickListener(v -> retryAction.run());
        LayoutParams buttonParams = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
        buttonParams.topMargin = dp(16);
        addView(retry, buttonParams);
        setLayoutParams(new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER));
    }

    void show() { setVisibility(View.VISIBLE); }
    void hide() { setVisibility(View.GONE); }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
