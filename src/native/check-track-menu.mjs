import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const adaptive = process.argv.includes('--adaptive');
const input = process.argv.includes('--input');
const evidence = input ? 'build/menu-input-check' :
  adaptive ? 'build/window-width-check' : 'build/track-menu-check';
const dumpPath = '/data/local/tmp/vireuikit-track-menu.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
mkdirSync(evidence, { recursive: true });

const reference = await build({
  stdin: {
    contents: "export { menuPlacement } from '../kit/menu.ts'; export { widthClass } from '../kit/adaptive/classes.ts';",
    resolveDir: process.cwd(),
  },
  alias: { vireglass: fileURLToPath(import.meta.resolve('vireglass')) },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { menuPlacement, widthClass } = await import('data:text/javascript;base64,' +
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

function capture(name, width = 440) {
  const png = adb('exec-out', 'screencap', '-p');
  writeFileSync(evidence + '/' + name + '.png', png);
  const image = PNG.sync.read(png);
  assert.deepEqual([image.width, image.height], [width, 800], 'Unexpected reference AVD screenshot size');
  return image;
}

function assertClosed(ui, count, title) {
  assert.equal(node(ui, 'Track options').class, 'android.widget.Button');
  assert(!named(ui, 'Next track'), 'The menu should be closed');
  node(ui, title);
  node(ui, 'Activations: ' + count);
}

function menuItems(opened, edge = false) {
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
  assert(right - left >= 48 && bottom - top >= 48, 'Expected a 48 dp menu item target');
  const disabled = node(opened, disabledLabel);
  assert.equal(disabled.class, 'android.widget.Button');
  assert.equal(disabled.enabled, 'false');
  assert.equal(disabled.focusable, 'false');
  const [disabledLeft, disabledTop, disabledRight, disabledBottom] = bounds(disabled);
  assert(disabledRight - disabledLeft >= 48 && disabledBottom - disabledTop >= 48,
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
  shell('input', 'keyevent', 'KEYCODE_ENTER');
  const opened = readUi('glass-keyboard-open');
  assert.equal(menuItems(opened).next.focused, 'true', 'Keyboard opening must focus Next track');
  shell('input', 'keyevent', 'KEYCODE_TAB');
  assert.equal(menuItems(readUi('glass-keyboard-tab')).next.focused, 'true',
    'Tab escaped the open menu');
  shell('input', 'keyevent', 'KEYCODE_ESCAPE');
  const dismissed = readUi('glass-keyboard-dismissed');
  assertClosed(dismissed, 1, 'Night Bus');
  assert.equal(node(dismissed, 'Track options').focused, 'true', 'Escape must restore trigger focus');
}

function launch(mode, edge = false) {
  const result = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true',
    '--ez', 'widthClass', String(adaptive),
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
  key('TAB');
  const switched = captureOpen('touch-to-keyboard');
  assert.equal(switched.next.focused, 'true', 'Tab must focus the first enabled item');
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
