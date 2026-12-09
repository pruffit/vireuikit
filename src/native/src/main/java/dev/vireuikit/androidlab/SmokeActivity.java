package dev.vireuikit.androidlab;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RenderEffect;
import android.graphics.RuntimeShader;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

public final class SmokeActivity extends Activity {
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.addView(new StripeView(this), matchParent());

        // Both views draw the same local sample. The effect masks the upper one to its lens.
        StripeView glass = new StripeView(this) {
            private final RuntimeShader shader = loadShader();

            @Override
            protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
                if (width <= 0 || height <= 0) return;
                shader.setFloatUniform("u_center", width / 2f, height / 2f);
                shader.setFloatUniform("u_reach", Math.min(width, height) / 2f);
                shader.setFloatUniform("u_contentMin", 1f, 1f);
                shader.setFloatUniform("u_contentMax", width - 1f, height - 1f);
                setRenderEffect(RenderEffect.createRuntimeShaderEffect(shader, "content"));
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

    private RuntimeShader loadShader() {
        try {
            RuntimeShader shader = new RuntimeShader(readAsset("lens.agsl"));
            JSONObject data = new JSONObject(readAsset("uniforms.json"));
            JSONObject uniforms = data.getJSONObject("uniforms");
            for (Iterator<String> names = uniforms.keys(); names.hasNext();) {
                String name = names.next();
                JSONArray values = uniforms.getJSONArray(name);
                float[] channel = new float[values.length()];
                for (int i = 0; i < channel.length; i++) {
                    channel[i] = (float) values.getDouble(i);
                }
                shader.setFloatUniform(name, channel);
            }
            if (getIntent().getBooleanExtra("backdropOnly", false)) {
                shader.setFloatUniform("u_debug", (float) data.getDouble("backdropMode"));
            }

            // This fixed input has no live probe. A negative luma selects VireGlass's
            // built-in fallback, which samples the scene texture itself.
            shader.setFloatUniform("u_probeLuma", -1f);
            shader.setFloatUniform("u_probeBusy", 0f);
            shader.setFloatUniform("u_probeRange", 0f, 1f);
            shader.setFloatUniform("u_probeSlope", 0f, 0f);
            shader.setFloatUniform("u_probe", 0.5f, 0.5f, 0.5f);
            return shader;
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("Could not read the VireGlass build assets", e);
        }
    }

    private String readAsset(String name) throws IOException {
        try (InputStream stream = getAssets().open(name)) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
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
