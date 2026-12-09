package dev.vireuikit.androidlab;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RuntimeShader;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.TextView;
import dev.vireuikit.controls.VireButton;
import dev.vireuikit.controls.VireIconButton;
import org.json.JSONObject;
import java.util.Objects;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** Lab-only lens on a real VireButton over a known backdrop. */
public final class GlassButtonActivity extends Activity {
    private static final int PAPER = 0xffeeeeee;
    private int activations;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        float density = getResources().getDisplayMetrics().density;
        boolean reverseStripes = getIntent().getBooleanExtra("reverseStripes", false);
        boolean trackBackdrop = getIntent().getBooleanExtra("trackBackdrop", false);
        boolean iconButton = trackBackdrop && getIntent().getBooleanExtra("iconButton", false);
        boolean rawBackdrop = trackBackdrop && getIntent().getBooleanExtra("rawBackdrop", false);
        FrameLayout root = new FrameLayout(this);
        TrackBackdrop tracks = trackBackdrop ? new TrackBackdrop(this) : null;
        View source = tracks != null ? tracks : new StripeView(this, reverseStripes);
        root.addView(source, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        View glass = tracks != null ? tracks.replayView() : new StripeView(this, reverseStripes);
        glass.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        root.addView(glass, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));

        VireButton action = iconButton
            ? new VireIconButton(this, getDrawable(R.drawable.ic_next_track), getText(R.string.next_track))
            : new VireButton(this);
        int label = getIntent().getBooleanExtra("shortLabel", false)
            ? R.string.play_action : R.string.continue_action;
        if (!iconButton) action.setText(trackBackdrop ? R.string.next_track : label);
        root.addView(action, wrap(Gravity.CENTER));

        TextView count = new TextView(this);
        count.setBackgroundColor(PAPER);
        count.setText(getString(R.string.activation_count, activations));
        action.setOnClickListener(view -> {
            if (tracks != null) tracks.advance();
            count.setText(getString(R.string.activation_count, ++activations));
        });
        FrameLayout.LayoutParams counter = wrap(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        counter.bottomMargin = Math.round(64 * density);
        root.addView(count, counter);

        CheckBox toggle = new CheckBox(this);
        toggle.setText(R.string.glass_toggle);
        toggle.setBackgroundColor(PAPER);
        FrameLayout.LayoutParams control = wrap(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        control.topMargin = Math.round(48 * density);
        root.addView(toggle, control);

        boolean backdropOnly = getIntent().getBooleanExtra("backdropOnly", false);
        JSONObject lens = LensShader.readConfig(this, iconButton ? "icon-lens.json" : "button-lens.json");
        LensState rest = new LensState(this, lens, "rest", density, backdropOnly);
        LensState held = new LensState(this, lens, "held", density, backdropOnly);
        bindLens(root, action, glass, rest, held, density);
        boolean enabled = backdropOnly || getIntent().getBooleanExtra("glass", false);
        toggle.setChecked(enabled);
        showGlass(action, glass, tracks, enabled, rawBackdrop);
        toggle.setOnCheckedChangeListener((view, checked) -> showGlass(action, glass, tracks, checked, rawBackdrop));
        setContentView(root);
    }

    private static final class LensState {
        final RuntimeShader shader;
        final ButtonLensWidths optics;

        LensState(Context context, JSONObject lens, String name, float density, boolean backdropOnly) {
            JSONObject state = Objects.requireNonNull(lens.optJSONObject(name), name);
            shader = LensShader.load(context, state, density, backdropOnly);
            optics = new ButtonLensWidths(state);
        }
    }

    private static void bindLens(FrameLayout root, VireButton action, View glass,
                                 LensState rest, LensState held, float density) {
        Rect bounds = new Rect();
        Rect previous = new Rect();
        int[] previousScene = new int[3];
        root.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (glass.getVisibility() != View.VISIBLE) return true;
            action.copyBodyBounds(bounds);
            bounds.offset(action.getLeft(), action.getTop());
            int width = glass.getWidth();
            int height = glass.getHeight();
            if (bounds.isEmpty() || width <= 0 || height <= 0) return true;
            boolean pressed = action.isEnabled() && action.isPressed();
            int state = pressed ? 1 : 0;
            boolean materialChanged = state != previousScene[2] || bounds.width() != previous.width();
            if (materialChanged || !bounds.equals(previous) ||
                width != previousScene[0] || height != previousScene[1]) {
                LensState lens = pressed ? held : rest;
                RuntimeShader shader = lens.shader;
                if (materialChanged) lens.optics.apply(shader, bounds.width(), density);
                float halfW = bounds.width() / 2f;
                float halfH = bounds.height() / 2f;
                shader.setFloatUniform("u_halfSize", halfW, halfH);
                shader.setFloatUniform("u_corner", Math.min(halfW, halfH));
                glass.setRenderEffect(LensShader.effect(shader, width, height,
                    bounds.exactCenterX(), bounds.exactCenterY()));
                previous.set(bounds);
                previousScene[0] = width;
                previousScene[1] = height;
                previousScene[2] = state;
            }
            return true;
        });
    }

    private static void showGlass(VireButton action, View glass, TrackBackdrop tracks,
                                  boolean enabled, boolean rawBackdrop) {
        action.setPlainBodyVisible(!enabled && !rawBackdrop);
        if (tracks != null) tracks.setCaptureEnabled(enabled);
        glass.setVisibility(enabled ? View.VISIBLE : View.INVISIBLE);
    }

    private static FrameLayout.LayoutParams wrap(int gravity) {
        return new FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, gravity);
    }

    private static final class StripeView extends View {
        private final Paint paint = new Paint();
        private final int phase;

        StripeView(Context context, boolean reverse) {
            super(context);
            paint.setColor(0xff9a9a9a);
            phase = reverse ? 8 : 0;
        }

        @Override
        protected void onDraw(Canvas canvas) {
            canvas.drawColor(PAPER);
            for (int x = getWidth() / 2 % 16 - 16 + phase; x < getWidth(); x += 16) {
                canvas.drawRect(x, 0, x + 8, getHeight(), paint);
            }
        }
    }
}
