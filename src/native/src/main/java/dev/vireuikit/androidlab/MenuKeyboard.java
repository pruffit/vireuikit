package dev.vireuikit.androidlab;

import java.util.Locale;

/** Java projection of the native-focusable cases in kit stepMenu(). */
final class MenuKeyboard {
    enum Move { NEXT, PREVIOUS, FIRST, LAST }

    private final long typeaheadMillis;
    private String typed = "";
    private long typedAt;

    MenuKeyboard(long typeaheadMillis) {
        this.typeaheadMillis = typeaheadMillis;
    }

    int move(Move direction, int active, boolean[] focusable) {
        int next;
        switch (direction) {
            case FIRST: next = seek(-1, 1, focusable); break;
            case LAST: next = seek(focusable.length, -1, focusable); break;
            case PREVIOUS: next = seek(active < 0 ? focusable.length : active, -1, focusable); break;
            default: next = seek(active, 1, focusable);
        }
        if (next >= 0) resetTypeahead();
        return next;
    }

    int type(String key, long time, int active, String[] labels, boolean[] focusable) {
        if (time - typedAt > typeaheadMillis) resetTypeahead();
        typed += key.toLowerCase(Locale.ROOT);
        typedAt = time;
        int first = typed.codePointAt(0);
        boolean repeated = typed.codePointCount(0, typed.length()) > 1 &&
            typed.codePoints().allMatch(code -> code == first);
        String prefix = repeated ? new String(Character.toChars(first)) : typed;
        int start = prefix.codePointCount(0, prefix.length()) > 1 ? active - 1 : active;
        for (int step = 1; step <= labels.length; step++) {
            int index = Math.floorMod(start + step, labels.length);
            if (focusable[index] && labels[index].trim().toLowerCase(Locale.ROOT).startsWith(prefix)) return index;
        }
        return -1;
    }

    void resetTypeahead() {
        typed = "";
    }

    private static int seek(int active, int direction, boolean[] focusable) {
        for (int step = 1; step <= focusable.length; step++) {
            int index = Math.floorMod(active + direction * step, focusable.length);
            if (focusable[index]) return index;
        }
        return -1;
    }
}
