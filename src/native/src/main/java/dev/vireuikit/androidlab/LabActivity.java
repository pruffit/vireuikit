package dev.vireuikit.androidlab;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Insets;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup.LayoutParams;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Launcher for the existing optical and interaction scenes. */
public final class LabActivity extends Activity {
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);

        ScrollView scroll = new ScrollView(this);
        int gutter = dp(20);
        int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            view.setPadding(safe.left + gutter, safe.top + gutter, safe.right + gutter, safe.bottom + gutter);
            WindowInsetsController bars = view.getWindowInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(lightBars, lightBars);
            return insets;
        });
        LinearLayout scenes = new LinearLayout(this);
        scenes.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(scenes, new ScrollView.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        TextView heading = new TextView(this);
        heading.setText(getApplicationInfo().loadLabel(getPackageManager()));
        heading.setTextAppearance(android.R.style.TextAppearance_Material_Headline);
        heading.setAccessibilityHeading(true);
        scenes.addView(heading, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        addScene(scenes, R.string.lab_play_button, glassAction().putExtra("shortLabel", true));
        addScene(scenes, R.string.lab_next_track_icon, glassAction()
            .putExtra("trackBackdrop", true).putExtra("iconButton", true));
        addScene(scenes, R.string.track_options, glassAction()
            .putExtra("trackBackdrop", true).putExtra("trackMenu", true).putExtra("keyboardMenu", true));
        addScene(scenes, R.string.lab_refraction_test, new Intent(this, SmokeActivity.class));
        setContentView(scroll);
    }

    private Intent glassAction() {
        return new Intent(this, GlassButtonActivity.class).putExtra("glass", true);
    }

    private void addScene(LinearLayout scenes, int label, Intent intent) {
        Button choice = new Button(this);
        choice.setText(label);
        choice.setAllCaps(false);
        choice.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        choice.setMinHeight(dp(52));
        choice.setOnClickListener(view -> startActivity(intent));
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(8);
        scenes.addView(choice, layout);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
