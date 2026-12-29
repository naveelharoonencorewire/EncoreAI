package com.idea4industry.nudge;

import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageButton;
import androidx.appcompat.widget.AppCompatImageButton;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** A real Android view owns long-click recognition, release and cancellation. */
@CapacitorPlugin(name = "PushToTalk")
public class PushToTalkPlugin extends Plugin {
    private ImageButton button;
    private boolean holding;
    private final Runnable timeout = () -> finish(true);

    private void emit(String phase) {
        JSObject event = new JSObject();
        event.put("phase", phase);
        notifyListeners("press", event);
    }
    private void finish(boolean cancelled) {
        if (!holding) return;
        holding = false;
        if (button != null) {
            button.removeCallbacks(timeout);
            button.setAlpha(1f);
            button.setContentDescription("Hold to talk. Release to send. Slide outside to cancel.");
        }
        emit(cancelled ? "cancelled" : "ended");
    }
    private void createButton() {
        if (button != null) return;
        button = new AppCompatImageButton(getContext()) {
            @Override public void onWindowFocusChanged(boolean focused) {
                super.onWindowFocusChanged(focused);
                if (!focused) finish(true);
            }
        };
        button.setImageResource(android.R.drawable.ic_btn_speak_now);
        button.setColorFilter(Color.WHITE);
        button.setContentDescription("Hold to talk. Release to send. Slide outside to cancel.");
        GradientDrawable background = new GradientDrawable();
        background.setColor(Color.rgb(225, 91, 8));
        background.setCornerRadius(14 * getContext().getResources().getDisplayMetrics().density);
        button.setBackground(background);
        // Android's ViewConfiguration long-press timeout and native gesture cancellation.
        button.setOnLongClickListener(view -> {
            holding = true;
            button.setContentDescription("Recording. Release or activate to send. Slide outside to cancel.");
            button.setAlpha(.65f);
            view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            emit("began");
            button.postDelayed(timeout, 60000);
            return true;
        });
        button.setOnClickListener(view -> { if (holding) finish(false); else emit("hint"); });
        button.setOnTouchListener((view, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_UP: finish(false); break;
                case MotionEvent.ACTION_CANCEL:
                case MotionEvent.ACTION_POINTER_DOWN: finish(true); view.cancelLongPress(); break;
                case MotionEvent.ACTION_MOVE:
                    if (event.getX() < 0 || event.getY() < 0 || event.getX() > view.getWidth() || event.getY() > view.getHeight()) {
                        finish(true);
                        view.cancelLongPress();
                    }
                    break;
                default: break;
            }
            return false;
        });
        ((ViewGroup) getBridge().getWebView().getParent()).addView(button);
    }

    @PluginMethod public void show(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            createButton();
            View web = getBridge().getWebView();
            double viewport = call.getDouble("viewportWidth", 1.0);
            float scale = (float)(web.getWidth() / Math.max(1, viewport));
            int[] webPosition = new int[2], parentPosition = new int[2];
            web.getLocationOnScreen(webPosition);
            ((View) web.getParent()).getLocationOnScreen(parentPosition);
            ViewGroup.LayoutParams size = button.getLayoutParams();
            size.width = Math.max(1, (int)(call.getDouble("width", 48.0) * scale));
            size.height = Math.max(1, (int)(call.getDouble("height", 48.0) * scale));
            button.setLayoutParams(size);
            button.setX(webPosition[0] - parentPosition[0] + (float)(call.getDouble("x", 0.0) * scale));
            button.setY(webPosition[1] - parentPosition[1] + (float)(call.getDouble("y", 0.0) * scale));
            boolean enabled = call.getBoolean("enabled", true);
            if (!enabled) finish(true);
            button.setEnabled(enabled);
            button.setVisibility(View.VISIBLE);
            button.bringToFront();
            call.resolve();
        });
    }
    @PluginMethod public void hide(PluginCall call) {
        getActivity().runOnUiThread(() -> { hideButton(); call.resolve(); });
    }
    private void hideButton() {
        finish(true);
        if (button != null) { button.cancelLongPress(); button.setVisibility(View.GONE); }
    }
    @Override protected void handleOnPause() { getActivity().runOnUiThread(this::hideButton); }
    @Override protected void handleOnDestroy() {
        getActivity().runOnUiThread(() -> {
            hideButton();
            if (button != null) { ((ViewGroup)button.getParent()).removeView(button); button = null; }
        });
    }
}
