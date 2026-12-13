package dev.vireuikit.controls;

import android.content.Context;
import android.graphics.BlendMode;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RenderEffect;
import android.graphics.RenderNode;
import android.graphics.Shader;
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
public class VireButton extends Button {
    public enum MaterialState { REST, HOVER, PRESS }

    private static final float FOCUS_INSET_DP = 4f;
    private static final int[] ENABLED_STATE = { android.R.attr.state_enabled };
    private final float density;
    private final float maxScale;
    private final float bodyHeight;
    private final float radius;
    private final float padding;
    private final boolean iconOnly;
    private final RenderNode heldLabel;
    private boolean plainBodyVisible = true;
    private final PointerHover pointerHover = new PointerHover(this);
    private boolean keyboardFocusVisible = true;

    public VireButton(Context context) {
        this(context, false);
    }

    protected VireButton(Context context, boolean iconOnly) {
        super(context);
        this.iconOnly = iconOnly;
        density = getResources().getDisplayMetrics().density;
        heldLabel = iconOnly ? null : new RenderNode("VireUIKit held label");
        if (heldLabel != null) {
            float blur = dp(TouchButtonModel.LABEL_DEFOCUS);
            ColorMatrix core = new ColorMatrix();
            core.setScale(1f, 1f, 1f, TouchButtonModel.LABEL_HELD_OPACITY);
            heldLabel.setRenderEffect(RenderEffect.createBlendModeEffect(
                RenderEffect.createBlurEffect(blur, blur, Shader.TileMode.DECAL),
                RenderEffect.createColorFilterEffect(new ColorMatrixColorFilter(core)),
                BlendMode.SRC_OVER));
        }
        bodyHeight = iconOnly ? TouchButtonModel.ICON_HEIGHT_DP : TouchButtonModel.HEIGHT_DP;
        radius = iconOnly ? TouchButtonModel.ICON_RADIUS_DP : TouchButtonModel.RADIUS_DP;
        padding = iconOnly ? 0f : TouchButtonModel.PADDING_DP;
        maxScale = 1f + (iconOnly ? TouchButtonModel.ICON_PRESS_GROWTH : TouchButtonModel.PRESS_GROWTH);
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
            bodyHeight * maxScale + 2f * FOCUS_INSET_DP)));
        setMinWidth(minimum);
        setMinHeight(minimum);
        setMinimumWidth(minimum);
        setMinimumHeight(minimum);
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        float natural = Layout.getDesiredWidth(getText(), getPaint()) + dp(2f * padding) + 2f;
        int outer = (int) Math.ceil(natural * maxScale + dp(2f * FOCUS_INSET_DP));
        int width = resolveSize(Math.max(getMinimumWidth(), outer), widthSpec);
        float restWidth = Math.max(0, width - dp(2f * FOCUS_INSET_DP)) / maxScale;
        int inset = (int) Math.ceil((width - restWidth) / 2f + dp(padding));
        setPaddingRelative(inset, 0, inset, 0);
        super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightSpec);
    }

    /** Bounds of the visible body in local pixels, also used by the plain drawable. */
    public void copyBodyBounds(Rect out) {
        float scale = materialState() == MaterialState.PRESS ? maxScale : 1f;
        copyBodyBounds(out, scale);
    }

    public void copyRestingBodyBounds(Rect out) {
        copyBodyBounds(out, 1f);
    }

    private void copyBodyBounds(Rect out, float scale) {
        float x = getWidth() / 2f;
        float y = getHeight() / 2f;
        float halfHeight = dp(bodyHeight) * scale / 2f;
        float halfWidth = iconOnly ? halfHeight : Math.max(0, (x - dp(FOCUS_INSET_DP)) / maxScale) * scale;
        out.set(Math.round(x - halfWidth), Math.round(y - halfHeight),
            Math.round(x + halfWidth), Math.round(y + halfHeight));
    }

    /** The host may draw a body underneath this button. Keep its label and focus ring above it. */
    public void setPlainBodyVisible(boolean visible) {
        if (plainBodyVisible == visible) return;
        plainBodyVisible = visible;
        invalidate();
    }

    private boolean menuCarried;
    private boolean showingHeldLabel;

    public void setMenuCarried(boolean carried) {
        if (menuCarried == carried) return;
        menuCarried = carried;
        if (carried) pointerHover.clear();
        invalidate();
    }

    /** Keep the outgoing label as last drawn until the menu has hidden it. */
    public void setCarriedLabelAlpha(float alpha) {
        if (alpha == 0f && showingHeldLabel) {
            showingHeldLabel = false;
            invalidate();
        }
        setAlpha(alpha);
    }

    public void setKeyboardFocusVisible(boolean visible) {
        if (keyboardFocusVisible == visible) return;
        keyboardFocusVisible = visible;
        invalidate();
    }

    public MaterialState materialState() {
        if (!isEnabled()) return MaterialState.REST;
        if (isPressed()) return MaterialState.PRESS;
        return pointerHover.active() ? MaterialState.HOVER : MaterialState.REST;
    }

    private final class Capsule extends Drawable {
        private final GradientDrawable fill = new GradientDrawable();
        private final GradientDrawable outline = new GradientDrawable();
        private final Rect body = new Rect();

        @Override
        public void draw(Canvas canvas) {
            MaterialState state = materialState();
            float scale = state == MaterialState.PRESS ? maxScale : 1f;
            copyBodyBounds(body);
            float corner = dp(radius) * scale;
            int ink = getTextColors().getColorForState(ENABLED_STATE, getCurrentTextColor());

            if (plainBodyVisible && !menuCarried) {
                fill.setBounds(body);
                fill.setCornerRadius(corner);
                float plainAlpha = state == MaterialState.HOVER ? 0.16f
                    : state == MaterialState.REST ? 0.10f : 0.24f;
                int opacity = Math.round(Color.alpha(ink) * plainAlpha);
                fill.setColor(Color.argb(opacity, Color.red(ink), Color.green(ink), Color.blue(ink)));
                fill.draw(canvas);
            }

            if (!menuCarried && keyboardFocusVisible && isEnabled() && isFocused() && !isInTouchMode()) {
                int inset = Math.round(dp(FOCUS_INSET_DP));
                outline.setBounds(body.left - inset, body.top - inset, body.right + inset, body.bottom + inset);
                outline.setCornerRadius(corner + inset);
                outline.setStroke(Math.round(dp(2f)), ink);
                outline.draw(canvas);
            }
            drawGlyph(canvas, ink, scale);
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

    protected void drawGlyph(Canvas canvas, int ink, float scale) {}

    @Override
    protected void onDraw(Canvas canvas) {
        // The capsule and focus ring are already drawn. Keep the menu's own handoff
        // effect on the view independent of the pressed text.
        if (!menuCarried) showingHeldLabel = heldLabel != null && materialState() == MaterialState.PRESS;
        if (!showingHeldLabel || !canvas.isHardwareAccelerated()) {
            super.onDraw(canvas);
            return;
        }
        // A centered single-line TextView can scroll to the middle of a much
        // wider layout. Record just the visible viewport in node coordinates.
        int x = getScrollX();
        int y = getScrollY();
        heldLabel.setPosition(x, y, x + getWidth(), y + getHeight());
        Canvas recording = heldLabel.beginRecording();
        try {
            recording.translate(-x, -y);
            super.onDraw(recording);
        } finally {
            heldLabel.endRecording();
        }
        canvas.drawRenderNode(heldLabel);
    }

    @Override
    protected void drawableStateChanged() {
        super.drawableStateChanged();
        if (!isEnabled() && pointerHover != null) pointerHover.clear();
        invalidate();
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        pointerHover.attach();
    }

    @Override
    protected void onDetachedFromWindow() {
        pointerHover.detach();
        super.onDetachedFromWindow();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) pointerHover.clear();
    }

    @Override
    public boolean onHoverEvent(MotionEvent event) {
        pointerHover.update(event);
        return super.onHoverEvent(event);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        // Cancel on leaving the target itself, including a leave-and-reenter gesture.
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN && PointerHover.isFingerTouch(event)) pointerHover.clear();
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

    protected final float dp(float value) {
        return value * density;
    }
}
