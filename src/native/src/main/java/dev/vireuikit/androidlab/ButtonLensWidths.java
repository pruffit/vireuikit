package dev.vireuikit.androidlab;

import android.graphics.RuntimeShader;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Width-dependent outputs from the published VireGlass adapter, sampled by the build. */
final class ButtonLensWidths {
    private final int start;
    private final JSONArray values;
    private final JSONArray channels;
    private final double ior;

    ButtonLensWidths(JSONObject lens) {
        try {
            JSONObject widths = lens.getJSONObject("widths");
            start = widths.getInt("start");
            values = widths.getJSONArray("values");
            channels = widths.getJSONArray("channels");
            ior = lens.getJSONObject("uniforms").getJSONArray("u_ior").getDouble(0);
        } catch (JSONException e) {
            throw new IllegalStateException("Could not read button lens widths", e);
        }
    }

    void apply(RuntimeShader shader, int width, float density) {
        float dp = width / density;
        float index = Math.max(0, Math.min(values.length() - 1, dp - start));
        int lower = (int) index;
        int upper = Math.min(lower + 1, values.length() - 1);
        float fraction = index - lower;
        try {
            JSONArray atLower = values.getJSONArray(lower);
            JSONArray atUpper = values.getJSONArray(upper);
            StringBuilder sample = new StringBuilder("widthDp=").append(dp).append(" u_ior=").append(ior);
            for (int i = 0; i < channels.length(); i++) {
                String name = channels.getString(i);
                double a = atLower.getDouble(i);
                double b = atUpper.getDouble(i);
                float px = (float) ((a + (b - a) * fraction) * density);
                shader.setFloatUniform(name, px);
                sample.append(' ').append(name).append('=').append(px);
            }
            Log.d("VireButtonLens", sample.toString());
        } catch (JSONException e) {
            throw new IllegalStateException("Could not bind measured button lens width", e);
        }
    }
}
