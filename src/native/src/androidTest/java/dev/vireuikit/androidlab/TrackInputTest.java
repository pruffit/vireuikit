package dev.vireuikit.androidlab;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.util.Xml;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.TextView;
import dev.vireuikit.controls.VireButton;
import java.io.File;
import java.io.FileOutputStream;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;
import org.xmlpull.v1.XmlSerializer;

/** Uses Android InputDispatcher, and records the source and tool delivered to the kit views. */
public final class TrackInputTest extends Instrumentation {
    private static final int MOUSE = InputDevice.SOURCE_MOUSE;
    private static final int FINGER = InputDevice.SOURCE_TOUCHSCREEN;
    private final List<String> delivered = new ArrayList<>();
    private Activity activity;
    private View decor;
    private long downTime;
    private String mode;
    private String[] backdrops;

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        mode = args == null ? "pointer" : args.getString("mode", "pointer");
        if (mode.equals("button-label")) backdrops = args.getString("backdrops", "").split(",");
        if (args != null && "true".equals(args.getString("menuRestore"))) mode = "menu-restore";
        start();
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            if (mode.equals("menu-restore")) {
                exerciseMenuRestoreIntent();
                result.putString("stream", "\nmenu restore intent PASS\n");
            } else if (mode.equals("button-label")) {
                exerciseLabel();
                result.putString("stream", "\nbutton-label PASS\n");
            } else if (mode.equals("pointer")) {
                exercise();
                result.putString("stream", "\ntrack input PASS\nDelivered events: " + delivered
                    + "\nFinger HOVER_MOVE is a separate View dispatch replay.\n");
            } else {
                require(mode.equals("finger-icon") || mode.equals("finger-text"), "supported test mode");
                exerciseContact(mode.equals("finger-icon"));
                result.putString("stream", "\n" + mode + " PASS\nShader and pixel checks: " + delivered + "\n");
            }
            finish(Activity.RESULT_OK, result);
        } catch (Throwable problem) {
            result.putString("stream", "\ntrack input FAIL\n" + android.util.Log.getStackTraceString(problem)
                + "\nDelivered events: " + delivered + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void exerciseMenuRestoreIntent() throws Exception {
        Intent scene = new Intent(Intent.ACTION_MAIN).setClass(getTargetContext(), GlassButtonActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("trackBackdrop", true).putExtra("trackMenu", true);
        activity = startActivitySync(scene);
        decor = activity.getWindow().getDecorView();
        await(() -> decor.hasWindowFocus() && decor.getWidth() > 0, "laid out track scene");
        key(KeyEvent.KEYCODE_TAB);
        Bundle[] captured = onMain(() -> {
            View trigger = findOnMain(decor, "Track options");
            boolean keyboard = trigger != null && !decor.isInTouchMode();
            boolean clicked = keyboard && trigger.performClick();
            boolean ready = rowReady(findOnMain(decor, "Next track"));
            Bundle opening = new Bundle();
            callActivityOnSaveInstanceState(activity, opening);
            opening.putBoolean("started", clicked && !ready);
            opening.putFloat("animatorScale", android.animation.ValueAnimator.getDurationScale());

            long now = SystemClock.uptimeMillis();
            activity.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE,
                0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD));
            Bundle closing = new Bundle();
            callActivityOnSaveInstanceState(activity, closing);
            return new Bundle[] {opening, closing};
        });
        require(captured[0].getBoolean("started"), "the menu is still opening: " + captured[0]);
        require(captured[0].getBoolean("menuOpen") && captured[0].getBoolean("itemFocused"),
            "saved opening must retain keyboard focus intent");
        require(!captured[1].getBoolean("menuOpen") && captured[1].getBoolean("triggerFocused"),
            "saved closing must stay closed and restore trigger intent");
        await(() -> {
            View trigger = findOnMain(decor, "Track options");
            return trigger != null && trigger.hasFocus();
        }, "trigger focused after Escape");
        Bundle tabClosing = onMain(() -> {
            View trigger = findOnMain(decor, "Track options");
            require(trigger.performClick(), "open menu for Tab snapshot");
            long now = SystemClock.uptimeMillis();
            require(activity.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_TAB,
                0, KeyEvent.META_SHIFT_ON, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD)),
                "menu handled Shift+Tab");
            Bundle saved = new Bundle();
            callActivityOnSaveInstanceState(activity, saved);
            return saved;
        });
        require(!tabClosing.getBoolean("menuOpen") && tabClosing.getInt("menuTabDirection") == View.FOCUS_BACKWARD,
            "saved Tab dismissal must retain its traversal direction: " + tabClosing);
        await(() -> {
            View glass = findOnMain(decor, "Glass");
            return glass != null && glass.hasFocus();
        }, "Tab hands focus to Glass after dismissal");
    }

    private void exercise() throws Exception {
        AccessibilityServiceInfo accessibility = getUiAutomation().getServiceInfo();
        accessibility.flags &= ~AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        getUiAutomation().setServiceInfo(accessibility);
        Intent scene = new Intent(Intent.ACTION_MAIN).setClass(getTargetContext(), GlassButtonActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("trackBackdrop", true).putExtra("trackMenu", true).putExtra("glass", true)
            .putExtra("keyboardMenu", true);
        activity = startActivitySync(scene);
        decor = activity.getWindow().getDecorView();
        await(() -> decor.hasWindowFocus() && decor.getWidth() == 440 && decor.getHeight() == 800, "reference window");
        VireButton trigger = (VireButton) find("Track options");
        Rect target = measured(trigger);
        Rect body = body(trigger);
        require(target.width() >= 48 && target.height() >= 48 && body.height() == 44, "reference hit and body tiers");
        observe(trigger, "trigger");

        move(MOUSE, 15, 320);
        Bitmap rest = image("trigger-rest");
        move(MOUSE, body.right - 4, body.centerY());
        await(() -> trigger.materialState() == VireButton.MaterialState.HOVER, "mouse hover");
        expectDelivery("trigger:hover", MOUSE, MotionEvent.TOOL_TYPE_MOUSE);
        Bitmap mouse = image("trigger-mouse-hover");
        require(changed(rest, mouse, sample(body)) > 0, "glass hover contributes visible pixels");
        require(body.equals(body(trigger)) && target.equals(measured(trigger)), "mouse changed touch geometry");
        require(find("Activations: 0") != null, "hover activated the action");

        move(MOUSE, 15, 320);
        await(() -> trigger.materialState() == VireButton.MaterialState.REST, "mouse exit clears hover");
        require(changed(rest, image("trigger-mouse-exit"), sample(body)) == 0, "mouse exit did not restore the lens");
        MotionEvent fingerHover = motionEvent(FINGER, MotionEvent.ACTION_HOVER_MOVE,
            target.width() / 2f, target.height() / 2f);
        try {
            runOnMainSync(() -> trigger.dispatchGenericMotionEvent(fingerHover));
        } finally {
            fingerHover.recycle();
        }
        expectDelivery("trigger:hover", FINGER, MotionEvent.TOOL_TYPE_FINGER);
        require(onMain(trigger::materialState) == VireButton.MaterialState.REST, "finger hover activated the lens");

        float hitEdge = target.left + 1;
        require(hitEdge < body.left, "expected space between body and target at the left edge");
        motion(FINGER, MotionEvent.ACTION_DOWN, hitEdge, target.centerY());
        await(() -> trigger.materialState() == VireButton.MaterialState.PRESS, "finger hold at the hit edge");
        expectDelivery("trigger:down", FINGER, MotionEvent.TOOL_TYPE_FINGER);
        require(body(trigger).height() > body.height(), "finger hold did not grow the body");
        require(measured(trigger).equals(target), "finger hold changed layout");
        motion(FINGER, MotionEvent.ACTION_UP, hitEdge, target.centerY());

        await(() -> rowReady(findOnMain(decor, "Next track")), "pointer menu ready");
        View next = find("Next track");
        View disabled = find("Add to queue");
        View previous = find("Previous track");
        Rect nextBounds = measured(next);
        Rect disabledBounds = measured(disabled);
        Rect previousBounds = measured(previous);
        require(nextBounds.height() == 48 && disabledBounds.height() == 48, "Android row hit targets");
        require(!onMain(next::isFocused), "touch-opened menu has keyboard focus");
        observe(next, "row");

        settle(new Rect(0, 360, 440, 520));
        Bitmap rowRest = image("menu-rest");
        move(MOUSE, nextBounds.right - 5, nextBounds.centerY());
        await(() -> hasDelivery("row:hover", MOUSE, MotionEvent.TOOL_TYPE_MOUSE), "mouse dispatched to row");
        Bitmap rowHover = image("menu-row-hover");
        require(changed(rowRest, rowHover, sample(nextBounds)) > 0, "mouse hover drew no row ink");
        require(!onMain(next::isFocused), "hover gave the row keyboard focus");
        move(MOUSE, disabledBounds.right - 5, disabledBounds.centerY());
        Bitmap disabledHover = image("menu-disabled-hover");
        require(changed(rowRest, disabledHover, sample(nextBounds)) == 0, "leaving the row did not clear hover");
        require(changed(rowRest, disabledHover, sample(disabledBounds)) == 0, "disabled row drew hover ink");
        require(find("Activations: 0") != null, "row hover activated the action");

        move(MOUSE, 15, 320);
        key(KeyEvent.KEYCODE_DPAD_UP);
        await(previous::isFocused, "first ArrowUp from touch mode reaches the last row");
        key(KeyEvent.KEYCODE_DPAD_DOWN);
        await(next::isFocused, "keyboard focuses open row");
        require(nextBounds.equals(measured(next)) && disabledBounds.equals(measured(disabled)), "keyboard changed row targets");
        Bitmap keyboardFocus = image("menu-keyboard-focus");
        Rect focusEdge = new Rect(nextBounds.centerX() - 6, nextBounds.top,
            nextBounds.centerX() + 6, nextBounds.top + 2);
        require(changed(rowRest, keyboardFocus, sample(nextBounds)) > 0
            && changed(rowHover, keyboardFocus, focusEdge) > 0, "keyboard focus drew no separate outline");
        move(MOUSE, previousBounds.right - 5, previousBounds.centerY());
        await(previous::isFocused, "pointer takes the active row from the keyboard");
        Bitmap pointerActive = image("menu-pointer-after-keyboard");
        require(changed(rowRest, pointerActive, sample(nextBounds)) == 0
            && changed(rowRest, pointerActive, sample(previousBounds)) > 0,
            "only the hovered row should have ink");
        key(KeyEvent.KEYCODE_DPAD_DOWN);
        await(next::isFocused, "ArrowDown wraps from the hovered row");
        Bitmap wrapped = image("menu-keyboard-after-pointer");
        require(changed(keyboardFocus, wrapped, sample(nextBounds)) == 0
            && changed(rowRest, wrapped, sample(previousBounds)) == 0,
            "stationary pointer kept a second active row after ArrowDown");
        runOnMainSync(() -> next.setEnabled(false));
        require(onMain(() -> !next.isFocusable() && decor.findFocus() == next.getParent().getParent()),
            "disabling the active row returns focus to the menu");
        key(KeyEvent.KEYCODE_MOVE_HOME);
        await(previous::isFocused, "Home skips the newly disabled row");
        runOnMainSync(() -> next.setEnabled(true));
        key(KeyEvent.KEYCODE_MOVE_HOME);
        await(next::isFocused, "Home reaches the re-enabled row");
        key(KeyEvent.KEYCODE_ESCAPE);
        await(() -> trigger.isShown() && trigger.isFocused()
            && !rowReady(findOnMain(decor, "Next track")), "keyboard focus returns to trigger");
        require(body.equals(body(trigger)) && target.equals(measured(trigger)), "keyboard changed trigger tier or hit area");
        long keyboardTime = SystemClock.uptimeMillis();
        keyEvent(keyboardTime, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_SPACE, 0);
        await(() -> trigger.materialState() == VireButton.MaterialState.PRESS, "keyboard gives regular press feedback");
        require(body(trigger).height() > body.height() && target.equals(measured(trigger)),
            "keyboard press lost its response or changed the hit area");
        keyEvent(keyboardTime, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_SPACE, KeyEvent.FLAG_CANCELED);
        await(() -> trigger.materialState() == VireButton.MaterialState.REST, "canceled key restores rest");
        require(!onMain(() -> rowReady(findOnMain(decor, "Next track"))), "canceled key opened menu");

        move(MOUSE, body.right - 4, body.centerY());
        motion(MOUSE, MotionEvent.ACTION_DOWN, body.right - 4, body.centerY());
        await(() -> trigger.materialState() == VireButton.MaterialState.PRESS, "mouse gives regular press feedback");
        expectDelivery("trigger:down", MOUSE, MotionEvent.TOOL_TYPE_MOUSE);
        require(body(trigger).height() > body.height() && target.equals(measured(trigger)),
            "mouse press lost its response or changed the hit area");
        motion(MOUSE, MotionEvent.ACTION_UP, body.right - 4, body.centerY());
        await(() -> rowReady(findOnMain(decor, "Next track")), "mouse reopens menu");
        require(!onMain(next::isFocused), "mouse reopening inherited keyboard item focus");
        require(nextBounds.equals(measured(next)), "mouse reopen changed row geometry");
        move(MOUSE, nextBounds.right - 5, nextBounds.centerY());
        key(KeyEvent.KEYCODE_DPAD_DOWN);
        await(previous::isFocused, "first ArrowDown continues from the pointer");
        move(MOUSE, 15, 320);
        motion(FINGER, MotionEvent.ACTION_DOWN, nextBounds.centerX(), nextBounds.top + 1);
        motion(FINGER, MotionEvent.ACTION_UP, nextBounds.centerX(), nextBounds.top + 1);
        await(() -> findOnMain(decor, "Activations: 1") != null && findOnMain(decor, "Night Bus") != null,
            "finger still activates from the 48 dp row edge");
        await(() -> !rowReady(findOnMain(decor, "Next track")) && trigger.isShown() && trigger.getAlpha() == 1f,
            "menu closes after selection");
        settle(new Rect(0, 360, 440, 520));
        require(body.equals(body(trigger)) && target.equals(measured(trigger)), "release did not restore trigger geometry");
        require(onMain(decor::getWidth) == 440, "input changed the window width");
        image("selected-once");
        AccessibilityNodeInfo selected = getUiAutomation().getRootInActiveWindow();
        require(selected != null && accessibleLabel(selected, "Track options")
            && accessibleLabel(selected, "Night Bus") && accessibleLabel(selected, "Activations: 1"),
            "selection restores the trigger, changed track and count to the accessibility tree");
    }

    private static boolean rowReady(View row) {
        return row != null && row.isShown() && row.getParent() instanceof ViewGroup
            && ((ViewGroup) row.getParent()).getDescendantFocusability() != ViewGroup.FOCUS_BLOCK_DESCENDANTS;
    }

    private void exerciseLabel() throws Exception {
        Intent scene = new Intent(Intent.ACTION_MAIN).setClass(getTargetContext(), GlassButtonActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("glass", true).putExtra("shortLabel", true);
        activity = startActivitySync(scene);
        decor = activity.getWindow().getDecorView();
        await(() -> decor.hasWindowFocus() && decor.getWidth() == 440 && decor.getHeight() == 800, "reference window");
        VireButton action = (VireButton) find("Play");
        Rect target = measured(action);
        move(MOUSE, 15, 322);
        for (String name : backdrops) {
            require(name.matches("[a-z]+"), "invalid backdrop name");
            String prefix = "label-" + name;
            File source = new File(getTargetContext().getCacheDir(), prefix + ".png");
            Bitmap backdrop = BitmapFactory.decodeFile(source.getPath());
            require(backdrop != null && backdrop.getWidth() == 440 && backdrop.getHeight() == 800, "backdrop size");
            File data = new File(source.getParentFile(), prefix + ".json");
            JSONObject sample = new JSONObject(new String(Files.readAllBytes(data.toPath()), StandardCharsets.UTF_8));
            runOnMainSync(() -> ((GlassButtonActivity) activity).showBackdrop(backdrop, sample));
            settle(target);
            Bitmap rest = captureLabel(action, prefix + "-rest");
            motion(FINGER, MotionEvent.ACTION_DOWN, target.centerX(), target.centerY());
            Bitmap held;
            try {
                await(() -> action.materialState() == VireButton.MaterialState.PRESS, "touch press");
                settle(target);
                held = captureLabel(action, prefix + "-held");
                require(target.equals(measured(action)), "press moved Play");
            } finally {
                motion(FINGER, MotionEvent.ACTION_CANCEL, target.centerX(), target.centerY());
            }
            await(() -> action.materialState() == VireButton.MaterialState.REST, "cancel press");
            settle(target);
            require(changed(rest, screen(), target) == 0 && find("Activations: 0") != null,
                "cancel must restore Play without activating it: " + name);
            if (name.equals("light")) checkLabelHandoff(action, target, rest, held);
        }
    }

    // Isolate the menu's foreground handoff at its two endpoints. Keep the
    // original glass underneath to distinguish changes in the ink from motion.
    private void checkLabelHandoff(VireButton action, Rect target, Bitmap rest, Bitmap held) throws Exception {
        int x = target.centerX();
        int y = target.centerY();
        Rect ink = new Rect(x - 20, y - 12, x + 20, y + 12);
        motion(FINGER, MotionEvent.ACTION_DOWN, x, y);
        try {
            await(() -> action.materialState() == VireButton.MaterialState.PRESS, "repeat press");
            settle(target);
            require(changed(held, image("label-repeat"), target) == 0, "repeat press changed Play");
            runOnMainSync(() -> action.setMenuCarried(true));
        } finally {
            motion(FINGER, MotionEvent.ACTION_CANCEL, x, y);
        }
        await(() -> action.materialState() == VireButton.MaterialState.REST, "release during handoff");
        settle(target);
        Bitmap outgoing = image("label-outgoing");
        require(changed(rest, outgoing, ink) > 40, "outgoing label snapped back to sharp");
        runOnMainSync(() -> action.setCarriedLabelAlpha(0f));
        settle(target);
        runOnMainSync(() -> action.setCarriedLabelAlpha(1f));
        settle(target);
        require(changed(rest, image("label-returning"), target) == 0, "returning label retained press blur");
        runOnMainSync(() -> action.setMenuCarried(false));
    }

    private Bitmap captureLabel(VireButton action, String name) throws Exception {
        Bitmap labeled = image(name);
        // The lens is a sibling. Hide the label only, without releasing or changing layout.
        runOnMainSync(() -> action.setAlpha(0f));
        try {
            image(name + "-glass");
        } finally {
            runOnMainSync(() -> action.setAlpha(1f));
        }
        return labeled;
    }

    private void exerciseContact(boolean icon) throws Exception {
        Intent scene = new Intent(Intent.ACTION_MAIN).setClass(getTargetContext(), GlassButtonActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("glass", true).putExtra("traceFingerContact", true)
            .putExtra("trackBackdrop", icon).putExtra("iconButton", icon).putExtra("shortLabel", !icon);
        activity = startActivitySync(scene);
        decor = activity.getWindow().getDecorView();
        await(() -> decor.hasWindowFocus() && decor.getWidth() == 440 && decor.getHeight() == 800, "reference window");
        VireButton action = (VireButton) find(icon ? "Next track" : "Play");
        Rect target = measured(action);
        Rect region = new Rect(target.left - 32, target.top - 32, target.right + 32, target.bottom + 32);
        int cx = target.centerX();
        int y = target.centerY() + 2;
        // The narrow edge patch excludes the grown label or glyph. The rest checks
        // use the wider crop; neither includes the lab controls or activation count.
        Rect opticalPatch = new Rect(cx + 17, y - 10, cx + 37, y + 8);
        move(MOUSE, 15, 322);
        settle(region);
        Bitmap rest = image(mode + "-rest");

        motion(MOUSE, MotionEvent.ACTION_DOWN, cx + 12, y);
        await(() -> action.materialState() == VireButton.MaterialState.PRESS, "mouse semantic press");
        Rect pressed = body(action);
        settle(region);
        Bitmap mouse = image(mode + "-mouse-press");
        motion(MOUSE, MotionEvent.ACTION_CANCEL, cx + 12, y);
        move(MOUSE, 15, 322);
        await(() -> action.materialState() == VireButton.MaterialState.REST, "mouse press cancels");

        motion(FINGER, MotionEvent.ACTION_DOWN, cx + 12, y);
        await(() -> action.materialState() == VireButton.MaterialState.PRESS, "off-center finger press");
        require(pressed.equals(body(action)) && target.equals(measured(action)), "contact changed press or hit geometry");
        settle(region);
        Bitmap contact = image(mode + "-finger-down");
        int contactPixels = changed(mouse, contact, opticalPatch);
        require(contactPixels > 0, "finger contact contributes visible glass pixels outside the ink");
        double[] grabbed = contactUniforms();
        require(grabbed[0] > 0 && grabbed[2] > 0, "native shader received the off-center contact");

        motion(FINGER, MotionEvent.ACTION_MOVE, cx + 25, y);
        settle(region);
        Bitmap right = image(mode + "-pull-right");
        int rightwardPixels = changed(contact, right, opticalPatch);
        require(rightwardPixels > 0, "rightward pull changes the rendered field outside the ink");
        require(contactUniforms()[1] > 0, "native shader received a positive rightward pull");
        motion(FINGER, MotionEvent.ACTION_MOVE, cx - 10, y);
        settle(region);
        Bitmap left = image(mode + "-pull-left");
        int reversedPixels = changed(right, left, opticalPatch);
        require(reversedPixels > 0 && target.equals(measured(action)),
            "reversing pull changes the field at fixed hit geometry");
        require(contactUniforms()[1] < 0, "native shader received a negative leftward pull");
        delivered.add("optical patch " + opticalPatch.toShortString() + " contact=" + contactPixels
            + " rightward=" + rightwardPixels + " reversed=" + reversedPixels);

        motion(FINGER, MotionEvent.ACTION_CANCEL, cx - 10, y);
        await(() -> action.materialState() == VireButton.MaterialState.REST, "cancel drops semantic press");
        settle(region);
        require(changed(rest, image(mode + "-cancel-rest"), region) == 0, "contact cancel did not restore the field");
        double[] canceled = contactUniforms();
        require(canceled[1] == 0 && canceled[2] == 0, "cancel restored neutral shader input");
        require(find("Activations: 0") != null, "cancel activated the action");

        motion(FINGER, MotionEvent.ACTION_DOWN, cx - 12, y);
        await(() -> action.materialState() == VireButton.MaterialState.PRESS, "second off-center press");
        settle(region);
        Bitmap leftContact = image(mode + "-finger-down-left");
        double[] grabbedLeft = contactUniforms();
        Rect leftPatch = new Rect(cx - 36, y - 10, cx - 16, y + 8);
        int leftPatchPixels = changed(contact, leftContact, leftPatch);
        int rightPatchPixels = changed(contact, leftContact, opticalPatch);
        require(grabbed[1] == 0 && grabbedLeft[0] < 0 && grabbedLeft[1] == 0 && grabbedLeft[2] > 0
            && leftPatchPixels > 0 && rightPatchPixels > 0,
            "moving the contact point changes the field before any pull");
        delivered.add("opposite contact moved " + leftPatchPixels + " left-edge pixels and "
            + rightPatchPixels + " right-edge pixels");
        motion(FINGER, MotionEvent.ACTION_CANCEL, cx - 12, y);
        settle(region);
        require(changed(rest, image(mode + "-cancel-left-rest"), region) == 0 && find("Activations: 0") != null,
            "second contact cancels without changing the action or its resting field");

        motion(FINGER, MotionEvent.ACTION_DOWN, cx + 12, y);
        motion(FINGER, MotionEvent.ACTION_UP, cx + 12, y);
        await(() -> findOnMain(decor, "Activations: 1") != null, "finger release activates once");
        settle(region);
        require(target.equals(measured(action)) && find("Activations: 1") != null, "release changed targets or repeated the click");
        Bitmap selected = image(mode + "-selected-once");
        double[] released = contactUniforms();
        require(released[1] == 0 && released[2] == 0, "release restored neutral shader input");
        if (!icon) {
            require(changed(rest, selected, region) == 0, "text action recovers the original field after release");
        } else {
            require(find("Night Bus") != null, "icon tap advances to the second track");
            // A second separately verified activation returns the same optical backdrop.
            motion(FINGER, MotionEvent.ACTION_DOWN, cx + 12, y);
            motion(FINGER, MotionEvent.ACTION_UP, cx + 12, y);
            await(() -> findOnMain(decor, "Activations: 2") != null && findOnMain(decor, "Northbound") != null,
                "second icon tap returns to the original track");
            settle(region);
            require(changed(rest, image(mode + "-released-original-track"), region) == 0,
                "icon action recovers the original field at the same track");
        }
    }

    private double[] contactUniforms() throws Exception {
        String command = "logcat -d -t 240 --pid " + android.os.Process.myPid() + " -s ButtonFingerContact";
        String latest = null;
        try (BufferedReader logs = new BufferedReader(new InputStreamReader(new ParcelFileDescriptor.AutoCloseInputStream(
            getUiAutomation().executeShellCommand(command)), StandardCharsets.UTF_8))) {
            for (String line; (line = logs.readLine()) != null; ) if (line.contains(" press=")) latest = line;
        }
        require(latest != null, "native AGSL contact trace");
        Matcher sample = Pattern.compile("center=([^,]+),[^ ]+ pull=([^,]+),[^ ]+ press=([^ ]+)").matcher(latest);
        require(sample.find(), "signed contact parameters");
        delivered.add(latest.trim());
        return new double[]{Double.parseDouble(sample.group(1)), Double.parseDouble(sample.group(2)),
            Double.parseDouble(sample.group(3))};
    }

    private static Rect sample(Rect area) {
        return new Rect(area.left + 8, area.top + 10, area.left + 33, area.bottom - 10);
    }

    private static int changed(Bitmap first, Bitmap second, Rect sample) {
        int count = 0;
        for (int y = sample.top; y < sample.bottom; y++) {
            for (int x = sample.left; x < sample.right; x++) {
                if (first.getPixel(x, y) != second.getPixel(x, y)) count++;
            }
        }
        return count;
    }

    private Bitmap image(String name) throws Exception {
        SystemClock.sleep(120);
        Bitmap bitmap = screen();
        File out = new File(getTargetContext().getFilesDir(), "track-input");
        require(out.isDirectory() || out.mkdir(), "create screenshot directory");
        try (FileOutputStream stream = new FileOutputStream(new File(out, name + ".png"))) {
            require(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream), "save " + name);
        }
        AccessibilityNodeInfo root = getUiAutomation().getRootInActiveWindow();
        require(root != null && getTargetContext().getPackageName().contentEquals(root.getPackageName()),
            "capture the actual accessibility tree");
        try (FileOutputStream stream = new FileOutputStream(new File(out, name + ".xml"))) {
            XmlSerializer xml = Xml.newSerializer();
            xml.setOutput(stream, "UTF-8");
            xml.startDocument("UTF-8", true);
            accessible(xml, root);
            xml.endDocument();
        }
        return bitmap;
    }

    private Bitmap screen() {
        Bitmap bitmap = getUiAutomation().takeScreenshot();
        require(bitmap != null && bitmap.getWidth() == 440 && bitmap.getHeight() == 800, "reference screenshot size");
        return bitmap;
    }

    private void settle(Rect region) {
        Bitmap before = screen();
        for (int attempt = 0; attempt < 12; attempt++) {
            SystemClock.sleep(120);
            Bitmap after = screen();
            int delta = changed(before, after, region);
            before.recycle();
            before = after;
            if (delta == 0) {
                before.recycle();
                return;
            }
        }
        before.recycle();
        throw new AssertionError(mode + " did not settle in " + region);
    }

    private static void accessible(XmlSerializer xml, AccessibilityNodeInfo node) throws Exception {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        xml.startTag(null, "node");
        xml.attribute(null, "class", String.valueOf(node.getClassName()));
        xml.attribute(null, "text", String.valueOf(node.getText()));
        xml.attribute(null, "content-desc", String.valueOf(node.getContentDescription()));
        xml.attribute(null, "bounds", bounds.toShortString());
        xml.attribute(null, "clickable", Boolean.toString(node.isClickable()));
        xml.attribute(null, "enabled", Boolean.toString(node.isEnabled()));
        xml.attribute(null, "focusable", Boolean.toString(node.isFocusable()));
        xml.attribute(null, "focused", Boolean.toString(node.isFocused()));
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) accessible(xml, child);
        }
        xml.endTag(null, "node");
    }

    private static boolean accessibleLabel(AccessibilityNodeInfo root, String text) {
        return root.findAccessibilityNodeInfosByText(text).stream()
            .anyMatch(node -> node.isVisibleToUser() && node.getText() != null && text.contentEquals(node.getText()));
    }

    private void observe(View view, String name) {
        runOnMainSync(() -> {
            view.setOnHoverListener((ignored, event) -> {
                record(name + ":hover", event);
                return false;
            });
            view.setOnTouchListener((ignored, event) -> {
                if (event.getActionMasked() == MotionEvent.ACTION_DOWN) record(name + ":down", event);
                return false;
            });
            view.setOnKeyListener((ignored, code, event) -> {
                delivered.add(name + ":key:" + event.getSource() + ":" + code + ":" + event.getAction());
                return false;
            });
        });
    }

    private void record(String name, MotionEvent event) {
        delivered.add(name + ":" + event.getSource() + ":" + event.getToolType(0)
            + ":" + MotionEvent.actionToString(event.getActionMasked()));
    }

    private boolean hasDelivery(String label, int source, int tool) {
        return delivered.stream().anyMatch(event -> event.startsWith(label + ":" + source + ":" + tool + ":"));
    }

    private void expectDelivery(String label, int source, int tool) {
        require(onMain(() -> hasDelivery(label, source, tool)), "actual source/tool for " + label);
    }

    private Rect measured(View view) {
        return onMain(() -> {
            int[] xy = new int[2];
            view.getLocationOnScreen(xy);
            return new Rect(xy[0], xy[1], xy[0] + view.getWidth(), xy[1] + view.getHeight());
        });
    }

    private Rect body(VireButton button) {
        return onMain(() -> {
            int[] xy = new int[2];
            button.getLocationOnScreen(xy);
            Rect body = new Rect();
            button.copyBodyBounds(body);
            body.offset(xy[0], xy[1]);
            return body;
        });
    }

    private View find(String text) {
        return onMain(() -> findOnMain(decor, text));
    }

    private static View findOnMain(View root, String text) {
        if (root instanceof TextView && text.contentEquals(((TextView) root).getText())) return root;
        if (root.getContentDescription() != null && text.contentEquals(root.getContentDescription())) return root;
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) {
                View found = findOnMain(group.getChildAt(i), text);
                if (found != null) return found;
            }
        }
        return null;
    }

    private <T> T onMain(Supplier<T> read) {
        AtomicReference<T> result = new AtomicReference<>();
        runOnMainSync(() -> result.set(read.get()));
        return result.get();
    }

    private void await(Supplier<Boolean> assertion, String name) {
        long deadline = SystemClock.uptimeMillis() + 3000;
        do {
            if (onMain(assertion)) return;
            SystemClock.sleep(35);
        } while (SystemClock.uptimeMillis() < deadline);
        throw new AssertionError(name);
    }

    private void key(int code) {
        long time = SystemClock.uptimeMillis();
        keyEvent(time, KeyEvent.ACTION_DOWN, code, 0);
        keyEvent(time, KeyEvent.ACTION_UP, code, 0);
    }

    private void keyEvent(long time, int action, int code, int flags) {
        require(getUiAutomation().injectInputEvent(new KeyEvent(time, SystemClock.uptimeMillis(), action, code,
            0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, flags, InputDevice.SOURCE_KEYBOARD), true), "inject key " + code);
    }

    private void move(int source, float x, float y) {
        motion(source, MotionEvent.ACTION_HOVER_MOVE, x, y);
    }

    private void motion(int source, int action, float x, float y) {
        MotionEvent event = motionEvent(source, action, x, y);
        try {
            require(getUiAutomation().injectInputEvent(event, true), "inject " + MotionEvent.actionToString(action));
        } finally {
            event.recycle();
        }
    }

    private MotionEvent motionEvent(int source, int action, float x, float y) {
        long now = SystemClock.uptimeMillis();
        if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_HOVER_MOVE) downTime = now;
        MotionEvent.PointerProperties properties = new MotionEvent.PointerProperties();
        properties.id = 0;
        properties.toolType = source == MOUSE ? MotionEvent.TOOL_TYPE_MOUSE : MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords coords = new MotionEvent.PointerCoords();
        coords.x = x;
        coords.y = y;
        coords.pressure = action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE ? 1 : 0;
        int button = source == MOUSE && action == MotionEvent.ACTION_DOWN ? MotionEvent.BUTTON_PRIMARY : 0;
        return MotionEvent.obtain(downTime, now, action, 1, new MotionEvent.PointerProperties[]{properties},
            new MotionEvent.PointerCoords[]{coords}, 0, button, 1f, 1f, 0, 0, source, 0);
    }

    private static void require(boolean passed, String label) {
        if (!passed) throw new AssertionError(label);
    }
}
