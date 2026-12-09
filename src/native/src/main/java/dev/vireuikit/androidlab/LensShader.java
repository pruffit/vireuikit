package dev.vireuikit.androidlab;

import android.content.Context;
import android.graphics.RenderEffect;
import android.graphics.RuntimeShader;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

final class LensShader {
    static RuntimeShader load(Context context, String asset, float density, boolean backdropOnly) {
        return load(context, readConfig(context, asset), density, backdropOnly);
    }

    static JSONObject readConfig(Context context, String asset) {
        try {
            return new JSONObject(read(context, asset));
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("Could not read the VireGlass build asset " + asset, e);
        }
    }

    static RuntimeShader load(Context context, JSONObject data, float density, boolean backdropOnly) {
        try {
            RuntimeShader shader = new RuntimeShader(read(context, "lens.agsl"));
            JSONObject uniforms = data.getJSONObject("uniforms");
            Set<String> pixels = new HashSet<>();
            JSONArray pixelUniforms = data.optJSONArray("pixelUniforms");
            if (pixelUniforms != null) {
                for (int i = 0; i < pixelUniforms.length(); i++) pixels.add(pixelUniforms.getString(i));
            }
            for (Iterator<String> names = uniforms.keys(); names.hasNext();) {
                String name = names.next();
                JSONArray values = uniforms.getJSONArray(name);
                float[] channel = new float[values.length()];
                float scale = pixels.contains(name) ? density : 1f;
                for (int i = 0; i < channel.length; i++) {
                    channel[i] = (float) values.getDouble(i) * scale;
                }
                shader.setFloatUniform(name, channel);
            }
            if (backdropOnly) shader.setFloatUniform("u_debug", (float) data.getDouble("backdropMode"));

            // These fixed scenes use the shader's own texture sampling instead of a live probe.
            shader.setFloatUniform("u_probeLuma", -1f);
            shader.setFloatUniform("u_probeBusy", 0f);
            shader.setFloatUniform("u_probeRange", 0f, 1f);
            shader.setFloatUniform("u_probeSlope", 0f, 0f);
            shader.setFloatUniform("u_probe", 0.5f, 0.5f, 0.5f);
            return shader;
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("Could not load the VireGlass shader", e);
        }
    }

    static RenderEffect effect(RuntimeShader shader, int width, int height, float x, float y) {
        shader.setFloatUniform("u_center", x, y);
        shader.setFloatUniform("u_reach", Math.min(width, height) / 2f);
        shader.setFloatUniform("u_contentMin", 1f, 1f);
        shader.setFloatUniform("u_contentMax", width - 1f, height - 1f);
        return RenderEffect.createRuntimeShaderEffect(shader, "content");
    }

    private static String read(Context context, String name) throws IOException {
        try (InputStream stream = context.getAssets().open(name)) {
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
