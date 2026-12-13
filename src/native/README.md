# Android lab

Open **VireUIKit Android Lab** to choose **Play button**, **Next track icon**,
**Track options** or **Refraction test**. Glass starts on. Track options
includes Previous track for keyboard navigation. Back dismisses an open
menu first, then returns to the scene list. The direct two-row menu and
stripe checks below keep their original fixtures.

The stripe scene exercises VireGlass's published Android AGSL shader. It draws one
generated backdrop twice and passes the upper copy to Android's
`RuntimeShader` and `RenderEffect`. Its shader and material uniform channel
come from the pinned Apache-2.0 `vireglass` npm package via `toLensProps`.
The **Glass** checkbox switches the lens on or off.

## Build and run

Use Node.js 22 or newer, JDK 17, Android SDK Platform 36 and Build Tools 35.0.0.
Set `JAVA_HOME` and `ANDROID_HOME`, and put the SDK's `platform-tools` on
`PATH`. Boot an Android API 33+ emulator in portrait mode. The Vire test AVD
is `VireMusic_Test` (API 36).

From this directory:

```sh
npm ci
./gradlew installDebug
adb shell am start -n dev.vireuikit.androidlab/.LabActivity
# To open the stripe test directly:
adb shell am start -n dev.vireuikit.androidlab/.SmokeActivity
npm run check:android
```

On Windows use `gradlew.bat` for the Gradle command. Connect one device or
set `ANDROID_SERIAL` to the emulator's serial. The smoke needs an unlocked
display of at least 420 x 480 pixels without overlays. Stop the test emulator
when finished.

The check relaunches the installed lab in three modes and saves the screen captures
in `build/smoke/`. It verifies the expected 24-pixel stripe boundaries with the
lens off and with VireGlass's own backdrop-only mode. Then it checks for shifted
boundaries near the bevel with the full lens on and compares exterior pixels.
This is a debug smoke for AGSL refraction.

## Plain action button

The button scene uses the kit's Android `VireButton` for two labeled actions.
It uses the native Android Button for accessibility and activation. Its touch
size, radius, padding, minimum target and held scale come from the same
`src/kit` model as the web button. The generated Java values are produced at
build time.

```sh
adb shell am start -n dev.vireuikit.androidlab/.ButtonActivity
npm run check:button
```

The check reads the device's accessibility tree, sends real touch and keyboard
input, and captures rest, hold, leave and keyboard focus in `build/button-check/`.
It verifies activation count, disabled behavior, minimum target size, press
growth, cancellation when reentering after a leave, and the focus outline.

The default labeled touch button has immediate state feedback. On a hardware
canvas a press softens the native label, retaining a sharp core. The radius
and core opacity come from the kit's press response and label ink model.
The capsule, focus ring, hit bounds and accessible text stay independent
of the foreground effect. Software drawing keeps the original text.

## Glass on the action button

```sh
adb shell am start -n dev.vireuikit.androidlab/.GlassButtonActivity
npm run check:button-glass
```

Tap **Glass** to place the control material behind the same Android
`VireButton`. The scene starts in plain mode and uses generated stripes as a
known backdrop. The label and focus ring stay above the lens. The lens reads
the button's measured body bounds. Its width-dependent material uniforms also
come from VireGlass's adapter. The build samples widths at 1 dp intervals up
to 1024 dp and the lab interpolates fractional widths. Both resting and
held optics come from the shared atom model. The lab selects them with the
button's native press state and uses the measured body for that state.

The check uses real taps to opt in and activate the button, then saves PNGs
and accessibility snapshots in `build/glass-button-check/`. It verifies the
lens boundary on a short and a long label, checks sampled ink contrast and
compares stripe transitions using the normal and inverse stripe phases. The
backdrop-only render establishes the undisplaced stripe boundaries. The long
button also captures a real hold, release, pointer leave and system cancellation.
It checks the held silhouette, native click counts, the applied material
sequence and exact resting pixels after release and cancellation.

The reference configuration is `VireMusic_Test` on API 36 at 440 × 800 px,
160 dpi, default font scale and English labels. The pixel samples in the
check assume that density and font scale.

### Pressed label

Use the reference configuration above, install the root dependencies and
Playwright Chromium, then run from this directory:

```sh
./gradlew installDebug installDebugAndroidTest
npm run check:button-label
```

Chromium renders only the six backgrounds from `lab/backdrops.ts` and a
light/dark split. For each static image the host supplies VireGlass's
backdrop statistics and ink polarity for the resting Play footprint.
The lab applies them to the text and all three lens states. This fixture
does not implement a continuous probe for moving content.

The test injects Android touch events and pairs each screenshot with
the same glass while the foreground is hidden. In `build/button-label-check/`
it records the ink coverage, peak, normalized squared gradient and median
sRGB contrast of core pixels in each half of Play. A dimmed copy alone
cannot pass the sharpness check. Each half must reach a median of 4.5:1
at rest and while held. This is a sampled regression check. It also checks
cancellation, repeat press and the outgoing and returning foreground
separately from the full menu motion test.

## Glass over a changing track row

```sh
adb shell am start -n dev.vireuikit.androidlab/.GlassButtonActivity --ez trackBackdrop true
npm run check:track-glass
```

In the scene, tap **Glass** and then **Next track**. The same Android button
switches the title, subtitle, art color and duration of the visible track row.
The backdrop records those native child views into a RenderNode when they
change and the AGSL lens samples that node. The button and its label stay in
the foreground. The capture is scoped to the lab's own view subtree.

On the reference AVD, the check taps through both tracks and back. It saves
the source, VireGlass backdrop-only and active-glass frames and accessibility
trees in `build/track-glass-check/`. It verifies changes inside and outside
the lens, the current capture in backdrop-only mode and exactly one native
activation per tap.

## Icon action over the track row

```sh
adb shell am start -n dev.vireuikit.androidlab/.GlassButtonActivity --ez trackBackdrop true --ez iconButton true
npm run check:icon-glass
```

Tap **Glass**, then hold and release the **Next track** icon. This touch variant
uses the kit's 44 dp circular body, 22 dp glyph box and roughly 18% held growth.
The glyph dims and defocuses during the hold and lies above the sampled track pixels.
Android exposes the icon as the named **Next track** button and keeps a fixed
touch target of at least 48 dp.

The check saves rest, held, cancelled and track-change frames and accessibility
trees in `build/icon-glass-check/`. It verifies named native activation,
activation at the edge of the hit target, cancellation, visible held growth,
glyph edge softening, material changes and the response to the changing row
under the lens. The body is drawn by the published AGSL material. The separate
web body veil is outside this native check.

## Track options menu

```sh
adb shell am start -n dev.vireuikit.androidlab/.GlassButtonActivity --ez trackBackdrop true --ez trackMenu true
npm run check:track-menu
```

Tap **Glass**, then **Track options**. **Next track** changes the playing row
and closes the menu. **Add to queue** is disabled in this fixture. Tap outside,
press Android Back, or press Escape to cancel. With Glass off the menu uses
an opaque surface.

The settled panel fits the measured row labels and anchors to the trigger's
resting body using the kit's viewport placement rules. It uses the kit's menu
padding and radius, 48 dp Android targets, and the shared menu glass material.
One lens is reused between the trigger and the open panel.
The menu rows retain standard Android action semantics above the captured row.
The open menu keeps background controls and content out of keyboard focus and
the accessibility tree. Keyboard opening focuses the first enabled row, and
Escape returns keyboard focus to the trigger.

Add `--ez keyboardMenu true` to include **Previous track** in the same menu.
Arrow Down opens on the first enabled row and Arrow Up on the last.
Inside the menu, arrows wrap and skip disabled rows, Home and End go to the
ends, and typeahead uses the shared half-second timeout. Enter or Space
chooses the focused row. Tab and Shift+Tab dismiss the menu and continue
native focus traversal from the trigger. `npm run check:menu-keyboard`
exercises these paths on the reference AVD, including input during opening
and focus restoration on rotation. Evidence is written to
`build/menu-keyboard-check/`.

On the reference AVD, `npm run check:menu-input` switches between touchscreen
and keyboard on this same menu at 440 dp. It checks which item has keyboard
focus after entering by Arrow Down, activation counts and the playing track,
and verifies that the anchor and 48 dp targets stay fixed through both
input paths. PNG and accessibility
XML are saved in `build/menu-input-check/`. This uses Android's native input
and focus handling on the touch-first lab.

The check saves source, backdrop-only and active-glass frames and accessibility
trees in `build/track-menu-check/`. It verifies selection and dismissal and
compares the settled panel on both tracks. It also checks the menu against the
kit placement function in the center and at a lower-right anchor with a longer
label. Append `--ez edgeMenu true` to the launch command to see the second case.
This lab covers viewports with room for both full-height rows and the panel
insets. Scrolling in a shorter viewport remains outside this slice.

Menu-trigger contact deformation, other tiers and accessibility modes,
optical parity, and physical-device release frame measurements remain in
[#24](https://github.com/pruffit/vireuikit/issues/24).

### Track menu motion

The trigger hands its painted body to the menu's existing AGSL lens. The
body gathers into a drop, grows from the placement anchor, then returns
along the same path. Touch the trigger again during closing to reverse the
spring. When Android's animator duration scale is zero, the menu opens and
closes directly at the endpoints.

On the reference AVD, `npm run check:menu-motion` records this sequence,
verifies actual Android frame geometry against the shared spring and menu
model, checks single selection and system reduced motion, and restores the
starting animation scale. Video, frame logs and accessibility XML are saved
in `build/menu-motion-check/`. This is a debug behavioral and visual check.
The release timing driver opens the menu directly to measure the settled scene.

### Pointer input on the reference phone

The touch-first track scene keeps its touch body and hit area with a mouse
or keyboard connected. A hovering mouse or stylus applies the control's
hover material and the enabled menu row's hover ink. Keyboard focus has its
own outline. Touch, mouse and keyboard keep the shared press response on
the visible body while its hit area stays fixed.

Build the debug app and its instrumentation APK. Use the same 440 × 800,
160 dpi reference AVD and substitute its serial if different:

```powershell
.\gradlew.bat assembleDebug assembleDebugAndroidTest
adb -s emulator-5568 install -r build/outputs/apk/debug/VireUIKitAndroidLab-debug.apk
adb -s emulator-5568 install -r -t build/outputs/apk/androidTest/debug/VireUIKitAndroidLab-debug-androidTest.apk
adb -s emulator-5568 shell am instrument -w dev.vireuikit.androidlab.test/dev.vireuikit.androidlab.TrackInputTest
```

Look for `track input PASS` and the delivered event source and tool. The
test injects Android input events through the system input dispatcher and
verifies what reaches the actual buttons. It checks the first arrow after
touch, focus when an enabled row becomes disabled, and the handoff between
pointer ink and the keyboard outline on the three-row menu. It also checks
glass hover pixels, touch targets, viewport width and the activation count.
Screenshots and accessibility XML are saved under `files/track-input/`
in the debug app.
The emulator run exercises injected mouse, touchscreen and key events.
A separate Android View dispatch replay checks that a finger hover event
does not apply the hover material.
Physical pointer hot-plug and changes of the primary pointer remain open.

### Finger contact on the glass actions

The glass Play button and Next track icon use VireGlass's contact model
for an off-center finger press, a drag and the return to rest. The AGSL
lens receives the contact location, signed pull and wave. The kit's
ordinary press response keeps its size and its fixed native hit target.
The menu's carried trigger has its own motion path.

With the debug app and instrumentation APK installed as above, run:

```powershell
adb -s emulator-5568 shell am instrument -w -e mode finger-icon dev.vireuikit.androidlab.test/dev.vireuikit.androidlab.TrackInputTest
adb -s emulator-5568 shell am instrument -w -e mode finger-text dev.vireuikit.androidlab.test/dev.vireuikit.androidlab.TrackInputTest
```

Look for `finger-icon PASS` and `finger-text PASS`. These cases compare
ordinary mouse press with off-center finger contact, check signed pull
against the native shader trace, and compare opposite contact points and
pull directions at the same hit geometry. Cancel restores the original
pixels. A separate tap activates once. Screenshots and accessibility XML
use each mode's prefix under `files/track-input/`.

The [static platform parity gate](parity/README.md) compares the native text button,
icon button and open menu with the published web atoms. It writes one side-by-side
sheet and a machine-readable record of its geometry and semantics checks.

### Window width class

Append `--ez widthClass true` to the same activity command to show the current
window width class. Android resolves the width of the app's laid-out content
in dp using the thresholds from the kit. The track and the open menu stay in
the current activity as the window changes size at fixed density.

On the reference AVD, `npm run check:window-width` temporarily resizes the
display to give the live app 599, 600, and 599 dp. It checks the class, the
focused menu item, its 48 dp target, the trigger anchor, and the active track
after dismissal. Frames, XML, and the original size override are saved under
`build/window-width-check/`. The script restores the display override when
it exits normally or fails an assertion. After an interrupted process, use
the saved `original-size.json` with `adb shell wm size <previous>` (or
`adb shell wm size reset` when the saved override is null).

### Track menu on a folding display

Use a separate AVD named `VireUIKit_Fold_Test` with the installed Android 36
Google APIs x86_64 image and the Pixel 9 Pro Fold profile. The existing
`VireMusic_Test` uses a single display.

```sh
avdmanager create avd -n VireUIKit_Fold_Test -k 'system-images;android-36;google_apis;x86_64' -d pixel_9_pro_fold
emulator -avd VireUIKit_Fold_Test
# From src/native after the AVD boots:
./gradlew installDebug
npm run check:fold-menu
```

The check drives the hinge sensor through 180°, 90°, 0° and 180° and
restores its original angle. It collects Android device state, the active
physical display, activity lifecycle, PNG and accessibility XML under
`build/fold-menu-check/`. It verifies the open menu, focused item, active
track and 48 dp targets as the app moves between inner and cover displays.
On the reference AVD, Android hides the activity when switching to the cover
display. The check brings that same activity back to the foreground.

The lab uses AndroidX WindowManager's actual fold bounds. In half-open
posture, the trigger and settled menu use a single segment. The fold check
covers the vertical book fold and cover-screen reentry. On the same AVD,
`npm run check:fold-restore` rotates an open menu between book and tabletop,
checks Activity recreation, track, Glass and keyboard focus, and restores
the initial display settings. Data is saved in `build/fold-menu-rotation-check/`.
With the system animator scale enabled and the debug test APK installed,
`adb shell am instrument -w -e menuRestore true dev.vireuikit.androidlab.test/dev.vireuikit.androidlab.TrackInputTest`
also checks the saved keyboard focus intent before opening and closing settle.

### Release menu frame timing

Use the 440 × 800, 160 dpi reference AVD. Build `assembleRelease` and locally
sign `VireUIKitAndroidLab-release-unsigned.apk` with the lab's existing Android
SDK debug certificate. This allows an in-place update of the lab package
while retaining the release build's non-debuggable manifest.

```powershell
.\gradlew.bat assembleRelease
$apk = 'build/outputs/apk/release/VireUIKitAndroidLab-release-local.apk'
& "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" sign --ks "$env:USERPROFILE/.android/debug.keystore" --ks-key-alias androiddebugkey --out $apk build/outputs/apk/release/VireUIKitAndroidLab-release-unsigned.apk
adb install -r $apk
node measure-menu-frames.mjs
```

The script opens the existing track menu and changes the native track content
on every fourth Choreographer callback. Each trial discards 24 warm-up updates
and requests 80 timed updates. The trial order is OFF/ON, ON/OFF, OFF/ON, ON/OFF.
The installed app must be in the foreground without system dialogs. The driver
saves its run markers, per-trial `gfxinfo framestats`, geometry, exclusions,
and two track screenshots per mode in `build/menu-release-frames/`.

Run `node measure-menu-frames.mjs --every-vsync` for sustained track
changes on every delivered Android vsync callback. This mode saves a
separate set of raw files in `build/menu-release-every-vsync/`. The logs
include timeline and callback-arrival timestamps. The summary records
estimated unserved opportunities between the first and last callback,
flagged and unmatched HWUI rows, and valid rows with no recorded
presentation timestamp. A missing row does not establish a display drop.
Timing percentiles use valid matches and retain the other counts beside them.

The comparison uses per-trial p50/p95 of Android HWUI
`FrameCompleted - IntendedVsync` joined by `FrameTimelineVsyncId`, plus the
count with `FrameCompleted > FrameDeadline`. The latter is a HWUI deadline
comparison. Physical display presentation and isolated GPU shader duration
require different measurements. This test compares the full menu with and
without glass, including backdrop recording and replay.
