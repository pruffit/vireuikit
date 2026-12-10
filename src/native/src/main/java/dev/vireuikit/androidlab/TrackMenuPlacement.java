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
        boolean nearStart = start + end <= viewport;
        int preferred = nearStart ? start : end - size;
        int other = nearStart ? end - size : start;
        int max = viewport - margin - size;
        if (!fits(preferred, margin, max) && fits(other, margin, max)) preferred = other;
        return Math.min(Math.max(preferred, margin), Math.max(margin, max));
    }

    private static boolean fits(int value, int min, int max) {
        return value >= min && value <= max;
    }
}
