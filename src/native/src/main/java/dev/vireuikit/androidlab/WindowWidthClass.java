package dev.vireuikit.androidlab;

/** Android projection of the kit's window width classes, using app layout dp. */
enum WindowWidthClass {
    COMPACT, MEDIUM, EXPANDED, LARGE, XLARGE;

    static WindowWidthClass fromDp(float width) {
        if (width >= WindowWidthBreakpoints.XLARGE) return XLARGE;
        if (width >= WindowWidthBreakpoints.LARGE) return LARGE;
        if (width >= WindowWidthBreakpoints.EXPANDED) return EXPANDED;
        if (width >= WindowWidthBreakpoints.MEDIUM) return MEDIUM;
        return COMPACT;
    }
}
