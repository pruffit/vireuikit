import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const evidence = 'build/track-menu-check';
const dumpPath = '/data/local/tmp/vireuikit-track-menu.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
mkdirSync(evidence, { recursive: true });

function readUi(name) {
  shell('uiautomator', 'dump', '--compressed', dumpPath);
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
  shell('input', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2)));
}

function capture(name) {
  const png = adb('exec-out', 'screencap', '-p');
  writeFileSync(evidence + '/' + name + '.png', png);
  const image = PNG.sync.read(png);
  assert.deepEqual([image.width, image.height], [440, 800], 'Use the 440 × 800 reference AVD');
  return image;
}

function assertClosed(ui, count, title) {
  assert.equal(node(ui, 'Track options').class, 'android.widget.Button');
  assert(!named(ui, 'Next track'), 'The menu should be closed');
  node(ui, title);
  node(ui, 'Activations: ' + count);
}

function menuItems(opened) {
  for (const label of ['Track options', 'Glass', 'Northbound', 'Night Bus']) {
    assert(!named(opened, label), 'Background announced while the menu is open: ' + label);
  }
  const actionable = opened.filter(node => node.clickable === 'true' || node.focusable === 'true');
  assert(actionable.every(node => ['Next track', 'Add to queue'].includes(node.text)),
    'Only the native menu rows may be actionable or focusable');
  const next = node(opened, 'Next track');
  assert.equal(next.class, 'android.widget.Button');
  assert.equal(next.enabled, 'true');
  assert.equal(next.clickable, 'true');
  const [left, top, right, bottom] = bounds(next);
  assert(right - left >= 48 && bottom - top >= 48, 'Expected a 48 dp menu item target');
  const disabled = node(opened, 'Add to queue');
  assert.equal(disabled.class, 'android.widget.Button');
  assert.equal(disabled.enabled, 'false');
  assert.equal(disabled.focusable, 'false');
  return { next, disabled };
}

function open(ui, name) {
  tap(node(ui, 'Track options'));
  return menuItems(readUi(name));
}

function keyboardRoundTrip(closed) {
  for (let attempt = 0; attempt < 3 && node(closed, 'Track options').focused !== 'true'; attempt++) {
    shell('input', 'keyevent', 'KEYCODE_TAB');
    closed = readUi();
  }
  assert.equal(node(closed, 'Track options').focused, 'true', 'Tab must reach the trigger');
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

function scene(mode) {
  const result = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true',
    '--ez', 'rawBackdrop', String(mode === 'source'), '--ez', 'backdropOnly', String(mode === 'passthrough'));
  assert.match(result, /^Status: ok\s*$/m);
  let closed = readUi();
  if (mode === 'glass') {
    assert.equal(node(closed, 'Glass').checked, 'false');
    tap(node(closed, 'Glass'));
    closed = readUi('glass-closed');
  }
  assert.equal(node(closed, 'Glass').checked, String(mode !== 'source'));
  assertClosed(closed, 0, 'Northbound');
  const first = open(closed, mode + '-0');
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
  return [a, b];
}

function pixelDelta(first, second, i) {
  return Math.max(Math.abs(first.data[i] - second.data[i]),
    Math.abs(first.data[i + 1] - second.data[i + 1]), Math.abs(first.data[i + 2] - second.data[i + 2]));
}

const source = scene('source');
const passthrough = scene('passthrough');
const glass = scene('glass');
let opticalNeighbors = 0;
let changedOutside = 0;
let processedSamples = 0;
for (let y = 388; y <= 413; y++) {
  for (let x = 170; x <= 264; x++) {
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
  'Expected backdrop-dependent processing inside and the native track update outside');
console.log('Track menu: ' + JSON.stringify({ opticalNeighbors, processedSamples, changedOutside }));
