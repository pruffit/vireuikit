package dev.vireuikit.androidlab;

import android.animation.ValueAnimator;
import android.graphics.Rect;
import android.graphics.RuntimeShader;
import android.util.Log;
import android.view.Choreographer;
import android.view.MotionEvent;
import android.view.View;
import dev.vireuikit.controls.PointerHover;
import dev.vireuikit.controls.VireButton;

/** Android event and frame plumbing for VireGlass's contact deformation. */
final class FingerContact implements View.OnTouchListener {
    private static final int NO_FINGER = -1;
    private static final double STEP = 1.0 / 120;
    private final VireButton button;
    private final View glass;
    private final float density;
    private final boolean trace;
    private final Rect body = new Rect();
    private final Choreographer scheduler = Choreographer.getInstance();
    private final Choreographer.FrameCallback frame = this::advance;
    private int activeFinger = NO_FINGER;
    private long latestFrame;
    private long revision;
    private boolean posted;
    private boolean elastic;
    private double halfSize;
    private double grabX, grabY;
    private double touchX, touchY;
    private double pullX, pullY;
    private double targetX, targetY;
    private double velocityX, velocityY;
    private double press, active;
    private double wave, phase;

    FingerContact(VireButton button, View glass, boolean trace) {
        this.button = button;
        this.glass = glass;
        this.trace = trace;
        density = button.getResources().getDisplayMetrics().density;
    }

    long revision() {
        return revision;
    }

    @Override
    public boolean onTouch(View view, MotionEvent event) {
        if (trace) Log.d("ButtonFingerEvent", "source=" + event.getSource()
            + " tool=" + event.getToolType(event.getActionIndex()) + " action="
            + MotionEvent.actionToString(event.getActionMasked()) + " x="
            + event.getX(event.getActionIndex()) + " y=" + event.getY(event.getActionIndex()));
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                resetIfUnavailable();
                if (glass.isShown() && button.isEnabled() && PointerHover.isFingerTouch(event)) grab(event);
                break;
            case MotionEvent.ACTION_MOVE:
                int index = event.findPointerIndex(activeFinger);
                if (activeFinger != NO_FINGER && index >= 0 && elastic) drag(event, index);
                break;
            case MotionEvent.ACTION_POINTER_UP:
                if (event.getPointerId(event.getActionIndex()) == activeFinger) release();
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                release();
                break;
            default:
                break;
        }
        // Button owns the press, cancellation, accessibility and click.
        return false;
    }

    private void grab(MotionEvent event) {
        boolean atRest = idle();
        activeFinger = event.getPointerId(0);
        elastic = ValueAnimator.areAnimatorsEnabled();
        button.copyRestingBodyBounds(body);
        halfSize = Math.min(body.width(), body.height()) / (2 * density);
        grabX = (event.getX() - body.exactCenterX()) / density;
        grabY = (event.getY() - body.exactCenterY()) / density;
        if (atRest) {
            touchX = grabX;
            touchY = grabY;
        }
        targetX = targetY = 0;
        if (elastic) {
            double impulse = waveImpulse();
            wave = Math.min(wave + impulse, impulse * FingerContactModel.WAVE_CAP_ON_GRAB);
        }
        post();
    }

    private void drag(MotionEvent event, int index) {
        double x = (event.getX(index) - body.exactCenterX()) / density - grabX;
        double y = (event.getY(index) - body.exactCenterY()) / density - grabY;
        double travel = Math.hypot(x, y);
        double limit = halfSize * FingerContactModel.MAX_STRETCH;
        double scale = travel > 1e-3 && limit > 0 ? limit * Math.tanh(travel / limit) / travel : 0;
        targetX = x * scale;
        targetY = y * scale;
    }

    private void release() {
        if (activeFinger == NO_FINGER) return;
        activeFinger = NO_FINGER;
        targetX = targetY = 0;
        if (elastic) {
            double impulse = waveImpulse() * FingerContactModel.RELEASE_WAVE;
            wave = Math.min(wave + impulse, impulse * FingerContactModel.WAVE_CAP_ON_RELEASE);
        }
        post();
    }

    private double waveImpulse() {
        return halfSize * FingerContactModel.MAX_STRETCH * FingerContactModel.WAVE_OF_TRAVEL;
    }

    private void post() {
        if (posted) return;
        posted = true;
        scheduler.postFrameCallback(frame);
    }

    private void advance(long now) {
        posted = false;
        if (resetIfUnavailable()) return;
        boolean allowElastic = ValueAnimator.areAnimatorsEnabled();
        if (elastic && !allowElastic) {
            pullX = pullY = targetX = targetY = velocityX = velocityY = wave = phase = 0;
        }
        elastic = allowElastic;
        double elapsed = latestFrame == 0 ? 1.0 / 60 : (now - latestFrame) / 1e9;
        latestFrame = now;
        for (double remaining = Math.min(Math.max(elapsed, 0), 0.25); remaining > 1e-6; ) {
            double dt = Math.min(remaining, STEP);
            integrate(dt);
            remaining -= dt;
        }
        publish();
        if (idle()) {
            clearField();
        } else {
            post();
        }
    }

    // Mirrors the fixed-step contact dynamics of the pinned createDeform.
    private void integrate(double dt) {
        boolean held = activeFinger != NO_FINGER;
        double stiffness = held ? FingerContactModel.HOLD_STIFFNESS : FingerContactModel.RELEASE_STIFFNESS;
        double damping = held ? FingerContactModel.HOLD_DAMPING : FingerContactModel.RELEASE_DAMPING;
        velocityX += (stiffness * (targetX - pullX) - damping * velocityX) * dt;
        velocityY += (stiffness * (targetY - pullY) - damping * velocityY) * dt;
        pullX += velocityX * dt;
        pullY += velocityY * dt;
        double strength = held ? elastic ? 1 : FingerContactModel.STILL_PRESS : 0;
        press = follow(press, strength, held ? FingerContactModel.PRESS_ATTACK : FingerContactModel.PRESS_RELEASE, dt);
        active = follow(active, strength, FingerContactModel.ACTIVE_FOLLOW, dt);
        touchX = follow(touchX, grabX, FingerContactModel.POINT_FOLLOW, dt);
        touchY = follow(touchY, grabY, FingerContactModel.POINT_FOLLOW, dt);
        phase += dt * FingerContactModel.WAVE_TURNS_PER_SECOND;
        wave *= Math.exp(-dt / FingerContactModel.WAVE_DECAY);
        if (wave < 0.01) wave = 0;
    }

    private static double follow(double value, double target, double tau, double dt) {
        return value + (target - value) * -Math.expm1(-dt / tau);
    }

    private boolean idle() {
        return activeFinger == NO_FINGER && Math.abs(pullX) < 0.05 && Math.abs(pullY) < 0.05
            && Math.hypot(velocityX, velocityY) < 0.5 && press < 0.004 && active < 0.004 && wave == 0;
    }

    private boolean resetIfUnavailable() {
        if (glass.isShown() && button.isAttachedToWindow() && button.isEnabled()) return false;
        reset();
        return true;
    }

    void reset() {
        if (posted) scheduler.removeFrameCallback(frame);
        posted = false;
        activeFinger = NO_FINGER;
        clearField();
        publish();
    }

    private void clearField() {
        pullX = pullY = targetX = targetY = velocityX = velocityY = press = active = wave = phase = 0;
        latestFrame = 0;
    }

    private void publish() {
        revision++;
        glass.invalidate();
    }

    void apply(RuntimeShader shader, float halfW, float halfH) {
        // The kit already scales the action for semantic press. Normalize the field's
        // own global grow so that it contributes the local dent, pull and light.
        float grow = (float) (1 + FingerContactModel.PRESS_GROW * press);
        float px = density / grow;
        shader.setFloatUniform("u_halfSize", halfW / grow, halfH / grow);
        shader.setFloatUniform("u_corner", Math.min(halfW, halfH) / grow);
        shader.setFloatUniform("u_touch", (float) touchX * px, (float) touchY * px);
        shader.setFloatUniform("u_pull", (float) pullX * px, (float) pullY * px);
        shader.setFloatUniform("u_touchPress", (float) press);
        shader.setFloatUniform("u_touchRadius", idle() ? 0 : (float) (halfSize * FingerContactModel.RADIUS_OF_HALF_SIZE) * px);
        shader.setFloatUniform("u_wave", (float) wave * px, (float) phase);
        if (trace) Log.d("ButtonFingerContact", "held=" + (activeFinger != NO_FINGER) + " center="
            + touchX + "," + touchY + " pull=" + pullX + "," + pullY + " press=" + press + " wave=" + wave);
    }
}
