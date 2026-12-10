package dev.vireuikit.androidlab;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.RuntimeShader;
import android.graphics.drawable.GradientDrawable;
import android.text.Layout;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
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

/** Settled touch menu in the lab window. Its rows remain ordinary native buttons. */
final class TrackMenu {
    private final FrameLayout root;
    private final FrameLayout background;
    private final VireButton trigger;
    private final View lens;
    private final FrameLayout overlay;
    private final LinearLayout panel;
    private final Button next;
    private final GradientDrawable plainSurface = new GradientDrawable();
    private final RuntimeShader shader;
    private final ButtonLensWidths optics;
    private final OnBackInvokedDispatcher back;
    private final OnBackInvokedCallback dismiss = this::close;
    private final float density;
    private final boolean rawBackdrop;
    private final int backgroundImportance;
    private final int backgroundFocus;
    private boolean open;
    private FoldingFeature fold;
    private boolean glass;
    private int lensWidth;
    private int lensHeight;
    private int panelX;
    private int panelY;
    private int panelWidth;
    private int panelHeight;

    TrackMenu(Activity activity, FrameLayout root, FrameLayout background, VireButton trigger, View lens,
              boolean rawBackdrop, boolean backdropOnly, boolean longLabel, Runnable advance) {
        this.root = root;
        this.background = background;
        this.trigger = trigger;
        this.lens = lens;
        this.rawBackdrop = rawBackdrop;
        density = activity.getResources().getDisplayMetrics().density;
        backgroundImportance = background.getImportantForAccessibility();
        backgroundFocus = background.getDescendantFocusability();
        back = activity.getOnBackInvokedDispatcher();
        JSONObject profile = LensShader.readConfig(activity, "menu-lens.json");
        shader = LensShader.load(activity, profile, density, backdropOnly);
        optics = new ButtonLensWidths(profile);

        panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setFocusable(false);
        int padding = dp(TrackMenuModel.MENU_PADDING_DP);
        panel.setPadding(padding, padding, padding, padding);
        panel.setAccessibilityPaneTitle(activity.getText(R.string.track_options));
        plainSurface.setColor(Color.WHITE);
        plainSurface.setCornerRadius(dp(TrackMenuModel.MENU_RADIUS_DP));

        overlay = new FrameLayout(activity) {
            private boolean outsideDown;

            @Override
            public boolean dispatchTouchEvent(MotionEvent event) {
                int action = event.getActionMasked();
                if (action == MotionEvent.ACTION_DOWN) {
                    outsideDown = event.getX() < panel.getLeft() || event.getX() >= panel.getRight() ||
                        event.getY() < panel.getTop() || event.getY() >= panel.getBottom();
                }
                if (outsideDown) {
                    if (action == MotionEvent.ACTION_UP) close();
                } else {
                    super.dispatchTouchEvent(event);
                }
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) outsideDown = false;
                return true;
            }
        };
        overlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        overlay.setFocusable(false);
        overlay.setVisibility(View.GONE);
        root.addView(overlay, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        overlay.addView(panel, new FrameLayout.LayoutParams(0, 0, Gravity.TOP | Gravity.LEFT));

        next = item(activity, R.string.next_track);
        next.setOnClickListener(v -> {
            if (!open) return;
            close();
            advance.run();
        });
        Button disabled = item(activity, longLabel ? R.string.add_to_listening_queue : R.string.add_to_queue);
        disabled.setEnabled(false);
        disabled.setFocusable(false);
        panel.addView(next, new LinearLayout.LayoutParams(MATCH_PARENT, dp(TrackMenuModel.MENU_ROW_DP)));
        panel.addView(disabled, new LinearLayout.LayoutParams(MATCH_PARENT, dp(TrackMenuModel.MENU_ROW_DP)));
        root.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) updatePlacement();
        });
        root.getViewTreeObserver().addOnPreDrawListener(this::bindLens);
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
        if (open) placePanel(region);
    }

    private int fitTrigger(int position, int size, int start, int end) {
        if (position >= start && position + size <= end) return 0;
        int margin = dp(8);
        return Math.max(start + margin, Math.min(position, end - margin - size)) - position;
    }

    private Button item(Activity activity, int name) {
        Button item = new Button(activity);
        item.setText(name);
        item.setAllCaps(false);
        item.setSingleLine();
        item.setEllipsize(TextUtils.TruncateAt.END);
        item.setLetterSpacing(0);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setStateListAnimator(null);
        TypedValue ripple = new TypedValue();
        activity.getTheme().resolveAttribute(android.R.attr.selectableItemBackground, ripple, true);
        item.setBackgroundResource(ripple.resourceId);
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
        FrameLayout.LayoutParams layout = (FrameLayout.LayoutParams) panel.getLayoutParams();
        layout.width = box.width();
        layout.height = box.height();
        layout.leftMargin = box.left;
        layout.topMargin = box.top;
        panel.setLayoutParams(layout);
        Log.d("TrackMenuGeometry", "viewport=" + root.getWidth() + "," + root.getHeight() +
            " trigger=" + body.left + "," + body.top + "," + body.width() + "," + body.height() +
            " natural=" + naturalWidth + "," + naturalHeight +
            " panel=" + box.left + "," + box.top + "," + box.width() + "," + box.height() +
            " region=" + region.left + "," + region.top + "," + region.width() + "," + region.height());
    }

    void setGlass(boolean enabled) {
        glass = enabled;
        panel.setBackground(glass || rawBackdrop ? null : plainSurface);
        lensWidth = 0;
        root.invalidate();
    }

    void open() {
        if (open) return;
        open = true;
        updatePlacement();
        background.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        background.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        trigger.setVisibility(View.INVISIBLE);
        overlay.setVisibility(View.VISIBLE);
        if (!panel.isInTouchMode()) next.requestFocus();
        back.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, dismiss);
        lensWidth = 0;
    }

    boolean isOpen() {
        return open;
    }

    void close() {
        if (!open) return;
        open = false;
        back.unregisterOnBackInvokedCallback(dismiss);
        overlay.setVisibility(View.GONE);
        background.setImportantForAccessibility(backgroundImportance);
        background.setDescendantFocusability(backgroundFocus);
        trigger.setVisibility(View.VISIBLE);
        if (!trigger.isInTouchMode()) trigger.requestFocus();
    }

    private boolean bindLens() {
        if (!open || !glass || panel.getWidth() == 0 || lens.getWidth() == 0 || lens.getHeight() == 0) return true;
        int x = panel.getLeft();
        int y = panel.getTop();
        int width = panel.getWidth();
        int height = panel.getHeight();
        if (lens.getWidth() == lensWidth && lens.getHeight() == lensHeight &&
            x == panelX && y == panelY && width == panelWidth && height == panelHeight) return true;
        lensWidth = lens.getWidth();
        lensHeight = lens.getHeight();
        panelX = x;
        panelY = y;
        panelWidth = width;
        panelHeight = height;
        optics.apply(shader, width, density);
        shader.setFloatUniform("u_halfSize", width / 2f, height / 2f);
        shader.setFloatUniform("u_corner", Math.min(dp(TrackMenuModel.MENU_RADIUS_DP), Math.min(width, height) / 2f));
        lens.setRenderEffect(LensShader.effect(shader, lensWidth, lensHeight, x + width / 2f, y + height / 2f));
        return true;
    }

    private int dp(float value) {
        return Math.round(value * density);
    }
}
