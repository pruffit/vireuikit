package dev.vireuikit.androidlab;

import android.graphics.Rect;

/** Pixel projection of the default menuPlacement policy in src/kit/menu.ts. */
final class TrackMenuPlacement {
    static Rect place(Rect trigger, int naturalWidth, int naturalHeight, int width, int height, int margin) {
        int menuWidth = Math.max(0, Math.min(naturalWidth, width - 2 * margin));
        int menuHeight = Math.max(0, Math.min(naturalHeight, height - 2 * margin));
        int left = axis(trigger.left, trigger.right, menuWidth, width, margin);
        int top = axis(trigger.top, trigger.bottom, menuHeight, height, margin);
        return new Rect(left, top, left + menuWidth, top + menuHeight);
    }

    private static int axis(int start, int end, int size, int viewport, int margin) {
        int preferred = pinsStart(start, end, size, viewport, margin) ? start : end - size;
        int max = viewport - margin - size;
        return Math.min(Math.max(preferred, margin), Math.max(margin, max));
    }

    static boolean pinsStart(int start, int end, int size, int viewport, int margin) {
        boolean nearStart = start + end <= viewport;
        int preferred = nearStart ? start : end - size;
        int other = nearStart ? end - size : start;
        int max = viewport - margin - size;
        return !fits(preferred, margin, max) && fits(other, margin, max) ? !nearStart : nearStart;
    }

    private static boolean fits(int value, int min, int max) {
        return value >= min && value <= max;
    }

    static Rect placeInRegion(Rect trigger, int naturalWidth, int naturalHeight, Rect region, int margin) {
        Rect local = new Rect(trigger);
        local.offset(-region.left, -region.top);
        Rect panel = place(local, naturalWidth, naturalHeight, region.width(), region.height(), margin);
        panel.offset(region.left, region.top);
        return panel;
    }

    /** Project the kit's windowSegments and segmentOf for an axis-aligned fold. */
    static Rect segment(Rect window, Rect trigger, Rect fold, boolean horizontal, boolean occluding) {
        int span = horizontal ? window.height() : window.width();
        int lo = Math.max(0, Math.min(span, horizontal ? fold.top : fold.left));
        int hi = Math.max(lo, Math.min(span, lo + (horizontal ? fold.height() : fold.width())));
        int end = occluding ? lo : (lo + hi) / 2;
        int start = occluding ? hi : end;
        float center = horizontal ? trigger.exactCenterY() : trigger.exactCenterX();
        int startEdge = horizontal ? trigger.top : trigger.left;
        int endEdge = horizontal ? trigger.bottom : trigger.right;
        boolean leading = center < end || (center < start &&
            Math.max(0, end - startEdge) >= Math.max(0, endEdge - start));
        if (start >= span && end > 0) leading = true;
        if (end == 0) leading = false;
        if ((leading && end == 0) || (!leading && start >= span)) return window;
        return horizontal
            ? new Rect(0, leading ? 0 : start, window.width(), leading ? end : span)
            : new Rect(leading ? 0 : start, 0, leading ? end : span, window.height());
    }
}
