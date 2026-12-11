# Web and Android static parity gate

This check compares the accepted VireUIKit 0.10.0 atoms with the Android lab for [#24](https://github.com/pruffit/vireuikit/issues/24). It runs Chromium against the published npm package and checks native device screenshots and UI Automator XML. It writes one unscaled comparison sheet, full PNGs and a JSON receipt with measurements and file hashes.

## Scenes

| Case | Visible text or glyph | State and backdrop |
| --- | --- | --- |
| Text button | Play | Resting glass, zero activations, 8 px alternating neutral stripes |
| Icon button | Next track, with the original vector path | Resting glass, zero activations, Northbound · Field Notes · Quiet mix · 3:28 |
| Open menu | Track options, with Next track and disabled Add to queue | Open glass on the same initial track, without an active item |

The web fixture recreates the native host at 440 × 800 CSS px and DPR 1. The native reference is VireMusic_Test on API 36 at 440 × 800 px, 160 dpi, default font scale and English locale. The track is HTML on the web and Android views on the device. Text rendering, ink and shadow are native to each platform. The report uses the same fixed crop on both captures for each scene.

## Capture and compare

Follow the [Android lab prerequisites](../README.md). From the repository root in PowerShell, with the test AVD running:

```powershell
npm ci
npm ci --prefix src/native
npx playwright install chromium
adb devices -l
New-Item -ItemType Directory -Force src/native/build/platform-parity | Out-Null
npm pack vireuikit@0.10.0 --pack-destination src/native/build/platform-parity
npm run --prefix src/native capture:platform-parity -- emulator-5568 build/platform-parity/device
npm run --prefix src/native check:platform-parity -- build/platform-parity/device build/platform-parity/report build/platform-parity/vireuikit-0.10.0.tgz
```

Use your emulator serial and a new device output directory. Both npm commands resolve relative arguments from `src/native`. Capture builds and installs the checkout's debug APK. It reads the effective API, display size, density, font scale and locale from the AVD. It verifies the installed APK SHA-256 before and after the cases. The device receipt records these observations and the capture time and SHA-256 of every screenshot, UI Automator XML dump and geometry log extract. The gate checks the complete receipt and the current application sources before using those inputs.

The VireUIKit tarball must match the pinned npm SHA-512. The runner bundles VireGlass 3.0.0 from the root lockfile. The Android lab has its own VireGlass 3.7.0 pin. The gate writes `parity-sheet.html`, `parity-sheet.png`, `parity-evidence.json` and the input PNG/XML files. Use an empty report directory for an independent run.

A saved device directory with its receipt can be replayed offline once the dependencies, Chromium and the tarball are installed. The optional fourth npm argument is a previous web menu archive containing `evidence.json` and `web-open.png`. The current release still runs the menu cases. The gate checks the archived PNG hash and compares its recorded geometry and row semantics against the current released render before reusing the frame. The sheet and JSON mark that screenshot as archived. Device capture can be stopped once its receipt is written.

## Outcomes

A required observation that fails sets exit code 1. Input corruption, missing files, bad fixture identity and replay failures also exit nonzero. The report records individual scope and status. Passing observations apply only to the supplied states.

| Criteria in [the acceptance spec](../../../docs/acceptance.md) | Required observation |
| --- | --- |
| B12, B13, B21, I8 | Buttons have a unique role and expected name on the web and are enabled, clickable and focusable in Android XML. One tap produces one recorded activation on each platform. Web plain mode keeps the action usable and detaches the filter. |
| I5 and the touch-tier dimensions | Both web button bodies are 44 high with radius 22. The web icon button is circular and its glyph box is 22 square. The sheet derives the Android body dimensions from the measured hit areas and touch-tier model. |
| AD2 and touch floors | Chromium reports coarse primary and available pointers. Controls meet 44 CSS px on the web and 48 dp on Android. The touch tier stays 44 high even where the target is larger. |
| N2, N5, N10, N12 and N13 | The web menu is named by its trigger. Both XML and DOM show Next track followed by disabled Add to queue, with each row appearing once and in the same visual order. The enabled choice closes the menu and advances once. The disabled choice leaves both rows, the original track and zero activations. At settled size the panel lies inside the viewport and its leading top corner meets the trigger's corner at pixel resolution. One web backdrop filter is active on the panel. |
| Fixture registration | Shared solid background samples have the same RGB values at registered locations. The button centers align within half of one native layout pixel. The fixed report crops preserve scale. |

The large-window and hybrid inputs in AD, posture and fold transitions, Android keyboard behavior, screen-reader speech, and accessibility settings are outside this run. Held states in B/I, N8–N9 and N11 motion, rendered Android button and glyph bounds, and the calibrated body and rim criteria B26–B27 and N15 remain unverified. Local median RGB and the web filter-disable diagnostic are recorded as measurements. Final visual acceptance belongs to Danya.
