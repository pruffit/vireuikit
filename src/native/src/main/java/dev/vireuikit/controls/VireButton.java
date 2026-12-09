package dev.vireuikit.controls;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.text.Layout;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.widget.Button;

/** The kit's plain labeled action button in the touch tier. */
public final class VireButton extends Button {
    private static final float FOCUS_INSET_DP = 4f;
    private static final int[] ENABLED_STATE = { android.R.attr.state_enabled };
    private final float density;
    private final float maxScale = 1f + TouchButtonModel.PRESS_GROWTH;
    private boolean plainBodyVisible = true;

    public VireButton(Context context) {
        super(context);
        density = getResources().getDisplayMetrics().density;
        setBackground(new Capsule());
        setStateListAnimator(null);
        setDefaultFocusHighlightEnabled(false);
        setAllCaps(false);
        setSingleLine();
        setEllipsize(TextUtils.TruncateAt.END);
        setGravity(Gravity.CENTER);
        setLetterSpacing(0);
        setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));

        // The layout reserves room for the pressed body and a focus ring. The hit bounds
        // stay fixed regardless of which size is currently drawn.
        int minimum = (int) Math.ceil(dp(Math.max(TouchButtonModel.MIN_TARGET_DP,
            TouchButtonModel.HEIGHT_DP * maxScale + 2f * FOCUS_INSET_DP)));
        setMinWidth(minimum);
        setMinHeight(minimum);
        setMinimumWidth(minimum);
        setMinimumHeight(minimum);
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        float natural = Layout.getDesiredWidth(getText(), getPaint()) + dp(2f * TouchButtonModel.PADDING_DP) + 2f;
        int outer = (int) Math.ceil(natural * maxScale + dp(2f * FOCUS_INSET_DP));
        int width = resolveSize(Math.max(getMinimumWidth(), outer), widthSpec);
        float restWidth = Math.max(0, width - dp(2f * FOCUS_INSET_DP)) / maxScale;
        int inset = (int) Math.ceil((width - restWidth) / 2f + dp(TouchButtonModel.PADDING_DP));
        setPaddingRelative(inset, 0, inset, 0);
        super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightSpec);
    }

    /** Bounds of the visible body in local pixels, also used by the plain drawable. */
    public void copyBodyBounds(Rect out) {
        float scale = isEnabled() && isPressed() ? maxScale : 1f;
        copyBodyBounds(out, scale);
    }

    public void copyRestingBodyBounds(Rect out) {
        copyBodyBounds(out, 1f);
    }

    private void copyBodyBounds(Rect out, float scale) {
        float x = getWidth() / 2f;
        float y = getHeight() / 2f;
        float halfWidth = Math.max(0, (x - dp(FOCUS_INSET_DP)) / maxScale) * scale;
        float halfHeight = dp(TouchButtonModel.HEIGHT_DP) * scale / 2f;
        out.set(Math.round(x - halfWidth), Math.round(y - halfHeight),
            Math.round(x + halfWidth), Math.round(y + halfHeight));
    }

    /** The host may draw a body underneath this button. Keep its label and focus ring above it. */
    public void setPlainBodyVisible(boolean visible) {
        if (plainBodyVisible == visible) return;
        plainBodyVisible = visible;
        invalidate();
    }

    private final class Capsule extends Drawable {
        private final GradientDrawable fill = new GradientDrawable();
        private final GradientDrawable outline = new GradientDrawable();
        private final Rect body = new Rect();

        @Override
        public void draw(Canvas canvas) {
            boolean pressed = isEnabled() && isPressed();
            float scale = pressed ? maxScale : 1f;
            copyBodyBounds(body);
            float radius = dp(TouchButtonModel.RADIUS_DP) * scale;
            int ink = getTextColors().getColorForState(ENABLED_STATE, getCurrentTextColor());

            if (plainBodyVisible) {
                fill.setBounds(body);
                fill.setCornerRadius(radius);
                int opacity = Math.round(Color.alpha(ink) * (pressed ? 0.24f : 0.10f));
                fill.setColor(Color.argb(opacity, Color.red(ink), Color.green(ink), Color.blue(ink)));
                fill.draw(canvas);
            }

            if (isEnabled() && isFocused() && !isInTouchMode()) {
                int inset = Math.round(dp(FOCUS_INSET_DP));
                outline.setBounds(body.left - inset, body.top - inset, body.right + inset, body.bottom + inset);
                outline.setCornerRadius(radius + inset);
                outline.setStroke(Math.round(dp(2f)), ink);
                outline.draw(canvas);
            }
        }

        @Override
        public void setAlpha(int alpha) {
            fill.setAlpha(alpha);
            outline.setAlpha(alpha);
        }

        @Override
        public void setColorFilter(ColorFilter filter) {
            fill.setColorFilter(filter);
            outline.setColorFilter(filter);
        }

        @Override
        public int getOpacity() {
            return PixelFormat.TRANSLUCENT;
        }
    }

    @Override
    protected void drawableStateChanged() {
        super.drawableStateChanged();
        invalidate();
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        // Cancel on leaving the target itself, including a leave-and-reenter gesture.
        int action = event.getActionMasked();
        if (isEnabled() && (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP) &&
            (event.getX() < 0 || event.getY() < 0 ||
             event.getX() >= getWidth() || event.getY() >= getHeight())) {
            MotionEvent cancel = MotionEvent.obtain(event);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            try {
                super.dispatchTouchEvent(cancel);
            } finally {
                cancel.recycle();
            }
            return true;
        }
        return super.dispatchTouchEvent(event);
    }

    @Override
    public boolean performClick() {
        return isEnabled() && super.performClick();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        return super.onKeyDown(confirmKey(keyCode), event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        return super.onKeyUp(confirmKey(keyCode), event);
    }

    private static int confirmKey(int keyCode) {
        return keyCode == KeyEvent.KEYCODE_SPACE ? KeyEvent.KEYCODE_DPAD_CENTER : keyCode;
    }

    private float dp(float value) {
        return value * density;
    }
}
