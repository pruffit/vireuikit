# Android lab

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

This slice covers the default plain labeled touch button, with immediate state
feedback. Glass opt-in and its material and motion states, adaptive input tiers,
icon button, menu, web render parity, and release frame measurements remain in
[#24](https://github.com/pruffit/vireuikit/issues/24).
