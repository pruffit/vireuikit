package dev.vireuikit.androidlab;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;
import dev.vireuikit.controls.VireButton;

public final class ButtonActivity extends Activity {
    private int activations;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);

        VireButton action = new VireButton(this);
        action.setText(R.string.continue_action);
        VireButton disabled = new VireButton(this);
        disabled.setText(R.string.unavailable_action);
        disabled.setEnabled(false);
        TextView count = new TextView(this);

        View.OnClickListener activation = view -> {
            activations++;
            count.setText(getString(R.string.activation_count, activations));
        };
        action.setOnClickListener(activation);
        disabled.setOnClickListener(activation);
        count.setText(getString(R.string.activation_count, activations));

        for (View view : new View[]{action, disabled, count}) {
            root.addView(view, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        setContentView(root);
    }
}
