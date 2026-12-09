import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const icon = process.argv.includes('--icon');
const evidence = icon ? 'build/icon-glass-check' : 'build/track-glass-check';
const dumpPath = '/data/local/tmp/vireuikit-track-glass.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
mkdirSync(evidence, { recursive: true });

function readUi(name) {
  shell('uiautomator', 'dump', dumpPath);
  const xml = shell('cat', dumpPath);
  if (name) writeFileSync(evidence + '/' + name + '.xml', xml);
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map(([, attrs]) =>
    Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => [key, value])));
}

function node(ui, label) {
  const matching = ui.filter(attrs => attrs.package === app &&
    (attrs.text === label || attrs['content-desc'] === label));
  assert.equal(matching.length, 1, 'Expected one native accessibility node for ' + label);
  return matching[0];
}

function bounds(node) {
  const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number);
  return { left, top, right, bottom, x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
}

function tap({ x, y }) {
  shell('input', 'tap', String(x), String(y));
}

function motion(action, { x, y }) {
  shell('input', 'motionevent', action, String(x), String(y));
}

function capture(name) {
  const png = adb('exec-out', 'screencap', '-p');
  writeFileSync(evidence + '/' + name + '.png', png);
  return PNG.sync.read(png);
}

async function hold(box, release, count) {
  motion('DOWN', box);
  try {
    await setTimeout(250);
    const outcome = release ? 'held' : 'before-cancel';
    const image = capture(outcome);
    node(readUi(outcome), 'Activations: ' + count);
    motion(release ? 'UP' : 'CANCEL', box);
    return image;
  } catch (error) {
    motion('CANCEL', box);
    throw error;
  }
}

async function scene(mode) {
  const result = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'rawBackdrop', String(mode === 'source'),
    '--ez', 'backdropOnly', String(mode === 'passthrough'), '--ez', 'iconButton', String(icon));
  assert.match(result, /^Status: ok\s*$/m);
  let ui = readUi();
  const toggle = node(ui, 'Glass');
  if (mode === 'glass') {
    assert.equal(toggle.checked, 'false');
    tap(bounds(toggle));
    ui = readUi();
  }
  assert.equal(node(ui, 'Glass').checked, String(mode !== 'source'));

  const frames = [];
  let buttonBounds;
  let held;
  let cancelled;
  let materials;
  for (const [index, title] of ['Northbound', 'Night Bus', 'Northbound'].entries()) {
    const name = mode + '-' + index;
    ui = readUi(name);
    const button = node(ui, 'Next track');
    assert.equal(button.class, 'android.widget.Button');
    assert.equal(button.clickable, 'true');
    assert.equal(button.enabled, 'true');
    if (icon) {
      assert.equal(button.text, '');
      assert.equal(button['content-desc'], 'Next track');
    }
    buttonBounds ??= button.bounds;
    assert.equal(button.bounds, buttonBounds);
    node(ui, title);
    node(ui, 'Activations: ' + index);
    frames.push(capture(name));
    const box = bounds(button);
    if (icon && mode === 'glass' && index === 0) {
      held = await hold(box, true, index);
    } else if (icon && mode === 'glass' && index === 1) {
      await hold(box, false, index);
      node(readUi('cancelled'), 'Activations: 1');
      cancelled = capture('cancelled');
      tap({ x: box.left + 2, y: box.y });
    } else if (index < 2) {
      tap(box);
    }
  }
  if (icon && mode === 'glass') {
    const pid = shell('pidof', app).trim();
    const log = adb('logcat', '-d', '--pid', pid, '-s', 'VireButtonLens').toString();
    writeFileSync(evidence + '/material.log', log);
    materials = [...log.matchAll(/widthDp=([\d.]+) u_ior=([\d.]+)/g)]
      .map(([, width, ior]) => [Number(width), Number(ior)]);
  }
  return { frames, box: bounds({ bounds: buttonBounds }), held, cancelled, materials };
}

function delta(first, second, x, y) {
  const at = (y * first.width + x) * 4;
  return Math.max(...[0, 1, 2].map(channel =>
    Math.abs(first.data[at + channel] - second.data[at + channel])));
}

function whiteAt(image, x, y) {
  const at = (y * image.width + x) * 4;
  return Math.min(image.data[at], image.data[at + 1], image.data[at + 2]) >= 250;
}

function points(box, ranges) {
  return ranges.flatMap(([l, r, t, b]) =>
    Array.from({ length: b - t + 1 }, (_, y) =>
      Array.from({ length: r - l + 1 }, (_, x) => [box.x + l + x, box.y + t + y])).flat());
}

function glyphEdges(image, box) {
  let total = 0;
  for (let y = box.y - 4; y <= box.y + 4; y++) {
    let sharpest = 0;
    for (let x = box.x - 8; x <= box.x + 9; x++) {
      const offset = (y * image.width + x) * 4;
      sharpest = Math.max(sharpest, Math.abs(image.data[offset] - image.data[offset - 4]));
    }
    total += sharpest;
  }
  return Math.round(total / 9);
}

const source = await scene('source');
const passthrough = await scene('passthrough');
const glass = await scene('glass');
assert.deepEqual(source.box, passthrough.box);
assert.deepEqual(source.box, glass.box);
for (const fixture of [source, passthrough, glass]) {
  for (const frame of fixture.frames) {
    assert.deepEqual([frame.width, frame.height], [440, 800], 'Use the 440 × 800 reference AVD');
  }
}

const under = points(source.box, icon ? [[-12, 12, -16, -9], [-12, 12, 9, 16]] :
  [[-34, 34, -18, -8], [-34, 34, 8, 18]]);
const outside = points(source.box, [[-187, -106, -24, 24], [106, 187, -24, 24]]);
const count = (region, predicate) => region.filter(([x, y]) => predicate(x, y)).length;
const changed = (region, [a, b]) => count(region, (x, y) => delta(a, b, x, y) >= 16);
const sourceChange = changed(under, source.frames);
const glassChange = changed(under, glass.frames);
const outsideChange = changed(outside, source.frames);
assert(sourceChange >= (icon ? 25 : 80) && glassChange >= (icon ? 25 : 60) && outsideChange >= 200,
  'The track update must change the displayed source both under and outside the lens');
// A stationary tint would leave these unchanged white source pixels unchanged.
const opticalNeighbors = count(under, (x, y) =>
  whiteAt(source.frames[0], x, y) && delta(source.frames[0], source.frames[1], x, y) === 0 &&
  delta(passthrough.frames[0], passthrough.frames[1], x, y) <= 2 &&
  delta(glass.frames[0], glass.frames[1], x, y) >= 16);
assert(opticalNeighbors >= (icon ? 10 : 30), 'Glass did not sample the neighboring changing track pixels');
for (const index of [0, 1]) {
  assert.equal(count(under, (x, y) => delta(source.frames[index], passthrough.frames[index], x, y) > 2), 0,
    'Backdrop-only mode did not receive the current displayed track pixels');
  assert(count(under, (x, y) => delta(glass.frames[index], passthrough.frames[index], x, y) >= 8) >= (icon ? 20 : 60),
    'The normal lens must visibly process both source tracks');
  for (const fixture of [passthrough, glass]) {
    assert.equal(count(outside, (x, y) => delta(source.frames[index], fixture.frames[index], x, y) > 0), 0,
      'The lens changed pixels outside the button');
  }
}
for (const fixture of [source, passthrough, glass]) {
  assert.equal(count([...under, ...outside], (x, y) => delta(fixture.frames[0], fixture.frames[2], x, y) > 0),
    0, 'Returning to the first track must restore its pixels');
}
if (icon) {
  const { box, frames, held, cancelled, materials } = glass;
  assert(box.right - box.left >= 48 && box.bottom - box.top >= 48, 'Expected a 48 dp Android target');
  assert.equal(box.right - box.left, box.bottom - box.top, 'Expected a square target');
  const button = points(box, [[box.left - box.x, box.right - box.x - 1,
    box.top - box.y, box.bottom - box.y - 1]]);
  assert.equal(count(button, (x, y) => delta(cancelled, frames[1], x, y) > 0), 0,
    'Icon did not restore its pixels after cancellation');
  for (const fixture of [source, passthrough, glass]) {
    assert.equal(count(button, (x, y) => delta(fixture.frames[0], fixture.frames[2], x, y) > 0),
      0, 'Returning to the first track did not restore the icon pixels');
  }
  const [rest, pressed, returned] = materials;
  assert.equal(rest[0], 44);
  assert.equal(pressed[0], 52);
  assert(pressed[1] > rest[1], 'Held optics did not change refraction index');
  assert.deepEqual(returned, rest);
  const outerBand = points(box, [[-5, 5, -25, -23], [-5, 5, 23, 25]]);
  assert(count(outerBand, (x, y) => delta(held, frames[0], x, y) >= 8) >= 8,
    'No visible held growth beyond the resting circle');
  const inkEdges = [glyphEdges(frames[0], box), glyphEdges(held, box)];
  assert(inkEdges[0] >= 75 && inkEdges[1] < inkEdges[0] * 0.7,
    'Held icon edges did not soften: ' + inkEdges.join(' -> '));
  console.log('Icon glass: ' + JSON.stringify({ target: box.right - box.left, rest, pressed, inkEdges }));
}
console.log('Track glass: ' + JSON.stringify({ sourceChange, glassChange, outsideChange, opticalNeighbors }));
