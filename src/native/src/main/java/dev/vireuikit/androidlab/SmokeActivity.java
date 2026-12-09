package dev.vireuikit.androidlab;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RuntimeShader;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.CheckBox;
import android.widget.FrameLayout;

public final class SmokeActivity extends Activity {
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.addView(new StripeView(this), matchParent());

        // Both views draw the same local sample. The effect masks the upper one to its lens.
        StripeView glass = new StripeView(this) {
            private final RuntimeShader shader = LensShader.load(SmokeActivity.this, "uniforms.json",
                1f, getIntent().getBooleanExtra("backdropOnly", false));

            @Override
            protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
                if (width <= 0 || height <= 0) return;
                setRenderEffect(LensShader.effect(shader, width, height, width / 2f, height / 2f));
            }
        };
        root.addView(glass, matchParent());

        CheckBox toggle = new CheckBox(this);
        toggle.setText("Glass");
        toggle.setBackgroundColor(0xFFF0F0F0);
        FrameLayout.LayoutParams control = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        control.topMargin = Math.round(48 * getResources().getDisplayMetrics().density);
        root.addView(toggle, control);

        boolean enabled = getIntent().getBooleanExtra("glass", true);
        glass.setVisibility(enabled ? View.VISIBLE : View.INVISIBLE);
        toggle.setChecked(enabled);
        toggle.setOnCheckedChangeListener((button, checked) ->
            glass.setVisibility(checked ? View.VISIBLE : View.INVISIBLE));
        setContentView(root);
    }

    private static FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
    }

    private static class StripeView extends View {
        private static final int STRIPE_WIDTH = 24;
        private final Paint paint = new Paint();

        StripeView(Context context) {
            super(context);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            canvas.drawColor(0xFFF0F0F0);
            paint.setColor(0xFF202020);
            int period = 2 * STRIPE_WIDTH;
            int first = getWidth() / 2 % period - period;
            for (int x = first; x < getWidth(); x += period) {
                canvas.drawRect(x, 0, x + STRIPE_WIDTH, getHeight(), paint);
            }
        }
    }
}
