package dev.vireuikit.androidlab;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.widget.Button;
import dev.vireuikit.controls.PointerHover;

/** A native menu action with the kit's ink above the shared surface. */
final class TrackMenuRow extends Button {
    private final PointerHover hover = new PointerHover(this);
    private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
    private Runnable focusMenu;
    private boolean keyboardFocusVisible;

    TrackMenuRow(Context context) {
        super(context);
        setBackground(null);
        setDefaultFocusHighlightEnabled(false);
    }

    void setOnFocusedRowDisabled(Runnable focusMenu) {
        this.focusMenu = focusMenu;
    }

    @Override public void setEnabled(boolean enabled) {
        if (!enabled && isFocused() && focusMenu != null) focusMenu.run();
        super.setEnabled(enabled);
        setFocusable(enabled);
    }

    void setKeyboardFocusVisible(boolean visible) {
        if (keyboardFocusVisible == visible) return;
        keyboardFocusVisible = visible;
        invalidate();
    }

    void clearHover() {
        hover.clear();
    }

    boolean hasPointerHover() {
        return hover.active();
    }

    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        return super.onKeyDown(keyCode == KeyEvent.KEYCODE_SPACE ? KeyEvent.KEYCODE_DPAD_CENTER : keyCode, event);
    }

    @Override public boolean onKeyUp(int keyCode, KeyEvent event) {
        return super.onKeyUp(keyCode == KeyEvent.KEYCODE_SPACE ? KeyEvent.KEYCODE_DPAD_CENTER : keyCode, event);
    }

    @Override
    public boolean onHoverEvent(MotionEvent event) {
        hover.update(event);
        return super.onHoverEvent(event);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN && PointerHover.isFingerTouch(event)) hover.clear();
        return super.dispatchTouchEvent(event);
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        hover.attach();
    }

    @Override
    protected void onDetachedFromWindow() {
        hover.detach();
        super.onDetachedFromWindow();
    }

    @Override
    protected void drawableStateChanged() {
        super.drawableStateChanged();
        if (!isEnabled() && hover != null) hover.clear();
        invalidate();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) hover.clear();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (isEnabled()) {
            boolean focus = isFocused() && keyboardFocusVisible && !isInTouchMode();
            float fill = isPressed() ? TrackMenuModel.MENU_ITEM_PRESSED_FILL
                : hover.active() || focus ? TrackMenuModel.MENU_ITEM_ACTIVE_FILL : 0;
            float density = getResources().getDisplayMetrics().density;
            float radius = TrackMenuModel.MENU_ITEM_RADIUS_DP * density;
            int color = getCurrentTextColor();
            if (fill > 0) {
                ink.setStyle(Paint.Style.FILL);
                ink.setColor(color);
                ink.setAlpha(Math.round(Color.alpha(color) * fill));
                canvas.drawRoundRect(0, 0, getWidth(), getHeight(), radius, radius, ink);
            }
            if (focus) {
                ink.setStyle(Paint.Style.STROKE);
                ink.setColor(color);
                ink.setStrokeWidth(2 * density);
                canvas.drawRoundRect(density, density, getWidth() - density, getHeight() - density,
                    radius - density, radius - density, ink);
            }
        }
        super.onDraw(canvas);
    }
}
