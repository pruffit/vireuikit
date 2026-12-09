import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { PNG } from 'pngjs';

const evidence = 'build/button-check';
const component = 'dev.vireuikit.androidlab/.ButtonActivity';
const actionLabel = 'Continue to the next track';
const dumpPath = '/data/local/tmp/vireuikit-button.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
const input = (...args) => shell('input', ...args.map(String));

function readUi(snapshot) {
  shell('uiautomator', 'dump', dumpPath);
  const xml = shell('cat', dumpPath);
  if (snapshot) writeFileSync(evidence + '/' + snapshot + '.xml', xml);
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map(([, attrs]) =>
    Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => [key, value])));
}

function findNode(nodes, label) {
  const node = nodes.find(node => node.text === label);
  assert(node, 'Could not find "' + label + '" in the Android accessibility tree');
  return node;
}

function bounds(node) {
  const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number);
  return { left, top, right, bottom, x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
}

function checkCount(value, nodes = readUi()) {
  findNode(nodes, 'Activations: ' + value);
}

function capture(name) {
  const bytes = adb('exec-out', 'screencap', '-p');
  writeFileSync(evidence + '/' + name + '.png', bytes);
  return PNG.sync.read(bytes);
}

function channel(png, x, y) {
  return png.data[(y * png.width + x) * 4];
}

function bodySpan(png, box) {
  const background = channel(png, box.left - 4, box.y);
  const rows = [];
  for (let y = box.top; y < box.bottom; y++) {
    // Sample the top and bottom of the capsule, away from the label.
    if (Math.abs(y - box.y) < (box.bottom - box.top) * 0.26) continue;
    if (channel(png, box.x, y) < background - 10) rows.push(y);
  }
  assert(rows.some(y => y < box.y) && rows.some(y => y > box.y), 'Button body did not render');
  return { top: rows[0], height: rows.at(-1) - rows[0] + 1 };
}

mkdirSync(evidence, { recursive: true });
assert.match(shell('am', 'start', '-S', '-W', '-n', component), /^Status: ok\s*$/m);
await setTimeout(1000);
input('tap', 10, 100);
const starting = readUi('rest');
checkCount(0, starting);
const enabled = findNode(starting, actionLabel);
const disabled = findNode(starting, 'Unavailable');
assert.equal(enabled.class, 'android.widget.Button');
assert.equal(disabled.class, 'android.widget.Button');
assert.equal(enabled.enabled, 'true');
assert.equal(enabled.clickable, 'true');
assert.equal(enabled.focusable, 'true');
assert.equal(enabled.focused, 'false');
assert.equal(disabled.enabled, 'false');
const density = [...shell('wm', 'density').matchAll(/density:\s*(\d+)/gi)].at(-1)?.[1] / 160;
assert(density > 0, 'Could not read the display density');
const target = bounds(enabled);
assert((target.right - target.left) / density >= 48 && (target.bottom - target.top) / density >= 48,
  'Expected an Android target of at least 48 dp on both axes');

const restImage = capture('rest');
const rest = bodySpan(restImage, target);
assert(Math.abs(rest.height - 44 * density) <= 2, 'Expected a 44 dp resting body');
const background = channel(restImage, target.left - 4, target.y);
const bodyColumns = [];
const labelColumns = [];
for (let x = target.left; x < target.right; x++) {
  if (channel(restImage, x, target.y) < background - 10) bodyColumns.push(x);
  for (let y = target.y - Math.round(8 * density); y <= target.y + Math.round(8 * density); y++) {
    if (channel(restImage, x, y) < background - 90) labelColumns.push(x);
  }
}
assert(labelColumns.length > 0, 'Button label did not render');
const leading = labelColumns[0] - bodyColumns[0];
const trailing = bodyColumns.at(-1) - labelColumns.at(-1);
assert(leading >= 20 * density - 1 && trailing >= 20 * density - 1,
  'The long label intrudes on the capsule padding');
let held;
let pointerDown = false;
try {
  input('motionevent', 'DOWN', target.x, target.y);
  pointerDown = true;
  await setTimeout(250);
  held = bodySpan(capture('held'), target);
  const growth = held.height / rest.height - 1;
  assert(Math.abs(growth - 0.06) <= 2 / rest.height, 'Held button did not grow by about six percent');
  assert(held.height > rest.height, 'Held button did not grow');

  input('motionevent', 'MOVE', target.x, target.top - 20);
  await setTimeout(250);
  assert.deepEqual(bodySpan(capture('left-target'), target), rest, 'Leaving did not cancel the press');
  input('motionevent', 'MOVE', target.x, target.y);
  input('motionevent', 'UP', target.x, target.y);
  pointerDown = false;
} finally {
  if (pointerDown) input('motionevent', 'CANCEL', target.x, target.y);
}
checkCount(0);

input('tap', target.x, target.y);
checkCount(1);
const unavailable = bounds(disabled);
input('tap', unavailable.x, unavailable.y);
checkCount(1);

input('keyevent', 'KEYCODE_TAB');
assert.equal(findNode(readUi('keyboard-focus'), actionLabel).focused, 'true',
  'Tab did not give the button focus');
const focused = bodySpan(capture('keyboard-focus'), target);
assert(focused.top < rest.top, 'Keyboard focus ring did not render');
input('keyevent', 'KEYCODE_ENTER');
checkCount(2);
input('keyevent', 'KEYCODE_SPACE');
checkCount(3, readUi('activated'));

console.log('Android button: Button role and labels, enabled/disabled, ' +
  ((target.bottom - target.top) / density) + ' dp target, ' +
  rest.height + ' -> ' + held.height + ' px while held, ' + leading + '/' + trailing +
  ' px label padding, cancel on leave, ' +
  'touch and Enter/Space activation, keyboard focus ring.');
