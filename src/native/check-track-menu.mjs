import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const adaptive = process.argv.includes('--adaptive');
const input = process.argv.includes('--input');
const keyboardMenu = process.argv.includes('--keyboard-nav');
const foldRotation = process.argv.includes('--fold-rotate');
const fold = process.argv.includes('--fold') || foldRotation;
const evidence = keyboardMenu ? 'build/menu-keyboard-check' :
  foldRotation ? 'build/fold-menu-rotation-check' : fold ? 'build/fold-menu-check' : input ? 'build/menu-input-check' :
  adaptive ? 'build/window-width-check' : 'build/track-menu-check';
const dumpPath = '/data/local/tmp/vireuikit-track-menu.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
mkdirSync(evidence, { recursive: true });

const reference = await build({
  stdin: {
    contents: "export { menuPlacement } from '../kit/menu.ts'; export { widthClass } from '../kit/adaptive/classes.ts';" +
      " export { windowSegments, segmentOf } from '../kit/adaptive/context.ts';",
    resolveDir: process.cwd(),
  },
  alias: { vireglass: fileURLToPath(import.meta.resolve('vireglass')) },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { menuPlacement, widthClass, windowSegments, segmentOf } = await import('data:text/javascript;base64,' +
  Buffer.from(reference.outputFiles[0].contents).toString('base64'));

function readUi(name) {
  let success = false;
  for (let attempt = 0; attempt < 3 && !success; attempt++) {
    success = shell('uiautomator', 'dump', '--compressed', dumpPath).includes('dumped to:');
  }
  assert(success, 'Android did not return a fresh accessibility hierarchy');
  const xml = shell('cat', dumpPath);
  if (name) writeFileSync(evidence + '/' + name + '.xml', xml);
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map(([, attrs]) =>
    Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => [key, value]))).filter(node => node.package === app);
}

function named(ui, label) {
  return ui.find(node => node.text === label || node['content-desc'] === label);
}

function node(ui, label) {
  const found = named(ui, label);
  assert(found, 'Missing native accessibility node: ' + label);
  return found;
}

function bounds(target) {
  return target.bounds.match(/\d+/g).map(Number);
}

function tap(target) {
  const [left, top, right, bottom] = bounds(target);
  shell('input', 'touchscreen', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2)));
}

function capture(name, width = 440, height = 800, displayId) {
  const png = adb('exec-out', 'screencap', '-p', ...(displayId ? ['-d', displayId] : []));
  writeFileSync(evidence + '/' + name + '.png', png);
  const image = PNG.sync.read(png);
  assert.deepEqual([image.width, image.height], [width, height], 'Unexpected reference AVD screenshot size');
  return image;
}

function assertClosed(ui, count, title) {
  assert.equal(node(ui, 'Track options').class, 'android.widget.Button');
  assert(!named(ui, 'Next track'), 'The menu should be closed');
  node(ui, title);
  node(ui, 'Activations: ' + count);
}

function menuItems(opened, edge = false, target = 48) {
  const disabledLabel = edge ? 'Add to the listening queue' : 'Add to queue';
  for (const label of ['Track options', 'Glass', 'Northbound', 'Night Bus']) {
    assert(!named(opened, label), 'Background announced while the menu is open: ' + label);
  }
  const actionable = opened.filter(node => node.clickable === 'true' || node.focusable === 'true');
  assert(actionable.every(node => ['Next track', disabledLabel].includes(node.text)),
    'Only the native menu rows may be actionable or focusable');
  const next = node(opened, 'Next track');
  assert.equal(next.class, 'android.widget.Button');
  assert.equal(next.enabled, 'true');
  assert.equal(next.clickable, 'true');
  const [left, top, right, bottom] = bounds(next);
  assert(right - left >= target && bottom - top >= target, 'Expected a 48 dp menu item target');
  const disabled = node(opened, disabledLabel);
  assert.equal(disabled.class, 'android.widget.Button');
  assert.equal(disabled.enabled, 'false');
  assert.equal(disabled.focusable, 'false');
  const [disabledLeft, disabledTop, disabledRight, disabledBottom] = bounds(disabled);
  assert(disabledRight - disabledLeft >= target && disabledBottom - disabledTop >= target,
    'Expected the disabled menu item to retain its 48 dp layout');
  const row = opened.find(node => node.class === 'android.widget.LinearLayout');
  assert(row, 'Expected the native menu panel');
  return { next, disabled, panel: bounds(row) };
}

function open(ui, name, edge = false) {
  tap(node(ui, 'Track options'));
  return menuItems(readUi(name), edge);
}

function focusTrigger(closed) {
  for (let attempt = 0; attempt < 3 && node(closed, 'Track options').focused !== 'true'; attempt++) {
    shell('input', 'keyevent', 'KEYCODE_TAB');
    closed = readUi();
  }
  assert.equal(node(closed, 'Track options').focused, 'true', 'Tab must reach the trigger');
}

function keyboardRoundTrip(closed) {
  focusTrigger(closed);
  readUi('glass-keyboard-trigger');
  shell('input', 'keyboard', 'keyevent', 'KEYCODE_ENTER');
  const opened = readUi('glass-keyboard-open');
  assert.equal(menuItems(opened).next.focused, 'true', 'Keyboard opening must focus Next track');
  shell('input', 'keyboard', 'keyevent', 'KEYCODE_TAB');
  const dismissed = readUi('glass-keyboard-tab');
  assertClosed(dismissed, 1, 'Night Bus');
  assert.equal(node(dismissed, 'Glass').focused, 'true', 'Tab must continue past the trigger');
}

function launch(mode, edge = false) {
  const result = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true',
    '--ez', 'widthClass', String(adaptive),
    '--ez', 'keyboardMenu', String(keyboardMenu),
    '--ez', 'traceMenuMotion', String(keyboardMenu),
    '--ez', 'edgeMenu', String(edge),
    '--ez', 'rawBackdrop', String(mode === 'source'), '--ez', 'backdropOnly', String(mode === 'passthrough'));
  assert.match(result, /^Status: ok\s*$/m);
  let closed = readUi();
  if (mode === 'glass') {
    assert.equal(node(closed, 'Glass').checked, 'false');
    tap(node(closed, 'Glass'));
    closed = readUi(edge ? 'edge-closed' : 'glass-closed');
  }
  assert.equal(node(closed, 'Glass').checked, String(mode !== 'source'));
  assertClosed(closed, 0, 'Northbound');
  return closed;
}

function measuredPlacement(opened) {
  const pid = shell('pidof', app).trim();
  const log = adb('logcat', '-d', '--pid', pid, '-s', 'TrackMenuGeometry').toString();
  const match = [...log.matchAll(/viewport=(\d+),(\d+) trigger=(-?\d+),(-?\d+),(\d+),(\d+) natural=(\d+),(\d+) panel=(-?\d+),(-?\d+),(\d+),(\d+)/g)].at(-1);
  assert(match, 'Missing measured menu geometry');
  const [vw, vh, tx, ty, tw, th, mw, mh, x, y, width, height] = match.slice(1).map(Number);
  const trigger = { x: tx, y: ty, width: tw, height: th };
  const intrinsic = { width: mw, height: mh };
  const viewport = { width: vw, height: vh };
  const panel = { x, y, width, height };
  const expected = menuPlacement(trigger, intrinsic, viewport);
  assert.deepEqual(panel, expected.rect, 'Android placement drifted from the shared model');
  assert.deepEqual(opened.panel, [x, y, x + width, y + height], 'Actual panel did not use computed bounds');
  return { viewport, trigger, intrinsic, panel, corner: expected.corner };
}

function scene(mode) {
  let closed = launch(mode);
  const first = open(closed, mode + '-0');
  const geometry = measuredPlacement(first);
  const a = capture(mode + '-0');
  tap(first.next);
  closed = readUi(mode + '-selected');
  assertClosed(closed, 1, 'Night Bus');
  const second = open(closed, mode + '-1');
  const b = capture(mode + '-1');
  if (mode === 'glass') {
    tap(second.disabled);
    menuItems(readUi('glass-disabled'));
    shell('input', 'keyevent', 'KEYCODE_BACK');
    closed = readUi('glass-back');
    assertClosed(closed, 1, 'Night Bus');
    const glassToggle = node(closed, 'Glass');
    open(closed, 'glass-before-outside');
    tap(glassToggle);
    closed = readUi('glass-outside');
    assertClosed(closed, 1, 'Night Bus');
    assert.equal(node(closed, 'Glass').checked, 'true', 'Outside tap leaked through to the background');
    assert.equal(node(closed, 'Track options').focused, 'false', 'Outside tap took focus back');
    keyboardRoundTrip(closed);
    capture('glass-dismissed');
  }
  return { frames: [a, b], geometry };
}

function pixelDelta(first, second, i) {
  return Math.max(Math.abs(first.data[i] - second.data[i]),
    Math.abs(first.data[i + 1] - second.data[i + 1]), Math.abs(first.data[i + 2] - second.data[i + 2]));
}

function adaptiveRoundTrip() {
  assert.match(adb('emu', 'avd', 'name').toString(), /^VireMusic_Test\s/m);
  const density = shell('wm', 'density');
  assert.equal((density.match(/Override density: (\d+)/) ?? density.match(/Physical density: (\d+)/))?.[1], '160');
  const previous = shell('wm', 'size').match(/Override size: (\d+x\d+)/)?.[1];
  const steps = [];
  writeFileSync(evidence + '/original-size.json', JSON.stringify({ previous: previous ?? null }) + '\n');
  try {
    shell('wm', 'size', '599x800');
    let closed = launch('glass');
    node(closed, 'Window width class: compact');
    tap(open(closed, 'before-advance').next);
    closed = readUi('track-advanced');
    assertClosed(closed, 1, 'Night Bus');
    focusTrigger(closed);
    shell('input', 'keyevent', 'KEYCODE_ENTER');
    const pid = shell('pidof', app).trim();
    for (const [step, width] of [[0, 599], [1, 600], [2, 599]]) {
      if (step) shell('wm', 'size', width + 'x800');
      const name = step + '-' + width;
      const opened = menuItems(readUi(name));
      assert.equal(opened.next.focused, 'true', 'Resize lost the focused menu item');
      assert.equal(shell('pidof', app).trim(), pid);
      const placement = measuredPlacement(opened);
      assert.equal(placement.viewport.width, width);
      const log = adb('logcat', '-d', '--pid', pid, '-s', 'WindowWidthClass').toString();
      const recorded = [...log.matchAll(/widthPx=(\d+) density=([\d.]+) widthDp=([\d.]+) class=(\w+)/g)].at(-1)?.slice(1);
      assert.deepEqual(recorded, [String(width), '1.0', width + '.0', widthClass(width)]);
      capture(name, width);
      steps.push({ name, widthDp: width, widthClass: recorded[3], placement });
    }
    shell('input', 'keyevent', 'KEYCODE_ESCAPE');
    closed = readUi('dismissed-after-resize');
    assertClosed(closed, 1, 'Night Bus');
    assert.equal(node(closed, 'Track options').focused, 'true');
    node(closed, 'Window width class: compact');
  } finally {
    shell('wm', 'size', previous ?? 'reset');
    const restored = shell('wm', 'size').match(/Override size: (\d+x\d+)/)?.[1];
    assert.equal(restored, previous, 'The AVD size override was not restored');
  }
  writeFileSync(evidence + '/geometry.json', JSON.stringify(steps, null, 2) + '\n');
  console.log('Window width: ' + steps.map(step => step.widthDp + ' dp ' + step.widthClass).join(', '));
}

if (adaptive) {
  adaptiveRoundTrip();
  process.exit(0);
}
if (keyboardMenu) {
  keyboardNavigation();
  process.exit(0);
}
if (fold) {
  await foldRoundTrip();
  process.exit(0);
}
if (input) {
  inputRoundTrip();
  process.exit(0);
}
const sourceFixture = scene('source');
const passthroughFixture = scene('passthrough');
const glassFixture = scene('glass');
const { frames: source, geometry } = sourceFixture;
const { frames: passthrough } = passthroughFixture;
const { frames: glass } = glassFixture;
assert.deepEqual(passthroughFixture.geometry, geometry);
assert.deepEqual(glassFixture.geometry, geometry);
const edgeOpened = open(launch('glass', true), 'edge-open', true);
const edge = measuredPlacement(edgeOpened);
capture('edge-open');
assert(edge.intrinsic.width > geometry.intrinsic.width + 30, 'Longer label did not widen the menu');
assert.deepEqual(geometry.corner, { x: -1, y: -1 });
assert.deepEqual(edge.corner, { x: 1, y: 1 });
assert.equal(edge.panel.x + edge.panel.width, edge.trigger.x + edge.trigger.width);
assert.equal(edge.panel.y + edge.panel.height, edge.trigger.y + edge.trigger.height);
shell('input', 'keyevent', 'KEYCODE_BACK');
assertClosed(readUi('edge-dismissed'), 0, 'Northbound');
writeFileSync(evidence + '/geometry.json', JSON.stringify({ normal: geometry, edge }, null, 2) + '\n');
let opticalNeighbors = 0;
let changedOutside = 0;
let processedSamples = 0;
// Sample the artwork and track beside the labels, including the upper rounded edge.
for (let y = 388; y <= 418; y++) {
  for (let x = geometry.panel.x + 8; x < geometry.panel.x + geometry.panel.width - 14; x++) {
    const i = (y * 440 + x) * 4;
    for (const state of [0, 1]) {
      assert(pixelDelta(source[state], passthrough[state], i) <= 2, 'The menu missed the displayed track pixels');
      if (pixelDelta(glass[state], passthrough[state], i) >= 8) processedSamples++;
    }
    if (Math.min(...source[0].data.subarray(i, i + 3)) >= 250 &&
      pixelDelta(source[0], source[1], i) === 0 &&
      pixelDelta(passthrough[0], passthrough[1], i) <= 2 &&
      pixelDelta(glass[0], glass[1], i) >= 12) opticalNeighbors++;
  }
  for (let x = 38; x <= 70; x++) {
    const i = (y * 440 + x) * 4;
    if (pixelDelta(source[0], source[1], i) >= 16) changedOutside++;
    for (const state of [0, 1]) {
      assert.equal(pixelDelta(source[state], glass[state], i), 0, 'Glass altered the art outside the panel');
      assert.equal(pixelDelta(source[state], passthrough[state], i), 0,
        'Backdrop-only mode altered the art outside the panel');
    }
  }
}
assert(opticalNeighbors >= 12 && processedSamples >= 60 && changedOutside >= 100,
  'Expected backdrop-dependent processing inside and the native track update outside (' +
  [opticalNeighbors, processedSamples, changedOutside].join('/') + ')');
console.log('Track menu: ' + JSON.stringify({ opticalNeighbors, processedSamples, changedOutside,
  panel: geometry.panel, edge: edge.panel }));

function inputRoundTrip() {
  const key = name => shell('input', 'keyboard', 'keyevent', 'KEYCODE_' + name);
  const captureOpen = name => {
    const items = menuItems(readUi(name));
    capture(name);
    return items;
  };
  const initial = launch('glass');
  const trigger = bounds(node(initial, 'Track options'));
  const [left, top, right, bottom] = trigger;
  assert(right - left >= 48 && bottom - top >= 48, 'Expected a 48 dp trigger target');
  tap(node(initial, 'Track options'));
  const touched = captureOpen('touch-open');
  assert.equal(touched.next.focused, 'false', 'Touch must not give an item keyboard focus');
  const geometry = measuredPlacement(touched);
  assert.deepEqual(geometry.viewport, { width: 440, height: 800 });
  key('DPAD_DOWN');
  const switched = captureOpen('touch-to-keyboard');
  assert.equal(switched.next.focused, 'true', 'ArrowDown must focus the first enabled item');
  assert.deepEqual(measuredPlacement(switched), geometry);
  key('ENTER');
  const advanced = readUi('keyboard-selected');
  assertClosed(advanced, 1, 'Night Bus');
  assert.deepEqual(bounds(node(advanced, 'Track options')), trigger);
  focusTrigger(advanced);
  key('ENTER');
  const fromKeyboard = captureOpen('keyboard-open');
  assert.equal(fromKeyboard.next.focused, 'true', 'Keyboard opening must focus the first enabled item');
  assert.deepEqual(measuredPlacement(fromKeyboard), geometry);
  tap(fromKeyboard.next);
  const returned = readUi('touch-selected');
  assertClosed(returned, 2, 'Northbound');
  assert.deepEqual(bounds(node(returned, 'Track options')), trigger);
  tap(node(returned, 'Track options'));
  const reopened = captureOpen('keyboard-to-touch');
  assert.equal(reopened.next.focused, 'false', 'Touch reopening must clear keyboard item focus');
  assert.deepEqual(measuredPlacement(reopened), geometry);
  key('BACK');
  assertClosed(readUi('dismissed'), 2, 'Northbound');
  writeFileSync(evidence + '/geometry.json', JSON.stringify({ ...geometry, triggerHitBounds: trigger }, null, 2) + '\n');
  console.log('Menu input: touch → keyboard → touch, two activations at fixed width');
}

function keyboardNavigation() {
  const key = name => shell('input', 'keyboard', 'keyevent', 'KEYCODE_' + name);
  const first = 'Next track';
  const last = 'Previous track';
  let geometry;
  const check = (name, focus) => {
    const ui = readUi(name);
    const disabled = node(ui, 'Add to queue');
    assert.equal(disabled.enabled, 'false');
    assert.equal(disabled.focused, 'false');
    assert.equal(disabled.focusable, 'false');
    for (const label of [first, last]) {
      const item = node(ui, label);
      assert.equal(item.class, 'android.widget.Button');
      assert.equal(item.focused, String(label === focus));
      const [left, top, right, bottom] = bounds(item);
      assert(right - left >= 48 && bottom - top >= 48);
    }
    const panel = ui.find(item => item.class === 'android.widget.LinearLayout');
    const measured = measuredPlacement({ panel: bounds(panel) });
    geometry ??= measured;
    assert.deepEqual(measured, geometry, 'Keyboard navigation changed panel geometry');
  };
  focusTrigger(launch('glass'));
  for (const [name, code, label] of [
    ['open-last', 'DPAD_UP', last], ['wrap-first', 'DPAD_DOWN', first],
    ['wrap-last', 'DPAD_UP', last], ['home', 'MOVE_HOME', first],
    ['end', 'MOVE_END', last], ['type-next', 'N', first],
  ]) {
    key(code);
    check(name, label);
  }
  shell('input', 'keyboard', 'keyevent', 'KEYCODE_N', 'KEYCODE_P');
  check('typeahead-keeps-prefix', first);
  key('P');
  check('typeahead-expires', last);
  const display = shell('dumpsys', 'display').match(/isActive=true, displayId=0, uniqueId='local:(\d+)'/)?.[1];
  assert(display, 'No active physical display for the app');
  capture('keyboard-last', 440, 800, display);
  key('ENTER');
  const selected = readUi('selected');
  assertClosed(selected, 1, 'Night Bus');
  assert(!named(selected, last));
  assert.equal(node(selected, 'Track options').focused, 'true');
  key('DPAD_DOWN');
  check('open-first', first);
  key('ESCAPE');
  let dismissed = readUi('dismissed');
  assertClosed(dismissed, 1, 'Night Bus');
  assert.equal(node(dismissed, 'Track options').focused, 'true');
  const tab = reverse => reverse
    ? shell('input', 'keyboard', 'keycombination', 'KEYCODE_SHIFT_LEFT', 'KEYCODE_TAB')
    : key('TAB');
  for (const [direction, reverse] of [['forward', false], ['backward', true]]) {
    focusTrigger(readUi());
    tab(reverse);
    const closedTab = readUi('closed-tab-' + direction);
    assertClosed(closedTab, 1, 'Night Bus');
    assert.equal(node(closedTab, 'Glass').focused, 'true');
    focusTrigger(closedTab);
    key('ENTER');
    check('enter-before-tab-' + direction, first);
    tab(reverse);
    const openTab = readUi('menu-tab-' + direction);
    assertClosed(openTab, 1, 'Night Bus');
    assert.equal(node(openTab, 'Glass').focused, 'true');
    focusTrigger(openTab);
  }
  key('SPACE');
  check('space-open', first);
  key('SPACE');
  dismissed = readUi('space-selected');
  assertClosed(dismissed, 2, 'Northbound');
  assert.equal(node(dismissed, 'Track options').focused, 'true');
  shell('input', 'keyboard', 'keyevent', '--delay', '40', 'KEYCODE_DPAD_DOWN', 'KEYCODE_MOVE_END');
  check('opening-end', last);
  key('ESCAPE');
  assertClosed(readUi(), 2, 'Northbound');
  shell('input', 'keyboard', 'keyevent', '--delay', '40', 'KEYCODE_DPAD_DOWN', 'KEYCODE_P');
  check('opening-typeahead', last);
  const portrait = geometry.viewport;
  const rotationMode = shell('wm', 'user-rotation').trim();
  const rotationSettings = ['user_rotation', 'accelerometer_rotation'].map(name =>
    [name, shell('settings', 'get', 'system', name).trim()]);
  assert.match(rotationMode, /^(free|lock \d)$/);
  try {
    shell('wm', 'user-rotation', 'lock', '1');
    geometry = null;
    check('restored-last', last);
    assert.deepEqual(geometry.viewport, { width: portrait.height, height: portrait.width });
  } finally {
    shell('wm', 'user-rotation', ...rotationMode.split(' '));
    for (const [name, value] of rotationSettings) {
      if (value === 'null') shell('settings', 'delete', 'system', name);
      else shell('settings', 'put', 'system', name, value);
      assert.equal(shell('settings', 'get', 'system', name).trim(), value);
    }
    assert.equal(shell('wm', 'user-rotation').trim(), rotationMode);
  }
  geometry = null;
  check('returned-last', last);
  key('ESCAPE');
  dismissed = readUi('dismissed-after-opening-input');
  assertClosed(dismissed, 2, 'Northbound');
  const [left, top, right, bottom] = bounds(node(dismissed, 'Track options'));
  const x = Math.floor((left + right) / 2);
  const y = Math.floor((top + bottom) / 2);
  shell('input touchscreen tap ' + x + ' ' + y + '; input keyboard keyevent KEYCODE_DPAD_DOWN');
  check('touch-opening-arrow', first);
  key('ESCAPE');
  dismissed = readUi('dismissed-after-touch-arrow');
  assertClosed(dismissed, 2, 'Northbound');
  tap(node(dismissed, 'Track options'));
  check('touch-before-tab', null);
  tab(false);
  dismissed = readUi('dismissed-after-touch-tab');
  assertClosed(dismissed, 2, 'Northbound');
  assert.equal(node(dismissed, 'Glass').focused, 'true');
  tap(node(dismissed, 'Track options'));
  check('touch-before-escape', null);
  key('ESCAPE');
  dismissed = readUi('dismissed-after-touch-escape');
  assertClosed(dismissed, 2, 'Northbound');
  assert.equal(node(dismissed, 'Track options').focused, 'true');
  const pid = shell('pidof', app).trim();
  const log = adb('logcat', '-d', '--pid', pid, '-s', 'TrackMenuKeyboard').toString();
  writeFileSync(evidence + '/key-events.txt', log);
  assert.match(log, /key=123 ready=false active=0 target=2/);
  assert.match(log, /key=44 ready=false active=0 target=2/);
  assert.match(log, /key=20 ready=false active=-1 target=0/);
  writeFileSync(evidence + '/geometry.json', JSON.stringify(geometry, null, 2) + '\n');
  console.log('Keyboard menu: directional open, wrapping, Home/End, typeahead and single activation');
}

async function foldRoundTrip() {
  assert.match(adb('emu', 'avd', 'name').toString(), /^VireUIKit_Fold_Test\s/m);
  const component = app + '/.GlassButtonActivity';
  const transitions = [];
  const angle = async (value, state) => {
    assert.match(adb('emu', 'sensor', 'set', 'hinge-angle0', String(value)).toString(), /OK/);
    for (let attempt = 0; attempt < 20; attempt++) {
      const current = shell('cmd', 'device_state', 'state');
      if (current.includes("name='" + state + "'")) return current;
      await delay(300);
    }
    assert.fail('Android did not commit hinge state ' + state);
  };
  const readHingeAngle = () => adb('emu', 'sensor', 'get', 'hinge-angle0').toString()
    .match(/^hinge-angle0 = (\d+(?:\.\d+)?)\s*$/m)?.[1];
  const initialAngle = readHingeAngle();
  assert(initialAngle, 'No hinge sensor available');
  const rotationMode = shell('wm', 'user-rotation').trim();
  const rotation = shell('settings', 'get', 'system', 'user_rotation').trim();
  const autoRotate = shell('settings', 'get', 'system', 'accelerometer_rotation').trim();
  if (foldRotation) {
    assert.match(rotationMode, /^(free|lock \d)$/);
    writeFileSync(evidence + '/original-rotation.json', JSON.stringify({ rotationMode, rotation, autoRotate }) + '\n');
  }
  writeFileSync(evidence + '/original-hinge.txt', initialAngle + '\n');
  try {
    if (foldRotation) shell('wm', 'user-rotation', 'lock', '0');
    await angle(180, 'OPENED');
    shell('input', 'keyevent', 'KEYCODE_WAKEUP');
    shell('wm', 'dismiss-keyguard');
    const closed = launch('glass');
    tap(open(closed, 'opening-for-selection').next);
    const advanced = readUi('track-advanced');
    assertClosed(advanced, 1, 'Night Bus');
    if (foldRotation) {
      assert.equal(node(advanced, 'Glass').checked, 'true', 'Glass was enabled after launch');
    }
    focusTrigger(advanced);
    shell('input', 'keyboard', 'keyevent', 'KEYCODE_ENTER');
    let activeRecord;
    const scenario = foldRotation ? [
      ['book', 90, 'HALF_OPENED', 0], ['tabletop', 90, 'HALF_OPENED', 1], ['book-return', 90, 'HALF_OPENED', 0],
    ] : [
      ['open', 180, 'OPENED'], ['book', 90, 'HALF_OPENED'],
      ['folded', 0, 'CLOSED'], ['reopened', 180, 'OPENED'],
    ];
    for (const [name, value, state, intendedRotation] of scenario) {
      const deviceState = await angle(value, state);
      if (foldRotation) shell('wm', 'user-rotation', 'lock', String(intendedRotation));
      await delay(600);
      const beforeWake = shell('dumpsys', 'activity', 'activities');
      shell('input', 'keyevent', 'KEYCODE_WAKEUP');
      shell('wm', 'dismiss-keyguard');
      const current = shell('dumpsys', 'activity', 'activities');
      const reentry = !current.split(/\r?\n/).some(line =>
        line.includes('topResumedActivity') && line.includes(app));
      if (reentry) {
        shell('am', 'start', '-W', '--activity-single-top', '--activity-reorder-to-front', '-n', component,
          '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true', '--ez', 'glass', 'true');
      }
      let afterReentry = reentry ? shell('dumpsys', 'activity', 'activities') : current;
      const resumedScene = /topResumedActivity=ActivityRecord\{(\w+) [^\n]*dev\.vireuikit\.androidlab\/\.GlassButtonActivity/;
      // The cover can go to sleep after the hinge reports CLOSED. The single-top
      // intent may already be delivered while System UI still owns the window.
      if (state === 'CLOSED' && !resumedScene.test(afterReentry)) {
        await delay(500);
        shell('input', 'keyevent', 'KEYCODE_WAKEUP');
        shell('wm', 'dismiss-keyguard');
        for (let attempt = 0; attempt < 8 && !resumedScene.test(afterReentry); attempt++) {
          await delay(250);
          afterReentry = shell('dumpsys', 'activity', 'activities');
        }
      }
      writeFileSync(evidence + '/' + name + '-lifecycle.txt',
        'Before wake\n' + beforeWake + '\nAfter wake\n' + current + '\nAfter reentry\n' + afterReentry);
      const resumed = afterReentry.match(resumedScene)?.[1];
      assert(resumed, 'The track scene did not resume in ' + name);
      activeRecord ??= resumed;
      assert.equal(resumed, activeRecord, 'The original activity was replaced in ' + name);
      const display = shell('wm', 'size') + shell('wm', 'density');
      const displayDump = shell('dumpsys', 'display');
      const active = displayDump.match(/isActive=true, displayId=0, uniqueId='local:(\d+)', physicalPort=\d+, orientation=(\d+)/);
      const activeDisplay = active?.[1];
      assert(activeDisplay, 'No active physical display for the app');
      const actualRotation = Number(active[2]);
      if (foldRotation) assert.equal(actualRotation, intendedRotation);
      const physicalSize = display.match(/Physical size: (\d+)x(\d+)/).slice(1).map(Number);
      const [width, height] = actualRotation % 2 ? physicalSize.toReversed() : physicalSize;
      const density = Number(display.match(/Physical density: (\d+)/)[1]) / 160;
      const pid = shell('pidof', app).trim();
      const log = adb('logcat', '-d', '--pid', pid, '-s', 'TrackMenuGeometry', 'TrackMenuPosture').toString();
      writeFileSync(evidence + '/' + name + '-device.txt', deviceState + display + displayDump + current);
      writeFileSync(evidence + '/' + name + '-app.txt', log);
      capture(name, width, height, activeDisplay);
      const opened = menuItems(readUi(name), false, Math.round(48 * density));
      assert.equal(opened.next.focused, 'true', 'Keyboard focus was lost in ' + name);
      const rect = values => {
        const [x, y, width, height] = values.split(',').map(Number);
        return { x, y, width, height };
      };
      const values = [...log.matchAll(/viewport=(\S+) trigger=(\S+) natural=(\S+) panel=(\S+) region=(\S+)/g)].at(-1)?.slice(1);
      assert(values, 'Missing app geometry in ' + name);
      const [vw, vh] = values[0].split(',').map(Number);
      const window = { width: vw, height: vh };
      assert.deepEqual(window, { width, height });
      const trigger = rect(values[1]);
      const [naturalWidth, naturalHeight] = values[2].split(',').map(Number);
      const panel = rect(values[3]);
      const region = rect(values[4]);
      const feature = [...log.matchAll(/state=(HALF_OPENED|FLAT|NO_FOLD)(?: orientation=(\w+) occlusion=(\w+) fold=(\S+))?/g)].at(-1)?.slice(1);
      assert(feature, 'Missing AndroidX posture in ' + name);
      let posture = { kind: 'flat' };
      if (state === 'HALF_OPENED') {
        const horizontal = name === 'tabletop';
        assert.deepEqual(feature.slice(0, 2), ['HALF_OPENED', horizontal ? 'HORIZONTAL' : 'VERTICAL']);
        posture = { kind: horizontal ? 'tabletop' : 'book',
          fold: { bounds: rect(feature[3]), occluding: feature[2] === 'FULL' } };
      } else {
        assert.notEqual(feature[0], 'HALF_OPENED');
      }
      const expectedRegion = segmentOf(trigger, windowSegments({ window, posture }));
      assert.deepEqual(region, expectedRegion, 'Menu must use its trigger segment');
      assert.deepEqual(panel, menuPlacement(trigger, { width: naturalWidth, height: naturalHeight }, region,
        { margin: Math.round(8 * density) }).rect);
      assert.deepEqual(opened.panel, [panel.x, panel.y, panel.x + panel.width, panel.y + panel.height]);
      transitions.push({ name, state, window, density, posture, trigger, panel, region, reentry, actualRotation,
        activityRecord: resumed, physicalDisplayId: activeDisplay });
    }
    const narrow = transitions[foldRotation ? 1 : 2];
    assert.notEqual(transitions[0].window.width, narrow.window.width, 'Display geometry did not change');
    assert.deepEqual(transitions[0].panel, transitions.at(-1).panel);
    shell('input', 'keyboard', 'keyevent', 'KEYCODE_ESCAPE');
    const dismissed = readUi('dismissed');
    assertClosed(dismissed, 1, 'Night Bus');
    if (foldRotation) {
      assert.equal(node(dismissed, 'Glass').checked, 'true', 'Glass selection was lost on recreation');
      const pid = shell('pidof', app).trim();
      const events = adb('logcat', '-b', 'events', '-d', '--pid', pid, '-s', 'wm_on_create_called', 'wm_on_destroy_called')
        .toString().split(/\r?\n/).filter(line => line.includes('[' + activeRecord + ',' + component.replace('/.', '.') + ','));
      writeFileSync(evidence + '/activity-events.txt', events.join('\n') + '\n');
      assert.deepEqual(events.map(line => line.match(/wm_on_(create|destroy)_called:/)[1]),
        ['create', 'destroy', 'create', 'destroy', 'create'], 'Expected both rotations to recreate the activity');
    }
    assert.equal(node(dismissed, 'Track options').focused, 'true');
  } finally {
    assert.match(adb('emu', 'sensor', 'set', 'hinge-angle0', initialAngle).toString(), /OK/);
    assert.equal(Number(readHingeAngle()), Number(initialAngle), 'The hinge angle was not restored');
    if (foldRotation) {
      shell('wm', 'user-rotation', ...rotationMode.split(' '));
      for (const [setting, value] of [['user_rotation', rotation], ['accelerometer_rotation', autoRotate]]) {
        if (value === 'null') shell('settings', 'delete', 'system', setting);
        else shell('settings', 'put', 'system', setting, value);
        assert.equal(shell('settings', 'get', 'system', setting).trim(), value);
      }
      assert.equal(shell('wm', 'user-rotation').trim(), rotationMode);
      writeFileSync(evidence + '/restored-rotation.json', JSON.stringify({ rotationMode, rotation, autoRotate }) + '\n');
    }
  }
  writeFileSync(evidence + '/geometry.json', JSON.stringify(transitions, null, 2) + '\n');
  console.log('Fold menu: ' + transitions.map(step => step.state + ' ' + step.window.width + '×' + step.window.height).join(' → '));
}
