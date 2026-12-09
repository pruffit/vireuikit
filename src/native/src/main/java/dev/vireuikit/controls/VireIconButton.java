package dev.vireuikit.controls;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffColorFilter;
import android.graphics.RenderEffect;
import android.graphics.RenderNode;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.text.TextUtils;
import java.util.Objects;

/** A labeled Android action with an icon-only foreground and a circular touch-tier body. */
@SuppressLint("ViewConstructor") // Programmatic construction requires a glyph and an accessible name.
public final class VireIconButton extends VireButton {
    private final Drawable glyph;
    private final Paint inkPaint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final RenderNode heldInk = new RenderNode("VireUIKit held glyph");
    private Bitmap restingMask;
    private Bitmap heldMask;

    public VireIconButton(Context context, Drawable glyph, CharSequence label) {
        super(context, true);
        if (TextUtils.isEmpty(label)) throw new IllegalArgumentException("An icon button needs a label");
        this.glyph = Objects.requireNonNull(glyph).mutate();
        setContentDescription(label);
        float defocus = dp(TouchButtonModel.ICON_DEFOCUS);
        heldInk.setRenderEffect(RenderEffect.createBlurEffect(defocus, defocus, Shader.TileMode.DECAL));
    }

    @Override
    protected void drawGlyph(Canvas canvas, int ink, float scale) {
        int width = getWidth();
        int height = getHeight();
        int side = Math.round(dp(TouchButtonModel.ICON_SIZE_DP) * scale);
        int left = (width - side) / 2;
        int top = (height - side) / 2;
        boolean pressed = scale > 1f;
        float opacity = pressed ? TouchButtonModel.ICON_HELD_OPACITY : 1f;
        if (!isEnabled()) opacity = TouchButtonModel.ICON_DISABLED_OPACITY;
        Bitmap mask = mask(pressed, side);
        inkPaint.setColorFilter(new PorterDuffColorFilter(ink, PorterDuff.Mode.SRC_IN));
        inkPaint.setAlpha(Math.round(opacity * 255));
        if (pressed && canvas.isHardwareAccelerated()) {
            heldInk.setPosition(0, 0, width, height);
            Canvas recording = heldInk.beginRecording(width, height);
            try {
                recording.drawBitmap(mask, left, top, inkPaint);
            } finally {
                heldInk.endRecording();
            }
            canvas.drawRenderNode(heldInk);
        } else {
            canvas.drawBitmap(mask, left, top, inkPaint);
        }
    }

    private Bitmap mask(boolean pressed, int side) {
        Bitmap mask = pressed ? heldMask : restingMask;
        if (mask != null) return mask;
        // Keep separate rasters so drawing the larger held glyph cannot replace the rest cache.
        mask = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        mask.setDensity(Bitmap.DENSITY_NONE);
        glyph.setBounds(0, 0, side, side);
        glyph.draw(new Canvas(mask));
        if (pressed) heldMask = mask;
        else restingMask = mask;
        return mask;
    }
}
