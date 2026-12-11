package dev.vireuikit.androidlab;

/** Pixel-space projection of stepGrowth and menuSurfaceFrame from the kit. */
final class MenuMotion {
    static final class Box {
        final double x, y, width, height, radius;

        Box(double x, double y, double width, double height, double radius) {
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.radius = radius;
        }

        double centerX() { return x + width / 2; }
        double centerY() { return y + height / 2; }

        static Box centered(double x, double y, double width, double height, double radius) {
            return new Box(x - width / 2, y - height / 2, width, height, radius);
        }

        double halfMin() { return Math.min(width, height) / 2; }
    }

    static final class Frame {
        final Box body;
        final Box merge;
        final double smoothing, outgoing, incoming, activity;

        Frame(Box body, Box merge, double smoothing, double outgoing, double incoming, double activity) {
            this.body = body;
            this.merge = merge;
            this.smoothing = smoothing;
            this.outgoing = outgoing;
            this.incoming = incoming;
            this.activity = activity;
        }
    }

    private static final class Spring {
        double value, velocity, target;

        boolean step(double dt, double response, double damping, boolean instant) {
            if (instant) {
                value = target;
                velocity = 0;
                return false;
            }
            double frequency = 2 * Math.PI / response;
            for (double left = Math.min(dt, 0.05); left > 0; left -= 1.0 / 240) {
                double h = Math.min(left, 1.0 / 240);
                velocity += (frequency * frequency * (target - value) - 2 * damping * frequency * velocity) * h;
                value += velocity * h;
            }
            if (Math.abs(target - value) >= 1e-3 || Math.abs(velocity) >= 1e-2) return true;
            value = target;
            velocity = 0;
            return false;
        }
    }

    private final Spring shrink = new Spring();
    private final Spring grow = new Spring();

    boolean step(double dt, boolean open, boolean instant) {
        // The build supplies DEFAULT_GROWTH_TIMING from src/kit/morph.ts.
        if (instant) {
            shrink.target = open ? 1 : 0;
            grow.target = shrink.target;
        } else if (open) {
            shrink.target = 1;
            if (shrink.value > 0.8) grow.target = 1;
        } else {
            grow.target = 0;
            if (grow.value < 0.12) shrink.target = 0;
        }
        boolean a = shrink.step(dt, open ? MenuMotionModel.SHRINK_OPEN : MenuMotionModel.SHRINK_CLOSE, 1, instant);
        boolean b = grow.step(dt, open ? MenuMotionModel.GROW_OPEN : MenuMotionModel.GROW_CLOSE,
            open ? MenuMotionModel.GROW_DAMPING_OPEN : 1, instant);
        return a || b || (open ? grow.value != 1 : shrink.value != 0);
    }

    Frame frame(Box source, Box target, double anchorX, double anchorY, Box region, double density) {
        double a = clamp(shrink.value, 0, 1);
        double b = Math.max(0, grow.value);
        double keep = Math.max(0, 1 - b);
        double sourceSize = source.halfMin() * 2;
        double diameter = 1.1 * sourceSize;
        double dx = target.centerX() - source.centerX();
        double dy = target.centerY() - source.centerY();
        double length = Math.hypot(dx, dy);
        double lift = 0.5 * sourceSize / (length == 0 ? 1 : length);
        double dropX = source.centerX() + dx * lift;
        double dropY = source.centerY() + dy * lift;
        double sw = mix(source.width, 0.6 * diameter, a) * keep;
        double sh = mix(source.height, 0.6 * diameter, a) * keep;
        double shrunkHalf = Math.max(density, Math.min(sw, sh) / 2);
        double sr = Math.min(mix(source.radius, shrunkHalf, a), shrunkHalf);
        Box shrunk = Box.centered(mix(source.centerX(), dropX, a), mix(source.centerY(), dropY, a), sw, sh, sr);

        double seed = diameter * Math.sqrt(a);
        double signX = Math.signum(anchorX - source.centerX());
        double signY = Math.signum(anchorY - source.centerY());
        double width = mix(seed, target.width, b);
        double height = mix(seed, target.height, b);
        double half = Math.max(density, Math.min(width, height) / 2);
        double x = mix(dropX + signX * seed / 2, anchorX, Math.min(b, 1)) - signX * width / 2;
        double y = mix(dropY + signY * seed / 2, anchorY, Math.min(b, 1)) - signY * height / 2;
        Box grown = Box.centered(x, y, width, height, Math.min(half, mix(half, target.radius, smooth(0.55, 1, b))));

        boolean grownIsMain = half >= shrunkHalf;
        Box body = grownIsMain ? grown : shrunk;
        Box other = grownIsMain ? shrunk : grown;
        double neck = 0.3 * sourceSize * Math.min(a * 4, 1) * keep;
        Box merge = neck > 0.01 * density && other.width > 0.5 * density && other.height > 0.5 * density
            ? other : null;
        return new Frame(clip(body, region), merge, neck, 1 - smooth(0, 0.4, a), smooth(0.9, 1, b), a * keep);
    }

    private static Box clip(Box box, Box region) {
        double x = Math.max(box.x, region.x);
        double y = Math.max(box.y, region.y);
        double width = Math.min(box.x + box.width, region.x + region.width) - x;
        double height = Math.min(box.y + box.height, region.y + region.height) - y;
        return width > 0 && height > 0 && (width < box.width - 1e-10 || height < box.height - 1e-10)
            ? new Box(x, y, width, height, Math.min(box.radius, Math.min(width, height) / 2))
            : box;
    }

    private static double clamp(double value, double lo, double hi) {
        return Math.max(lo, Math.min(hi, value));
    }

    private static double mix(double a, double b, double by) {
        return a + (b - a) * by;
    }

    private static double smooth(double lo, double hi, double value) {
        double t = clamp((value - lo) / (hi - lo), 0, 1);
        return t * t * (3 - 2 * t);
    }
}
