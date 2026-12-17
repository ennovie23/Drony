package org.drony.bridge;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.TextureView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The decoder surface stays mounted while the HUD, dialogs or link state change. */
final class PilotDisplay extends FrameLayout {
    private static final int PANEL = 0xb2141c20;
    final TextureView preview;
    final Button home;
    private final TextView connection, curtain;
    private final LinearLayout instruments, top;
    private final TextView[] values = new TextView[5];
    private int videoWidth, videoHeight;

    PilotDisplay(Context context, OnClickListener settings, OnClickListener returnHome) {
        super(context);
        setBackgroundColor(Color.BLACK);
        if (Build.VERSION.SDK_INT >= 28) setOnApplyWindowInsetsListener((view, insets) -> {
            android.view.DisplayCutout cut = insets.getDisplayCutout();
            insetHud(cut == null ? 0 : cut.getSafeInsetLeft(), cut == null ? 0 : cut.getSafeInsetRight());
            return insets;
        });
        preview = new TextureView(context);
        addView(preview, new LayoutParams(-1, -1, Gravity.CENTER));
        curtain = label(18);
        curtain.setText("Waiting for camera");
        curtain.setGravity(Gravity.CENTER);
        curtain.setBackgroundColor(Color.BLACK);
        addView(curtain, new LayoutParams(-1, -1));

        top = new LinearLayout(context);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackground(panel());
        top.setPadding(dp(8), 0, dp(4), 0);
        connection = label(14);
        connection.setMaxLines(2);
        connection.setEllipsize(android.text.TextUtils.TruncateAt.END);
        top.addView(connection, new LinearLayout.LayoutParams(-2, -2));
        home = button("Return home", returnHome);
        home.setVisibility(GONE);
        top.addView(home);
        top.addView(button("Settings", settings));
        addView(top, new LayoutParams(-2, -2, Gravity.TOP | Gravity.END));

        instruments = new LinearLayout(context);
        instruments.setBackground(panel());
        String[] labels = {"Battery", "Rel. altitude", "From home", "GPS", "Speed"};
        for (int i = 0; i < labels.length; i++) {
            LinearLayout column = new LinearLayout(context);
            column.setOrientation(LinearLayout.VERTICAL);
            column.setPadding(dp(9), dp(5), dp(9), dp(5));
            TextView name = label(12);
            name.setText(labels[i]);
            name.setTextColor(0xffc5d2da);
            column.addView(name);
            values[i] = label(17);
            values[i].setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            column.addView(values[i]);
            instruments.addView(column, new LinearLayout.LayoutParams(-2, -2));
        }
        addView(instruments, new LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START));
        insetHud(0, 0);
        setOnClickListener(v -> {
            if (curtain.getVisibility() == VISIBLE) return;
            int visibility = top.isShown() ? GONE : VISIBLE;
            top.setVisibility(visibility);
            instruments.setVisibility(visibility);
        });
        setContentDescription("Camera view. Tap to toggle flight instruments.");
    }

    private GradientDrawable panel() {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(PANEL);
        bg.setCornerRadius(dp(10));
        return bg;
    }

    private void insetHud(int left, int right) {
        for (LinearLayout panel : new LinearLayout[] {top, instruments}) {
            LayoutParams params = (LayoutParams) panel.getLayoutParams();
            params.setMargins(left + dp(10), dp(6), right + dp(10), dp(7));
            panel.setLayoutParams(params);
        }
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private TextView label(int sp) {
        TextView text = new TextView(getContext());
        text.setTextColor(Color.WHITE);
        text.setTextSize(sp);
        return text;
    }

    private Button button(String title, OnClickListener listener) {
        Button b = new Button(getContext(), null, android.R.attr.borderlessButtonStyle);
        b.setText(title);
        b.setTextSize(14);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setMinHeight(dp(48));
        b.setOnClickListener(listener);
        return b;
    }

    void status(String link, String waiting) {
        if (waiting != null) {
            top.setVisibility(VISIBLE);
            instruments.setVisibility(VISIBLE);
        }
        connection.setText(link);
        curtain.setText(waiting);
        curtain.setVisibility(waiting == null ? GONE : VISIBLE);
    }

    void readings(String... readings) {
        for (int i = 0; i < values.length; i++) values[i].setText(readings[i]);
    }

    void videoSize(int w, int h) {
        if (w == videoWidth && h == videoHeight) return;
        videoWidth = w;
        videoHeight = h;
        requestLayout();
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int w = MeasureSpec.getSize(widthSpec), h = MeasureSpec.getSize(heightSpec);
        // Leave room for both actions even on a small landscape display.
        int maxStatusWidth = Math.max(dp(78), Math.min(dp(260), w / 3));
        if (connection.getMaxWidth() != maxStatusWidth) connection.setMaxWidth(maxStatusWidth);
        int[] fit = fitInside(w, h, videoWidth, videoHeight);
        LayoutParams p = (LayoutParams) preview.getLayoutParams();
        p.width = fit[0];
        p.height = fit[1];
        super.onMeasure(widthSpec, heightSpec);
    }

    static int[] fitInside(int w, int h, int videoW, int videoH) {
        if (videoW <= 0 || videoH <= 0) return new int[] {w, h};
        double scale = Math.min((double) w / videoW, (double) h / videoH);
        return new int[] {(int) Math.round(videoW * scale), (int) Math.round(videoH * scale)};
    }
}
