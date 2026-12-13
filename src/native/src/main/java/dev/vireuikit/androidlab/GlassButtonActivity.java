package dev.vireuikit.androidlab;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RuntimeShader;
import android.graphics.drawable.BitmapDrawable;
import android.os.Bundle;
import android.util.Log;
import android.view.Choreographer;
import android.view.Gravity;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.core.util.Consumer;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import dev.vireuikit.controls.VireButton;
import dev.vireuikit.controls.VireIconButton;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Objects;
import java.util.Locale;
import java.util.EnumMap;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** Lab-only lens on a real VireButton over a known backdrop. */
public final class GlassButtonActivity extends Activity {
    private static final int PAPER = 0xffeeeeee;
    private int activations;
    private TrackMenu menu;
    private VireButton action;
    private View source;
    private View glass;
    private final EnumMap<VireButton.MaterialState, LensState> profiles = new EnumMap<>(VireButton.MaterialState.class);
    private final Rect lastLensBounds = new Rect();
    private FingerContact fingerContact;
    private TrackBackdrop trackState;
    private CheckBox glassToggle;
    private Bundle pendingPlacement;
    private boolean layoutReady;
    private boolean foldReported;
    private boolean keyboardFocusVisible;
    private WindowInfoTrackerCallbackAdapter windowInfo;
    private final Consumer<WindowLayoutInfo> foldChanged = this::applyFold;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) activations = state.getInt("activations");
        float density = getResources().getDisplayMetrics().density;
        boolean reverseStripes = getIntent().getBooleanExtra("reverseStripes", false);
        boolean trackBackdrop = getIntent().getBooleanExtra("trackBackdrop", false);
        boolean trackMenu = trackBackdrop && getIntent().getBooleanExtra("trackMenu", false);
        boolean edgeMenu = trackMenu && getIntent().getBooleanExtra("edgeMenu", false);
        boolean iconButton = trackBackdrop && !trackMenu && getIntent().getBooleanExtra("iconButton", false);
        boolean rawBackdrop = trackBackdrop && getIntent().getBooleanExtra("rawBackdrop", false);
        FrameLayout root = new FrameLayout(this);
        FrameLayout scene = trackMenu ? new FrameLayout(this) : root;
        if (scene != root) root.addView(scene, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        TrackBackdrop tracks = trackBackdrop ? new TrackBackdrop(this) : null;
        trackState = tracks;
        if (tracks != null && state != null) tracks.select(state.getBoolean("secondTrack"));
        source = tracks != null ? tracks : new StripeView(this, reverseStripes);
        scene.addView(source, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        glass = tracks != null ? tracks.replayView() : new StripeView(this, reverseStripes);
        glass.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        scene.addView(glass, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));

        action = iconButton
            ? new VireIconButton(this, getDrawable(R.drawable.ic_next_track), getText(R.string.next_track))
            : new VireButton(this);
        action.setKeyboardFocusVisible(false);
        int label = getIntent().getBooleanExtra("shortLabel", false)
            ? R.string.play_action : R.string.continue_action;
        if (!iconButton) action.setText(trackMenu ? R.string.track_options : trackBackdrop ? R.string.next_track : label);
        FrameLayout.LayoutParams actionBounds = wrap(edgeMenu ? Gravity.BOTTOM | Gravity.END : Gravity.CENTER);
        if (edgeMenu) {
            actionBounds.setMarginEnd(Math.round(12 * density));
            actionBounds.bottomMargin = Math.round(88 * density);
        }
        scene.addView(action, actionBounds);

        TextView count = new TextView(this);
        count.setBackgroundColor(PAPER);
        count.setText(getString(R.string.activation_count, activations));
        Runnable advance = () -> {
            if (tracks != null) tracks.advance();
            count.setText(getString(R.string.activation_count, ++activations));
        };
        FrameLayout.LayoutParams counter = wrap(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        counter.bottomMargin = Math.round(64 * density);
        scene.addView(count, counter);

        CheckBox toggle = new CheckBox(this);
        glassToggle = toggle;
        toggle.setText(R.string.glass_toggle);
        toggle.setBackgroundColor(PAPER);
        FrameLayout.LayoutParams control = wrap(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        control.topMargin = Math.round(48 * density);
        scene.addView(toggle, control);

        boolean backdropOnly = getIntent().getBooleanExtra("backdropOnly", false);
        JSONObject lens = LensShader.readConfig(this, iconButton ? "icon-lens.json" : "button-lens.json");
        profiles.put(VireButton.MaterialState.REST, new LensState(this, lens, "rest", density, backdropOnly));
        profiles.put(VireButton.MaterialState.HOVER, new LensState(this, lens, "hover", density, backdropOnly));
        profiles.put(VireButton.MaterialState.PRESS, new LensState(this, lens, "held", density, backdropOnly));
        if (!trackMenu && !backdropOnly && !rawBackdrop) {
            fingerContact = new FingerContact(action, glass, getIntent().getBooleanExtra("traceFingerContact", false));
            action.setOnTouchListener(fingerContact);
        }
        bindLens(root, density);
        if (trackMenu) {
            menu = new TrackMenu(this, root, scene, action, glass, rawBackdrop, backdropOnly, edgeMenu, advance);
            windowInfo = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(this));
            action.setOnClickListener(view -> menu.open());
            if (getIntent().getBooleanExtra("widthClass", false)) showWindowClass(root, scene);
        } else {
            action.setOnClickListener(view -> advance.run());
        }
        boolean startWithGlass = backdropOnly || getIntent().getBooleanExtra("glass", false);
        boolean enabled = state == null ? startWithGlass : state.getBoolean("glass", startWithGlass);
        toggle.setChecked(enabled);
        showGlass(action, glass, tracks, enabled, rawBackdrop);
        toggle.setOnCheckedChangeListener((view, checked) -> showGlass(action, glass, tracks, checked, rawBackdrop));
        setContentView(root);
        if (state != null) restoreFocusAndMenu(root, state);
        if (state == null && menu != null && getIntent().getBooleanExtra("measureMenu", false)) {
            root.postDelayed(() -> {
                if (!hasWindowFocus() || isFinishing()) return;
                menu.openImmediately();
                boolean everyVsync = getIntent().getBooleanExtra("measureEveryVsync", false);
                new MenuFrameRun(Objects.requireNonNull(tracks), enabled, everyVsync).start();
            }, 500);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt("activations", activations);
        out.putBoolean("secondTrack", trackState != null && trackState.selectedSecondTrack());
        out.putBoolean("glass", glassToggle.isChecked());
        out.putBoolean("keyboardFocusVisible", keyboardFocusVisible);
        out.putBoolean("triggerFocused", pendingPlacement != null
            ? pendingPlacement.getBoolean("triggerFocused")
            : action.hasFocus() || (menu != null && menu.shouldRestoreTriggerFocus()));
        out.putInt("menuTabDirection", pendingPlacement != null ? pendingPlacement.getInt("menuTabDirection")
            : menu == null ? 0 : menu.pendingTabDirection());
        out.putBoolean("menuOpen", pendingPlacement != null
            ? pendingPlacement.getBoolean("menuOpen") : menu != null && menu.isOpen());
        out.putBoolean("itemFocused", pendingPlacement != null
            ? pendingPlacement.getBoolean("itemFocused") : menu != null && menu.shouldRestoreItemFocus());
        out.putInt("focusedMenuItem", pendingPlacement != null
            ? pendingPlacement.getInt("focusedMenuItem", pendingPlacement.getBoolean("itemFocused") ? 0 : -1)
            : menu == null ? -1 : menu.itemToRestore());
    }

    private void restoreFocusAndMenu(FrameLayout root, Bundle state) {
        pendingPlacement = state;
        setKeyboardFocusVisible(state.getBoolean("keyboardFocusVisible"));
        root.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View view, int left, int top, int right, int bottom,
                                       int oldLeft, int oldTop, int oldRight, int oldBottom) {
                if (right == left || bottom == top) return;
                root.removeOnLayoutChangeListener(this);
                layoutReady = true;
                restorePlacementWhenReady();
            }
        });
    }

    private void restorePlacementWhenReady() {
        if (pendingPlacement == null || !layoutReady) return;
        if (menu != null && pendingPlacement.getBoolean("menuOpen")) {
            // Wait for this window's actual feature report, including an empty fold list.
            if (!foldReported) return;
            int previous = pendingPlacement.getBoolean("itemFocused") ? 0 : -1;
            menu.restoreOpen(pendingPlacement.getInt("focusedMenuItem", previous));
        } else if (menu != null && pendingPlacement.getInt("menuTabDirection") != 0) {
            menu.continueTabFromTrigger(pendingPlacement.getInt("menuTabDirection"));
        } else if (pendingPlacement.getBoolean("triggerFocused") && keyboardFocusVisible) {
            action.requestFocus();
        }
        pendingPlacement = null;
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (windowInfo != null) windowInfo.addWindowLayoutInfoListener(this, getMainExecutor(), foldChanged);
    }

    @Override
    protected void onStop() {
        if (fingerContact != null) fingerContact.reset();
        if (windowInfo != null) windowInfo.removeWindowLayoutInfoListener(foldChanged);
        super.onStop();
    }

    private void applyFold(WindowLayoutInfo info) {
        for (DisplayFeature display : info.getDisplayFeatures()) {
            if (display instanceof FoldingFeature) {
                FoldingFeature feature = (FoldingFeature) display;
                Rect fold = feature.getBounds();
                Log.d("TrackMenuPosture", "state=" + feature.getState() + " orientation=" + feature.getOrientation() +
                    " occlusion=" + feature.getOcclusionType() + " fold=" + fold.left + "," + fold.top + "," +
                    fold.width() + "," + fold.height());
                menu.setFold(feature);
                foldReported = true;
                restorePlacementWhenReady();
                return;
            }
        }
        Log.d("TrackMenuPosture", "state=NO_FOLD");
        menu.setFold(null);
        foldReported = true;
        restorePlacementWhenReady();
    }

    private final class MenuFrameRun implements Choreographer.VsyncCallback {
        private static final int WARMUP = 24;
        private static final int SAMPLES = 80;
        private final TrackBackdrop tracks;
        private final boolean glass;
        private final int stride;
        private final long[] vsyncIds = new long[SAMPLES];
        private final long[] frameTimes = new long[SAMPLES];
        private final long[] callbackTimes = new long[SAMPLES];
        private int ticks;
        private int updates;

        MenuFrameRun(TrackBackdrop tracks, boolean glass, boolean everyVsync) {
            this.tracks = tracks;
            this.glass = glass;
            stride = everyVsync ? 1 : 4;
        }

        void start() {
            Choreographer.getInstance().postVsyncCallback(this);
        }

        @Override
        public void onVsync(Choreographer.FrameData frame) {
            if (!hasWindowFocus() || !menu.isOpen() || isFinishing()) return;
            if (++ticks % stride == 0) {
                if (updates >= WARMUP) {
                    int sample = updates - WARMUP;
                    vsyncIds[sample] = frame.getPreferredFrameTimeline().getVsyncId();
                    frameTimes[sample] = frame.getFrameTimeNanos();
                    callbackTimes[sample] = System.nanoTime();
                }
                tracks.advance();
                if (++updates == WARMUP + SAMPLES) {
                    tracks.postDelayed(() -> {
                        Log.i("MenuFrameRun", "glass=" + glass + " warmup=" + WARMUP + " stride=" + stride +
                            " ids=" + java.util.Arrays.toString(vsyncIds) +
                            " times=" + java.util.Arrays.toString(frameTimes));
                        Log.i("MenuFrameRun", "callbacks=" + java.util.Arrays.toString(callbackTimes));
                    }, 200);
                    return;
                }
            }
            start();
        }
    }

    private void showWindowClass(FrameLayout root, FrameLayout scene) {
        TextView status = new TextView(this);
        FrameLayout.LayoutParams placement = wrap(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        placement.topMargin = Math.round(100 * getResources().getDisplayMetrics().density);
        scene.addView(status, placement);
        root.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int width = right - left;
            if (width <= 0 || width == oldRight - oldLeft) return;
            float density = view.getResources().getDisplayMetrics().density;
            float widthDp = width / density;
            String widthClass = WindowWidthClass.fromDp(widthDp).name().toLowerCase(Locale.ROOT);
            status.setText(getString(R.string.window_width_class, widthClass));
            Log.d("WindowWidthClass", "widthPx=" + width + " density=" + density +
                " widthDp=" + widthDp + " class=" + widthClass);
        });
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

    /** Static image scene. The host supplies the VireGlass sample and ink together. */
    void showBackdrop(Bitmap image, JSONObject sample) {
        if (trackState != null) throw new IllegalStateException("Cannot replace the live track");
        source.setForeground(new BitmapDrawable(getResources(), image));
        glass.setForeground(new BitmapDrawable(getResources(), image));
        try {
            boolean lightInk = sample.getBoolean("lightInk");
            action.setTextColor(lightInk ? Color.WHITE : Color.BLACK);
            for (LensState state : profiles.values()) {
                state.shader.setFloatUniform("u_ink", lightInk ? 1f : 0f);
                state.shader.setFloatUniform("u_probeLuma", (float) sample.getDouble("luma"));
                state.shader.setFloatUniform("u_probeBusy", (float) sample.getDouble("busy"));
                state.shader.setFloatUniform("u_probeRange", (float) sample.getDouble("lo"), (float) sample.getDouble("hi"));
                state.shader.setFloatUniform("u_probe", (float) sample.getDouble("r"),
                    (float) sample.getDouble("g"), (float) sample.getDouble("b"));
            }
        } catch (JSONException e) {
            throw new IllegalArgumentException("Invalid backdrop sample", e);
        }
        lastLensBounds.setEmpty();
    }

    private void bindLens(FrameLayout root, float density) {
        Rect bounds = new Rect();
        Rect previous = lastLensBounds;
        int[] previousScene = new int[3];
        long[] previousContact = {-1};
        root.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (glass.getVisibility() != View.VISIBLE || action.getVisibility() != View.VISIBLE ||
                (menu != null && menu.isCarrying())) {
                previous.setEmpty();
                return true;
            }
            action.copyBodyBounds(bounds);
            bounds.offset(Math.round(action.getX()), Math.round(action.getY()));
            int width = glass.getWidth();
            int height = glass.getHeight();
            if (bounds.isEmpty() || width <= 0 || height <= 0) return true;
            VireButton.MaterialState material = action.materialState();
            int state = material.ordinal();
            long contactRevision = fingerContact == null ? 0 : fingerContact.revision();
            boolean materialChanged = state != previousScene[2] || bounds.width() != previous.width();
            if (materialChanged || !bounds.equals(previous) ||
                width != previousScene[0] || height != previousScene[1] || contactRevision != previousContact[0]) {
                LensState lens = profiles.get(material);
                RuntimeShader shader = lens.shader;
                if (materialChanged) lens.optics.apply(shader, bounds.width(), density);
                float halfW = bounds.width() / 2f;
                float halfH = bounds.height() / 2f;
                if (fingerContact == null) {
                    shader.setFloatUniform("u_halfSize", halfW, halfH);
                    shader.setFloatUniform("u_corner", Math.min(halfW, halfH));
                } else {
                    fingerContact.apply(shader, halfW, halfH);
                }
                glass.setRenderEffect(LensShader.effect(shader, width, height,
                    bounds.exactCenterX(), bounds.exactCenterY()));
                previous.set(bounds);
                previousScene[0] = width;
                previousScene[1] = height;
                previousScene[2] = state;
                previousContact[0] = contactRevision;
            }
            return true;
        });
    }

    private void showGlass(VireButton action, View glass, TrackBackdrop tracks,
                                  boolean enabled, boolean rawBackdrop) {
        action.setPlainBodyVisible(!enabled && !rawBackdrop);
        if (!enabled && fingerContact != null) fingerContact.reset();
        if (tracks != null) tracks.setCaptureEnabled(enabled);
        if (menu != null) menu.setGlass(enabled);
        glass.setVisibility(enabled ? View.VISIBLE : View.INVISIBLE);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // Android can consume the first navigation down event while leaving touch mode.
        // Virtual key events can arrive without a source. Keep non-system keys
        // on the keyboard path without treating Android Back as navigation.
        if (event.isFromSource(InputDevice.SOURCE_KEYBOARD) || event.isFromSource(InputDevice.SOURCE_DPAD)
            || (menu != null && event.getSource() == InputDevice.SOURCE_UNKNOWN && !event.isSystem())) {
            setKeyboardFocusVisible(true);
        }
        if (menu != null && menu.handleRetractingKey(event)) return true;
        if (menu != null && menu.handleNavigationKey(event)) return true;
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) setKeyboardFocusVisible(false);
        return super.dispatchTouchEvent(event);
    }

    private void setKeyboardFocusVisible(boolean visible) {
        keyboardFocusVisible = visible;
        if (action != null) action.setKeyboardFocusVisible(visible);
        if (menu != null) menu.setKeyboardFocusVisible(visible);
    }

    @Override
    protected void onDestroy() {
        if (menu != null) menu.dispose();
        super.onDestroy();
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
