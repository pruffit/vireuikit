package dev.vireuikit.androidlab;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.RuntimeShader;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import dev.vireuikit.controls.VireButton;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;

/** Settled touch menu in the lab window. Its rows remain ordinary native buttons. */
final class TrackMenu {
    private final FrameLayout root;
    private final FrameLayout background;
    private final VireButton trigger;
    private final View lens;
    private final FrameLayout overlay;
    private final LinearLayout panel;
    private final Button next;
    private final GradientDrawable plainSurface = new GradientDrawable();
    private final RuntimeShader shader;
    private final OnBackInvokedDispatcher back;
    private final OnBackInvokedCallback dismiss = this::close;
    private final float density;
    private final boolean rawBackdrop;
    private final int backgroundImportance;
    private final int backgroundFocus;
    private boolean open;
    private boolean glass;
    private int lensWidth;
    private int lensHeight;
    private int panelX;
    private int panelY;

    TrackMenu(Activity activity, FrameLayout root, FrameLayout background, VireButton trigger, View lens,
              boolean rawBackdrop, boolean backdropOnly, Runnable advance) {
        this.root = root;
        this.background = background;
        this.trigger = trigger;
        this.lens = lens;
        this.rawBackdrop = rawBackdrop;
        density = activity.getResources().getDisplayMetrics().density;
        backgroundImportance = background.getImportantForAccessibility();
        backgroundFocus = background.getDescendantFocusability();
        back = activity.getOnBackInvokedDispatcher();
        shader = LensShader.load(activity, "menu-lens.json", density, backdropOnly);

        panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setFocusable(false);
        panel.setPadding(0, dp(TrackMenuModel.MENU_PADDING_DP), 0, dp(TrackMenuModel.MENU_PADDING_DP));
        panel.setAccessibilityPaneTitle(activity.getText(R.string.track_options));
        plainSurface.setColor(Color.WHITE);
        plainSurface.setCornerRadius(dp(TrackMenuModel.MENU_RADIUS_DP));

        overlay = new FrameLayout(activity) {
            private boolean outsideDown;

            @Override
            public boolean dispatchTouchEvent(MotionEvent event) {
                int action = event.getActionMasked();
                if (action == MotionEvent.ACTION_DOWN) {
                    outsideDown = event.getX() < panel.getLeft() || event.getX() >= panel.getRight() ||
                        event.getY() < panel.getTop() || event.getY() >= panel.getBottom();
                }
                if (outsideDown) {
                    if (action == MotionEvent.ACTION_UP) close();
                } else {
                    super.dispatchTouchEvent(event);
                }
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) outsideDown = false;
                return true;
            }
        };
        overlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        overlay.setFocusable(false);
        overlay.setVisibility(View.GONE);
        root.addView(overlay, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        overlay.addView(panel, new FrameLayout.LayoutParams(dp(TrackMenuModel.MENU_WIDTH_DP),
            dp(TrackMenuModel.MENU_HEIGHT_DP), Gravity.CENTER));

        next = item(activity, R.string.next_track);
        next.setOnClickListener(v -> {
            if (!open) return;
            close();
            advance.run();
        });
        Button disabled = item(activity, R.string.add_to_queue);
        disabled.setEnabled(false);
        disabled.setFocusable(false);
        panel.addView(next, new LinearLayout.LayoutParams(MATCH_PARENT, dp(TrackMenuModel.MENU_ROW_DP)));
        panel.addView(disabled, new LinearLayout.LayoutParams(MATCH_PARENT, dp(TrackMenuModel.MENU_ROW_DP)));
        root.getViewTreeObserver().addOnPreDrawListener(this::bindLens);
    }

    private Button item(Activity activity, int name) {
        Button item = new Button(activity);
        item.setText(name);
        item.setAllCaps(false);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setPaddingRelative(dp(TrackMenuModel.MENU_LABEL_PAD_DP), 0, dp(TrackMenuModel.MENU_LABEL_PAD_DP), 0);
        item.setStateListAnimator(null);
        TypedValue ripple = new TypedValue();
        activity.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, ripple, true);
        item.setBackgroundResource(ripple.resourceId);
        return item;
    }

    void setGlass(boolean enabled) {
        glass = enabled;
        panel.setBackground(glass || rawBackdrop ? null : plainSurface);
        lensWidth = 0;
        root.invalidate();
    }

    void open() {
        if (open) return;
        open = true;
        background.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        background.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        trigger.setVisibility(View.INVISIBLE);
        overlay.setVisibility(View.VISIBLE);
        if (!panel.isInTouchMode()) next.requestFocus();
        back.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, dismiss);
        lensWidth = 0;
    }

    boolean isOpen() {
        return open;
    }

    void close() {
        if (!open) return;
        open = false;
        back.unregisterOnBackInvokedCallback(dismiss);
        overlay.setVisibility(View.GONE);
        background.setImportantForAccessibility(backgroundImportance);
        background.setDescendantFocusability(backgroundFocus);
        trigger.setVisibility(View.VISIBLE);
        if (!trigger.isInTouchMode()) trigger.requestFocus();
    }

    private boolean bindLens() {
        if (!open || !glass || panel.getWidth() == 0 || lens.getWidth() == 0 || lens.getHeight() == 0) return true;
        int x = panel.getLeft() + panel.getWidth() / 2;
        int y = panel.getTop() + panel.getHeight() / 2;
        if (lens.getWidth() == lensWidth && lens.getHeight() == lensHeight && x == panelX && y == panelY) return true;
        lensWidth = lens.getWidth();
        lensHeight = lens.getHeight();
        panelX = x;
        panelY = y;
        shader.setFloatUniform("u_halfSize", panel.getWidth() / 2f, panel.getHeight() / 2f);
        lens.setRenderEffect(LensShader.effect(shader, lensWidth, lensHeight, x, y));
        return true;
    }

    private int dp(float value) {
        return Math.round(value * density);
    }
}
