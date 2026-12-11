package dev.vireuikit.controls;

import android.hardware.input.InputManager;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;

/** Tracks the hover-producing Android device independently of key focus and press. */
public final class PointerHover implements InputManager.InputDeviceListener {
    private static final int NO_DEVICE = Integer.MIN_VALUE;
    private final View view;
    private final InputManager input;
    private int deviceId = NO_DEVICE;

    public PointerHover(View view) {
        this.view = view;
        input = view.getContext().getSystemService(InputManager.class);
    }

    public void attach() {
        input.registerInputDeviceListener(this, null);
    }

    public void detach() {
        input.unregisterInputDeviceListener(this);
        clear();
    }

    public boolean active() {
        return view.isEnabled() && deviceId != NO_DEVICE;
    }

    public static boolean isFingerTouch(MotionEvent event) {
        return event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN)
            && event.getToolType(0) == MotionEvent.TOOL_TYPE_FINGER;
    }

    public void update(MotionEvent event) {
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_HOVER_ENTER:
            case MotionEvent.ACTION_HOVER_MOVE:
                int tool = event.getToolType(0);
                boolean mouse = tool == MotionEvent.TOOL_TYPE_MOUSE && event.isFromSource(InputDevice.SOURCE_MOUSE);
                boolean pen = (tool == MotionEvent.TOOL_TYPE_STYLUS || tool == MotionEvent.TOOL_TYPE_ERASER)
                    && event.isFromSource(InputDevice.SOURCE_STYLUS);
                setDevice(view.isEnabled() && (mouse || pen) ? event.getDeviceId() : NO_DEVICE);
                break;
            case MotionEvent.ACTION_HOVER_EXIT:
                if (event.getDeviceId() == deviceId) clear();
                break;
            default:
                break;
        }
    }

    public void clear() {
        setDevice(NO_DEVICE);
    }

    private void setDevice(int next) {
        if (next == deviceId) return;
        deviceId = next;
        view.invalidate();
    }

    @Override public void onInputDeviceAdded(int id) {}

    @Override public void onInputDeviceRemoved(int id) {
        if (id == deviceId) clear();
    }

    @Override public void onInputDeviceChanged(int id) {
        if (id != deviceId) return;
        InputDevice device = input.getInputDevice(id);
        if (device == null || (!device.supportsSource(InputDevice.SOURCE_MOUSE)
            && !device.supportsSource(InputDevice.SOURCE_STYLUS))) clear();
    }
}
