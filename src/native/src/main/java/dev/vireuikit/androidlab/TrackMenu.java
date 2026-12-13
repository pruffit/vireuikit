package dev.vireuikit.androidlab;

import android.app.Activity;
import android.animation.ValueAnimator;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.RenderEffect;
import android.graphics.RuntimeShader;
import android.graphics.Shader;
import android.text.Layout;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.Choreographer;
import android.view.FocusFinder;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.window.layout.FoldingFeature;
import dev.vireuikit.controls.VireButton;
import org.json.JSONObject;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;

/** The menu carries the trigger's existing lens. Its rows remain ordinary native buttons. */
final class TrackMenu {
    private final FrameLayout root;
    private final FrameLayout background;
    private final VireButton trigger;
    private final View lens;
    private final FrameLayout overlay;
    private final LinearLayout panel;
    private final MenuKeyboard keyboard = new MenuKeyboard((long) TrackMenuModel.MENU_TYPEAHEAD_MS);
    private int requestedItem = -1;
    private boolean restoringItem;
    private int tabDirection;
    private boolean handledTab;
    private final View plainSurface;
    private final RuntimeShader shader;
    private final ButtonLensWidths optics;
    private final MenuMotionLens motionOptics;
    private final OnBackInvokedDispatcher back;
    private final OnBackInvokedCallback dismiss = this::close;
    private final float density;
    private final boolean rawBackdrop;
    private final int backgroundImportance;
    private final int backgroundFocus;
    private boolean open;
    private boolean keyboardFocusVisible;
    private boolean carrying;
    private boolean ready;
    private final boolean traceMotion;
    private final MenuMotion motion = new MenuMotion();
    private final Choreographer.FrameCallback animate = this::tick;
    private boolean posted;
    private boolean traceSourceCommit;
    private int reopenKey = KeyEvent.KEYCODE_UNKNOWN;
    private long lastFrame;
    private MenuMotion.Box source, target, regionBounds;
    private MenuMotion.Frame motionFrame;
    private double anchorX, anchorY;
    private FoldingFeature fold;
    private boolean glass;
    private int lensWidth;
    private int lensHeight;
    private MenuMotion.Frame drawn;

    TrackMenu(Activity activity, FrameLayout root, FrameLayout background, VireButton trigger, View lens,
              boolean rawBackdrop, boolean backdropOnly, boolean longLabel, Runnable advance) {
        this.root = root;
        this.background = background;
        this.trigger = trigger;
        this.lens = lens;
        this.rawBackdrop = rawBackdrop;
        traceMotion = activity.getIntent().getBooleanExtra("traceMenuMotion", false);
        density = activity.getResources().getDisplayMetrics().density;
        backgroundImportance = background.getImportantForAccessibility();
        backgroundFocus = background.getDescendantFocusability();
        back = activity.getOnBackInvokedDispatcher();
        JSONObject profile = LensShader.readConfig(activity, "menu-lens.json");
        shader = LensShader.load(activity, profile, density, backdropOnly);
        optics = new ButtonLensWidths(profile);
        motionOptics = new MenuMotionLens(profile);

        panel = new LinearLayout(activity) {
            @Override
            public boolean dispatchHoverEvent(MotionEvent event) {
                if (!ready) return false;
                boolean handled = super.dispatchHoverEvent(event);
                for (int i = 0; i < getChildCount(); i++) {
                    if (!row(i).hasPointerHover()) continue;
                    keyboard.resetTypeahead();
                    showRowFocus(false);
                    requestItemFocus(i);
                    break;
                }
                return handled;
            }
        };
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setFocusable(false);
        panel.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        panel.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        int padding = dp(TrackMenuModel.MENU_PADDING_DP);
        panel.setPadding(padding, padding, padding, padding);
        panel.setAccessibilityPaneTitle(activity.getText(R.string.track_options));
        plainSurface = new View(activity) {
            private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Path path = new Path();

            @Override
            protected void onDraw(Canvas canvas) {
                if (glass || rawBackdrop || motionFrame == null) return;
                fill.setColor(Color.WHITE);
                path.reset();
                add(motionFrame.body);
                if (motionFrame.merge != null) add(motionFrame.merge);
                int saved = canvas.save();
                canvas.clipRect((float) regionBounds.x, (float) regionBounds.y,
                    (float) (regionBounds.x + regionBounds.width), (float) (regionBounds.y + regionBounds.height));
                canvas.drawPath(path, fill);
                canvas.restoreToCount(saved);
            }

            private void add(MenuMotion.Box box) {
                float radius = (float) box.radius;
                path.addRoundRect(new RectF((float) box.x, (float) box.y, (float) (box.x + box.width),
                    (float) (box.y + box.height)), radius, radius, Path.Direction.CW);
            }
        };
        plainSurface.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);

        overlay = new FrameLayout(activity) {
            private boolean outsideDown;
            private boolean reopenDown;

            @Override
            public boolean dispatchTouchEvent(MotionEvent event) {
                int action = event.getActionMasked();
                if (!open) {
                    if (action == MotionEvent.ACTION_DOWN) reopenDown = hitsTrigger(event);
                    if (action == MotionEvent.ACTION_UP && reopenDown && hitsTrigger(event)) open();
                    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) reopenDown = false;
                    return true;
                }
                if (action == MotionEvent.ACTION_DOWN) {
                    outsideDown = event.getX() < panel.getLeft() || event.getX() >= panel.getRight() ||
                        event.getY() < panel.getTop() || event.getY() >= panel.getBottom();
                }
                if (outsideDown) {
                    if (action == MotionEvent.ACTION_UP) close();
                } else if (ready || action == MotionEvent.ACTION_CANCEL) {
                    super.dispatchTouchEvent(event);
                }
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) outsideDown = false;
                return true;
            }

            private boolean hitsTrigger(MotionEvent event) {
                return event.getX() >= trigger.getX() && event.getX() < trigger.getX() + trigger.getWidth() &&
                    event.getY() >= trigger.getY() && event.getY() < trigger.getY() + trigger.getHeight();
            }
        };
        overlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        // Keep focus inside a pointer-opened menu without selecting a row. Otherwise
        // ViewRoot consumes the first arrow on touch-mode exit and picks row zero.
        overlay.setFocusableInTouchMode(true);
        overlay.setDefaultFocusHighlightEnabled(false);
        overlay.setVisibility(View.GONE);
        root.addView(overlay, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        overlay.addView(plainSurface, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        overlay.addView(panel, new FrameLayout.LayoutParams(0, 0, Gravity.TOP | Gravity.LEFT));

        addRow(item(activity, R.string.next_track), advance);
        TrackMenuRow disabled = item(activity, longLabel ? R.string.add_to_listening_queue : R.string.add_to_queue);
        disabled.setEnabled(false);
        addRow(disabled, null);
        if (activity.getIntent().getBooleanExtra("keyboardMenu", false)) {
            addRow(item(activity, R.string.previous_track), advance);
        }
        root.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) updatePlacement();
        });
        root.getViewTreeObserver().addOnPreDrawListener(this::bindLens);
    }

    private void addRow(TrackMenuRow row, Runnable choose) {
        panel.addView(row, new LinearLayout.LayoutParams(MATCH_PARENT, dp(TrackMenuModel.MENU_ROW_DP)));
        if (choose != null) row.setOnClickListener(view -> {
            if (!open || !ready) return;
            close();
            choose.run();
        });
    }

    private TrackMenuRow row(int index) {
        return (TrackMenuRow) panel.getChildAt(index);
    }

    private boolean[] focusableRows() {
        boolean[] rows = new boolean[panel.getChildCount()];
        for (int i = 0; i < rows.length; i++) rows[i] = row(i).isEnabled() && row(i).isFocusable();
        return rows;
    }

    private int focusedItem() {
        return panel.indexOfChild(panel.findFocus());
    }

    void setFold(FoldingFeature feature) {
        fold = feature != null && feature.getState() == FoldingFeature.State.HALF_OPENED ? feature : null;
        if (root.isLaidOut()) updatePlacement();
    }

    private void updatePlacement() {
        Rect window = new Rect(0, 0, root.getWidth(), root.getHeight());
        Rect region = window;
        if (fold != null) {
            Rect hinge = new Rect(fold.getBounds());
            int[] location = new int[2];
            root.getLocationInWindow(location);
            hinge.offset(-location[0], -location[1]);
            region = TrackMenuPlacement.segment(window,
                new Rect(trigger.getLeft(), trigger.getTop(), trigger.getRight(), trigger.getBottom()), hinge,
                fold.getOrientation() == FoldingFeature.Orientation.HORIZONTAL,
                fold.getOcclusionType() == FoldingFeature.OcclusionType.FULL);
        }
        trigger.setTranslationX(fold == null ? 0 :
            fitTrigger(trigger.getLeft(), trigger.getWidth(), region.left, region.right));
        trigger.setTranslationY(fold == null ? 0 :
            fitTrigger(trigger.getTop(), trigger.getHeight(), region.top, region.bottom));
        if (carrying) placePanel(region);
    }

    private int fitTrigger(int position, int size, int start, int end) {
        if (position >= start && position + size <= end) return 0;
        int margin = dp(8);
        return Math.max(start + margin, Math.min(position, end - margin - size)) - position;
    }

    private TrackMenuRow item(Activity activity, int name) {
        TrackMenuRow item = new TrackMenuRow(activity);
        item.setOnFocusedRowDisabled(overlay::requestFocus);
        item.setText(name);
        item.setAllCaps(false);
        item.setSingleLine();
        item.setEllipsize(TextUtils.TruncateAt.END);
        item.setLetterSpacing(0);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setStateListAnimator(null);
        item.setPaddingRelative(dp(TrackMenuModel.MENU_LABEL_PAD_DP), 0,
            dp(TrackMenuModel.MENU_TRAILING_DP), 0);
        return item;
    }

    private void placePanel(Rect region) {
        int naturalContent = 0;
        for (int i = 0; i < panel.getChildCount(); i++) {
            Button item = (Button) panel.getChildAt(i);
            int intrinsic = (int) Math.ceil(Layout.getDesiredWidth(item.getText(), item.getPaint()))
                + item.getPaddingStart() + item.getPaddingEnd();
            naturalContent = Math.max(naturalContent, intrinsic);
        }
        int naturalWidth = naturalContent + panel.getPaddingLeft() + panel.getPaddingRight();
        int naturalHeight = panel.getChildCount() * dp(TrackMenuModel.MENU_ROW_DP) +
            panel.getPaddingTop() + panel.getPaddingBottom();
        Rect body = new Rect();
        trigger.copyRestingBodyBounds(body);
        body.offset(Math.round(trigger.getX()), Math.round(trigger.getY()));
        // The default menuPlacement inset is eight dp.
        Rect box = TrackMenuPlacement.placeInRegion(body, naturalWidth, naturalHeight, region, dp(8));
        boolean pinLeft = TrackMenuPlacement.pinsStart(body.left - region.left, body.right - region.left,
            box.width(), region.width(), dp(8));
        boolean pinTop = TrackMenuPlacement.pinsStart(body.top - region.top, body.bottom - region.top,
            box.height(), region.height(), dp(8));
        source = new MenuMotion.Box(body.left, body.top, body.width(), body.height(), body.height() / 2.0);
        target = new MenuMotion.Box(box.left, box.top, box.width(), box.height(), dp(TrackMenuModel.MENU_RADIUS_DP));
        regionBounds = new MenuMotion.Box(region.left, region.top, region.width(), region.height(), 0);
        lens.setClipBounds(region);
        anchorX = pinLeft ? box.left : box.right;
        anchorY = pinTop ? box.top : box.bottom;
        FrameLayout.LayoutParams layout = (FrameLayout.LayoutParams) panel.getLayoutParams();
        layout.width = box.width();
        layout.height = box.height();
        layout.leftMargin = box.left;
        layout.topMargin = box.top;
        panel.setLayoutParams(layout);
        paintMotion();
        Log.d("TrackMenuGeometry", "viewport=" + root.getWidth() + "," + root.getHeight() +
            " trigger=" + body.left + "," + body.top + "," + body.width() + "," + body.height() +
            " natural=" + naturalWidth + "," + naturalHeight +
            " panel=" + box.left + "," + box.top + "," + box.width() + "," + box.height() +
            " region=" + region.left + "," + region.top + "," + region.width() + "," + region.height());
    }

    void setGlass(boolean enabled) {
        glass = enabled;
        plainSurface.invalidate();
        lensWidth = 0;
        root.invalidate();
    }

    void open() {
        open(false, keyboardFocusVisible ? keyboard.move(MenuKeyboard.Move.FIRST, -1, focusableRows()) : -1);
    }

    void openImmediately() {
        open(true, -1);
    }

    void restoreOpen(int item) {
        if (open) return;
        restoringItem = true;
        open(true, item);
    }

    boolean shouldRestoreItemFocus() {
        return itemToRestore() >= 0;
    }

    int itemToRestore() {
        return ready ? focusedItem() : open ? initialItemFocus() : -1;
    }

    private int initialItemFocus() {
        if (restoringItem) return requestedItem;
        if (!keyboardFocusVisible || panel.isInTouchMode()) return -1;
        return requestedItem >= 0 ? requestedItem : keyboard.move(MenuKeyboard.Move.FIRST, -1, focusableRows());
    }

    boolean shouldRestoreTriggerFocus() {
        return carrying && !open && tabDirection == 0 && keyboardFocusVisible && !trigger.isInTouchMode();
    }

    int pendingTabDirection() {
        return tabDirection;
    }

    void continueTabFromTrigger(int direction) {
        if (!keyboardFocusVisible || trigger.isInTouchMode()) return;
        View next = direction == 0 ? null
            : FocusFinder.getInstance().findNextFocus(background, trigger, direction);
        if (next == null || !next.requestFocus()) trigger.requestFocus();
    }

    private void open(boolean instant, int item) {
        if (open) return;
        open = true;
        tabDirection = 0;
        requestedItem = item;
        keyboard.resetTypeahead();
        if (!carrying) {
            carrying = true;
            traceSourceCommit = traceMotion && !instant && ValueAnimator.areAnimatorsEnabled();
            background.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            background.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            trigger.setMenuCarried(true);
            overlay.setVisibility(View.VISIBLE);
            back.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, dismiss);
        }
        overlay.requestFocus();
        updatePlacement();
        lensWidth = 0;
        if (traceMotion) trace("handoff", 0, 0, false);
        run(instant);
    }

    boolean isOpen() {
        return open;
    }

    void setKeyboardFocusVisible(boolean visible) {
        keyboardFocusVisible = visible;
        for (int i = 0; i < panel.getChildCount(); i++) {
            TrackMenuRow row = row(i);
            if (visible && ready && row.hasPointerHover()) requestItemFocus(i);
            row.clearHover();
        }
        showRowFocus(visible);
        if (!visible) keyboard.resetTypeahead();
    }

    private void showRowFocus(boolean visible) {
        for (int i = 0; i < panel.getChildCount(); i++) row(i).setKeyboardFocusVisible(visible);
    }

    boolean handleNavigationKey(KeyEvent event) {
        if (open && event.getKeyCode() == KeyEvent.KEYCODE_ESCAPE) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) {
                // Escape does not leave touch mode by itself. Keep focus here until
                // the trigger has its body back, even when animations are disabled.
                if (overlay.isInTouchMode()) overlay.requestFocusFromTouch();
                close();
            }
            return true;
        }
        if (event.getKeyCode() == KeyEvent.KEYCODE_TAB) {
            if (handledTab) {
                if (event.getAction() == KeyEvent.ACTION_UP) handledTab = false;
                return true;
            }
            if (!open) return false;
            // ViewRoot may consume the down event when Tab takes the window out of touch mode.
            if (!event.isCanceled() && event.getRepeatCount() == 0) {
                handledTab = event.getAction() == KeyEvent.ACTION_DOWN;
                tabDirection = event.isShiftPressed() ? View.FOCUS_BACKWARD : View.FOCUS_FORWARD;
                close();
            }
            return true;
        }
        MenuKeyboard.Move direction;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_DOWN: direction = MenuKeyboard.Move.NEXT; break;
            case KeyEvent.KEYCODE_DPAD_UP: direction = MenuKeyboard.Move.PREVIOUS; break;
            case KeyEvent.KEYCODE_MOVE_HOME: direction = MenuKeyboard.Move.FIRST; break;
            case KeyEvent.KEYCODE_MOVE_END: direction = MenuKeyboard.Move.LAST; break;
            default: direction = null;
        }
        if (!open) {
            if (!trigger.hasFocus() && !carrying) return false;
            if (direction != MenuKeyboard.Move.NEXT && direction != MenuKeyboard.Move.PREVIOUS) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                MenuKeyboard.Move edge = direction == MenuKeyboard.Move.NEXT
                    ? MenuKeyboard.Move.FIRST : MenuKeyboard.Move.LAST;
                open(false, keyboard.move(edge, -1, focusableRows()));
            }
            return true;
        }
        int character = event.getUnicodeChar();
        boolean printable = character > 0 && !Character.isISOControl(character) &&
            !Character.isWhitespace(character) && Character.isValidCodePoint(character) &&
            !event.isCtrlPressed() && !event.isAltPressed() && !event.isMetaPressed();
        if (direction == null && !printable) return false;
        if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
        boolean[] focusable = focusableRows();
        int active = ready ? focusedItem() : requestedItem;
        int target;
        if (direction != null) {
            target = keyboard.move(direction, active, focusable);
        } else {
            String[] labels = new String[focusable.length];
            for (int i = 0; i < labels.length; i++) labels[i] = row(i).getText().toString();
            target = keyboard.type(new String(Character.toChars(character)), event.getEventTime(),
                active, labels, focusable);
        }
        if (ready) requestItemFocus(target);
        else if (target >= 0) requestedItem = target;
        if (traceMotion) Log.d("TrackMenuKeyboard", "key=" + event.getKeyCode() +
            " ready=" + ready + " active=" + active + " target=" + target);
        return true;
    }

    private void requestItemFocus(int item) {
        TrackMenuRow row = row(item);
        if (row != null && row.isEnabled() && !panel.isInTouchMode()) row.requestFocus();
    }

    boolean isCarrying() {
        return carrying;
    }

    boolean handleRetractingKey(KeyEvent event) {
        int key = event.getKeyCode();
        if (key != KeyEvent.KEYCODE_ENTER && key != KeyEvent.KEYCODE_NUMPAD_ENTER &&
            key != KeyEvent.KEYCODE_DPAD_CENTER && key != KeyEvent.KEYCODE_SPACE) return false;
        if (event.getAction() == KeyEvent.ACTION_DOWN && carrying && !open) {
            if (event.getRepeatCount() == 0) reopenKey = key;
            return true;
        }
        if (event.getAction() != KeyEvent.ACTION_UP || reopenKey != key) return false;
        reopenKey = KeyEvent.KEYCODE_UNKNOWN;
        if (!event.isCanceled() && !open) open();
        return true;
    }

    void close() {
        if (!open) return;
        open = false;
        setReady(false);
        run(false);
    }

    void dispose() {
        open = false;
        stopFrames();
        if (carrying) finishClose();
    }

    private void finishClose() {
        carrying = false;
        back.unregisterOnBackInvokedCallback(dismiss);
        overlay.setVisibility(View.GONE);
        background.setImportantForAccessibility(backgroundImportance);
        background.setDescendantFocusability(backgroundFocus);
        trigger.setMenuCarried(false);
        trigger.setAlpha(1f);
        trigger.setRenderEffect(null);
        lens.setClipBounds(null);
        continueTabFromTrigger(tabDirection);
        tabDirection = 0;
        root.invalidate();
    }

    private void run(boolean instant) {
        if (instant || !ValueAnimator.areAnimatorsEnabled()) {
            stopFrames();
            motion.step(0, open, true);
            paintMotion();
            if (traceMotion) trace("instant", 0, 0, false);
            if (!open) finishClose();
        } else if (!posted) {
            lastFrame = 0;
            postFrame();
        }
    }

    private void postFrame() {
        posted = true;
        Choreographer.getInstance().postFrameCallback(animate);
    }

    private void stopFrames() {
        Choreographer.getInstance().removeFrameCallback(animate);
        posted = false;
    }

    private void tick(long nanos) {
        posted = false;
        // Draw the carried trigger at its exact starting geometry before advancing the spring.
        double dt = lastFrame == 0 ? 0 : (nanos - lastFrame) / 1e9;
        lastFrame = nanos;
        boolean moving = motion.step(dt, open, !ValueAnimator.areAnimatorsEnabled());
        paintMotion();
        if (traceMotion) trace("frame", nanos, dt, moving);
        if (moving) postFrame();
        else if (!open) finishClose();
    }

    private void trace(String stage, long nanos, double dt, boolean moving) {
        MenuMotion.Box box = motionFrame.body;
        Log.d("TrackMenuMotion", "stage=" + stage + " time=" + nanos + " dt=" + dt +
            " open=" + open + " moving=" + moving + " box=" + box.x + "," + box.y + "," +
            box.width + "," + box.height + "," + box.radius + " anchor=" + anchorX + "," + anchorY +
            " merge=" + (motionFrame.merge != null) + " ink=" + motionFrame.outgoing + "," + motionFrame.incoming);
    }

    private void paintMotion() {
        motionFrame = motion.frame(source, target, anchorX, anchorY, regionBounds, density);
        MenuMotion.Box body = motionFrame.body;
        panel.setClipBounds(new Rect((int) Math.floor(body.x - target.x), (int) Math.floor(body.y - target.y),
            (int) Math.ceil(body.x + body.width - target.x), (int) Math.ceil(body.y + body.height - target.y)));
        panel.setAlpha((float) Math.min(1, motionFrame.incoming * 2));
        trigger.setCarriedLabelAlpha((float) motionFrame.outgoing);
        blur(panel, motionFrame.incoming, 8);
        blur(trigger, motionFrame.outgoing, 4);
        if (open && motionFrame.incoming >= 1) setReady(true);
        plainSurface.invalidate();
        root.invalidate();
    }

    private void blur(View view, double focus, int maxDp) {
        float amount = (float) ((1 - focus) * maxDp * density);
        view.setRenderEffect(amount > 0.1f && focus > 0
            ? RenderEffect.createBlurEffect(amount, amount, Shader.TileMode.DECAL) : null);
    }

    private void setReady(boolean visible) {
        if (visible == ready) return;
        ready = visible;
        panel.setImportantForAccessibility(ready ? View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            : View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        panel.setDescendantFocusability(ready ? ViewGroup.FOCUS_AFTER_DESCENDANTS : ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        if (!ready) for (int i = 0; i < panel.getChildCount(); i++) row(i).clearHover();
        else {
            requestItemFocus(initialItemFocus());
            restoringItem = false;
        }
    }

    private boolean bindLens() {
        if (!carrying || !glass || motionFrame == null || lens.getWidth() == 0 || lens.getHeight() == 0) return true;
        if (lens.getWidth() == lensWidth && lens.getHeight() == lensHeight && drawn == motionFrame) return true;
        lensWidth = lens.getWidth();
        lensHeight = lens.getHeight();
        drawn = motionFrame;
        MenuMotion.Box body = drawn.body;
        MenuMotion.Box merge = drawn.merge;
        motionOptics.apply(shader, drawn, density);
        if (panel.getChildCount() == 2 && body.width == target.width && body.height == target.height && drawn.activity == 0) {
            optics.apply(shader, (int) body.width, density);
        }
        shader.setFloatUniform("u_halfSize", (float) body.width / 2, (float) body.height / 2);
        shader.setFloatUniform("u_corner", (float) Math.min(body.radius, body.halfMin()));
        shader.setFloatUniform("u_morphK", merge == null ? 0f : (float) drawn.smoothing);
        if (merge != null) {
            shader.setFloatUniform("u_morphOffset", (float) (merge.centerX() - body.centerX()),
                (float) (merge.centerY() - body.centerY()));
            shader.setFloatUniform("u_morphHalf", (float) merge.width / 2, (float) merge.height / 2);
            shader.setFloatUniform("u_morphCorner", (float) merge.radius);
        }
        lens.setRenderEffect(LensShader.effect(shader, lensWidth, lensHeight, (float) body.centerX(), (float) body.centerY()));
        if (traceSourceCommit) {
            traceSourceCommit = false;
            String geometry = body.x + "," + body.y + "," + body.width + "," + body.height + "," + body.radius;
            boolean merged = merge != null;
            root.getViewTreeObserver().registerFrameCommitCallback(() ->
                Log.d("TrackMenuMotion", "firstGlassCommit=" + geometry + " merge=" + merged));
        }
        return true;
    }

    private int dp(float value) {
        return Math.round(value * density);
    }
}
