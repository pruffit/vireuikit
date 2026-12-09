import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const evidence = 'build/track-glass-check';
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
  const matching = ui.filter(attrs => attrs.text === label && attrs.package === app);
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

function capture(name) {
  const png = adb('exec-out', 'screencap', '-p');
  writeFileSync(evidence + '/' + name + '.png', png);
  return PNG.sync.read(png);
}

function scene(mode) {
  const result = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'rawBackdrop', String(mode === 'source'),
    '--ez', 'backdropOnly', String(mode === 'passthrough'));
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
  for (const [index, title] of ['Northbound', 'Night Bus', 'Northbound'].entries()) {
    const name = mode + '-' + index;
    ui = readUi(name);
    const button = node(ui, 'Next track');
    assert.equal(button.class, 'android.widget.Button');
    assert.equal(button.clickable, 'true');
    assert.equal(button.enabled, 'true');
    buttonBounds ??= button.bounds;
    assert.equal(button.bounds, buttonBounds);
    node(ui, title);
    node(ui, 'Activations: ' + index);
    frames.push(capture(name));
    if (index < 2) tap(bounds(button));
  }
  return { frames, box: bounds({ bounds: buttonBounds }) };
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

const source = scene('source');
const passthrough = scene('passthrough');
const glass = scene('glass');
assert.deepEqual(source.box, passthrough.box);
assert.deepEqual(source.box, glass.box);
for (const fixture of [source, passthrough, glass]) {
  for (const frame of fixture.frames) {
    assert.deepEqual([frame.width, frame.height], [440, 800], 'Use the 440 × 800 reference AVD');
  }
}

const under = points(source.box, [[-34, 34, -18, -8], [-34, 34, 8, 18]]);
const outside = points(source.box, [[-187, -106, -24, 24], [106, 187, -24, 24]]);
const count = (region, predicate) => region.filter(([x, y]) => predicate(x, y)).length;
const changed = (region, [a, b]) => count(region, (x, y) => delta(a, b, x, y) >= 16);
const sourceChange = changed(under, source.frames);
const glassChange = changed(under, glass.frames);
const outsideChange = changed(outside, source.frames);
assert(sourceChange >= 80 && glassChange >= 60 && outsideChange >= 200,
  'The track update must change the displayed source both under and outside the lens');
// A stationary tint would leave these unchanged white source pixels unchanged.
const opticalNeighbors = count(under, (x, y) =>
  whiteAt(source.frames[0], x, y) && delta(source.frames[0], source.frames[1], x, y) === 0 &&
  delta(passthrough.frames[0], passthrough.frames[1], x, y) <= 2 &&
  delta(glass.frames[0], glass.frames[1], x, y) >= 16);
assert(opticalNeighbors >= 30, 'Glass did not sample the neighboring changing track pixels');
for (const index of [0, 1]) {
  assert.equal(count(under, (x, y) => delta(source.frames[index], passthrough.frames[index], x, y) > 2), 0,
    'Backdrop-only mode did not receive the current displayed track pixels');
  assert(count(under, (x, y) => delta(glass.frames[index], passthrough.frames[index], x, y) >= 8) >= 60,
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
console.log('Track glass: ' + JSON.stringify({ sourceChange, glassChange, outsideChange, opticalNeighbors }));
