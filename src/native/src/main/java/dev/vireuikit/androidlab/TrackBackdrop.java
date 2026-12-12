package dev.vireuikit.androidlab;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.RenderNode;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** Owns the visible native track row and, while glass is on, its recorded display list. */
final class TrackBackdrop extends FrameLayout {
    private final RenderNode displayList = new RenderNode("VireUIKit track backdrop");
    private final View replay;
    private final View artwork;
    private final TextView title;
    private final TextView subtitle;
    private final TextView duration;
    private boolean captureEnabled;
    private boolean needsRecording = true;
    private boolean nextTrack;

    TrackBackdrop(Context context) {
        super(context);
        replay = new View(context) {
            @Override
            protected void onDraw(Canvas canvas) {
                if (canvas.isHardwareAccelerated() && displayList.hasDisplayList()) {
                    canvas.drawRenderNode(displayList);
                }
            }
        };
        replay.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);

        setBackgroundColor(0xffeff2f5);
        LinearLayout row = new LinearLayout(context);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(16), 0, dp(16), 0);
        row.setBackground(panel(Color.WHITE, 16));
        LayoutParams rowBounds = new LayoutParams(MATCH_PARENT, dp(76), Gravity.CENTER);
        rowBounds.setMarginStart(dp(16));
        rowBounds.setMarginEnd(dp(16));
        addView(row, rowBounds);

        artwork = new View(context);
        row.addView(artwork, new LinearLayout.LayoutParams(dp(46), dp(46)));
        LinearLayout copy = new LinearLayout(context);
        copy.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams copyBounds = new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f);
        copyBounds.setMarginStart(dp(12));
        copyBounds.setMarginEnd(dp(8));
        row.addView(copy, copyBounds);

        title = new TextView(context);
        title.setTextColor(0xff202733);
        title.setTextSize(15);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setSingleLine();
        copy.addView(title);

        subtitle = new TextView(context);
        subtitle.setTextColor(0xff49566a);
        subtitle.setTextSize(13);
        subtitle.setSingleLine();
        copy.addView(subtitle);

        duration = new TextView(context);
        duration.setTextColor(0xff49566a);
        duration.setTextSize(13);
        row.addView(duration, new LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT));
        showTrack();
    }

    View replayView() {
        return replay;
    }

    void setCaptureEnabled(boolean enabled) {
        if (captureEnabled == enabled) return;
        captureEnabled = enabled;
        if (enabled) markDirty();
    }

    void advance() {
        select(!nextTrack);
    }

    boolean selectedSecondTrack() {
        return nextTrack;
    }

    void select(boolean secondTrack) {
        if (nextTrack == secondTrack) return;
        nextTrack = secondTrack;
        showTrack();
    }

    private void showTrack() {
        artwork.setBackground(panel(nextTrack ? 0xff765fa7 : 0xff238481, 9));
        title.setText(nextTrack ? R.string.track_night_bus : R.string.track_northbound);
        subtitle.setText(nextTrack ? R.string.track_signal_coast : R.string.track_field_notes);
        duration.setText(nextTrack ? R.string.track_night_duration : R.string.track_north_duration);
        markDirty();
    }

    @Override
    public void onDescendantInvalidated(View child, View target) {
        super.onDescendantInvalidated(child, target);
        markDirty();
    }

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        markDirty();
    }

    private void markDirty() {
        needsRecording = true;
        if (captureEnabled) {
            invalidate();
            replay.invalidate();
        }
    }

    @Override
    protected void dispatchDraw(Canvas canvas) {
        int width = getWidth();
        int height = getHeight();
        if (captureEnabled && needsRecording && canvas.isHardwareAccelerated() && width > 0 && height > 0) {
            displayList.setPosition(0, 0, width, height);
            Canvas recording = displayList.beginRecording(width, height);
            try {
                getBackground().draw(recording);
                super.dispatchDraw(recording);
            } finally {
                displayList.endRecording();
            }
            needsRecording = false;
        }
        super.dispatchDraw(canvas);
    }

    private GradientDrawable panel(int color, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color);
        background.setCornerRadius(dp(radius));
        return background;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
