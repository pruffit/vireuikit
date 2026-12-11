package dev.vireuikit.androidlab;

import android.graphics.RuntimeShader;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Project the published material and sampled sizeGain output onto each moving box. */
final class MenuMotionLens {
    private final JSONArray gains, channels, pixels, materials;
    private final double maxBevel, rim;
    private int previousStep = -1;

    MenuMotionLens(JSONObject profile) {
        try {
            JSONObject motion = profile.getJSONObject("motion");
            gains = motion.getJSONArray("sizeGains");
            channels = motion.getJSONArray("channels");
            pixels = motion.getJSONArray("pixelChannels");
            materials = motion.getJSONArray("materials");
            maxBevel = motion.getDouble("maxBevelFraction");
            rim = motion.getDouble("rimFraction");
        } catch (JSONException e) {
            throw new IllegalStateException("Could not read the menu motion material", e);
        }
    }

    void apply(RuntimeShader shader, MenuMotion.Frame frame, float density) {
        MenuMotion.Box body = frame.body;
        double width = body.width / density;
        double height = body.height / density;
        double half = Math.max(1, Math.min(width, height) / 2);
        double size = Math.sqrt(half * Math.max(1, Math.sqrt(width * height) / 2));
        double index = Math.max(0, Math.min(gains.length() - 1, size - 1));
        int lo = (int) index;
        int hi = Math.min(lo + 1, gains.length() - 1);
        int step = (int) Math.round(frame.activity * (materials.length() - 1));
        try {
            JSONObject material = materials.getJSONObject(step);
            double gain = gains.getDouble(lo) + (gains.getDouble(hi) - gains.getDouble(lo)) * (index - lo);
            double bevel = Math.max(1, Math.min(maxBevel * half, material.getDouble("bevel") * gain));
            double thickness = material.getDouble("thickness") * gain * density;
            shader.setFloatUniform("u_bevel", (float) Math.max(1, bevel * density));
            shader.setFloatUniform("u_thick", (float) thickness);
            shader.setFloatUniform("u_rim", (float) (thickness * rim));
            if (previousStep == step) return;
            previousStep = step;
            JSONArray values = material.getJSONArray("values");
            for (int i = 0; i < channels.length(); i++) {
                JSONArray tuple = values.getJSONArray(i);
                float[] channel = new float[tuple.length()];
                float scale = pixels.getBoolean(i) ? density : 1f;
                for (int j = 0; j < tuple.length(); j++) channel[j] = (float) tuple.getDouble(j) * scale;
                shader.setFloatUniform(channels.getString(i), channel);
            }
        } catch (JSONException e) {
            throw new IllegalStateException("Could not apply the menu motion material", e);
        }
    }
}
