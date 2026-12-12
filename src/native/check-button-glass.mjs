import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { PNG } from 'pngjs';

const evidence = 'build/glass-button-check';
const component = 'dev.vireuikit.androidlab/.GlassButtonActivity';
const dumpPath = '/data/local/tmp/vireuikit-glass-button.xml';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
const sdk = Number(shell('getprop', 'ro.build.version.sdk').trim());
assert(sdk >= 33, 'This check needs Android API 33 or newer');
mkdirSync(evidence, { recursive: true });

function readUi(name) {
  shell('uiautomator', 'dump', dumpPath);
  const xml = shell('cat', dumpPath);
  if (name) writeFileSync(evidence + '/' + name + '.xml', xml);
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map(([, attrs]) =>
    Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => [key, value])));
}

function node(label, ui) {
  const match = ui.find(attrs => attrs.text === label && attrs.package === 'dev.vireuikit.androidlab');
  assert(match, 'Missing Android accessibility node for ' + label);
  return match;
}

function bounds(attrs) {
  const [left, top, right, bottom] = attrs.bounds.match(/\d+/g).map(Number);
  return { left, top, right, bottom, x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
}

function click({ x, y }) {
  shell('input', 'tap', String(x), String(y));
}

function motion(action, x, y, source = 'touchscreen') {
  shell('input', source, 'motionevent', action, String(x), String(y));
}

async function open(short, backdropOnly, reverse = false) {
  const output = shell('am', 'start', '-S', '-W', '-n', component,
    '--ez', 'shortLabel', String(short), '--ez', 'backdropOnly', String(backdropOnly),
    '--ez', 'reverseStripes', String(reverse), '--ez', 'glass', String(reverse));
  assert.match(output, /^Status: ok\s*$/m);
  await setTimeout(1000);
}

function capture(name) {
  const bytes = adb('exec-out', 'screencap', '-p');
  if (name) writeFileSync(evidence + '/' + name + '.png', bytes);
  return PNG.sync.read(bytes);
}

function tone(image, x, y) {
  const offset = (y * image.width + x) * 4;
  const [r, g, b] = image.data.subarray(offset, offset + 3);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function sameBody(first, second, box) {
  for (let y = box.top; y < box.bottom; y++) {
    const start = (y * first.width + box.left) * 4;
    const end = (y * first.width + box.right) * 4;
    if (!first.data.subarray(start, end).equals(second.data.subarray(start, end))) return false;
  }
  return true;
}

async function settledBody(rest, box, name) {
  const until = performance.now() + 2500;
  do {
    const frame = capture();
    if (sameBody(rest, frame, box)) {
      writeFileSync(evidence + '/' + name + '.png', PNG.sync.write(frame));
      return;
    }
    await setTimeout(50);
  } while (performance.now() < until);
  assert.fail('The button did not return to its original resting pixels: ' + name);
}

async function holdAndRelease(box, rest) {
  let down = false;
  const start = () => {
    motion('DOWN', box.x, box.y);
    down = true;
  };
  const finish = () => {
    motion('UP', box.x, box.y);
    down = false;
  };
  try {
    start();
    await setTimeout(300);
    capture('long-held');
    node('Activations: 0', readUi('long-held'));
    finish();
    node('Activations: 1', readUi('long-released'));
    await settledBody(rest, box, 'long-released');

    start();
    await setTimeout(200);
    motion('MOVE', box.x, box.top - 20);
    await settledBody(rest, box, 'long-cancelled');
    motion('MOVE', box.x, box.y);
    finish();
    node('Activations: 1', readUi('long-cancelled'));

    start();
    await setTimeout(200);
    motion('CANCEL', box.x, box.y);
    down = false;
    node('Activations: 1', readUi('long-system-cancel'));
    await settledBody(rest, box, 'long-system-cancel');
    const pid = shell('pidof', 'dev.vireuikit.androidlab').trim();
    const report = adb('logcat', '-d', '--pid', pid, '-s', 'VireButtonLens').toString();
    writeFileSync(evidence + '/long-material.log', report);
    const indices = [...report.matchAll(/u_ior=([\d.]+)/g)].map(([, value]) => Number(value));
    assert(indices[1] > indices[0], 'The held material must change refraction index');
    assert.deepEqual(indices, [indices[0], indices[1], indices[0], indices[1], indices[0], indices[1], indices[0]],
      'Expected to restore resting optics after release, leave and external cancellation');
    // Measure the kit body separately from the contact light outside its contour.
    motion('DOWN', box.x, box.y, 'mouse');
    try {
      await setTimeout(250);
      return capture('long-held-geometry');
    } finally {
      motion('CANCEL', box.x, box.y, 'mouse');
    }
  } finally {
    if (down) motion('CANCEL', box.x, box.y);
  }
}

function heldGeometry(rest, held, neutral, box) {
  const heights = [rest, held].map(img => {
    const visible = [];
    for (let y = box.top; y < box.bottom; y++) {
      if (Math.abs(y - box.y) < 10) continue;
      let changed = 0;
      for (let x = box.x - 12; x <= box.x + 12; x++) {
        if (Math.abs(tone(img, x, y) - tone(neutral, x, y)) >= 8) changed++;
      }
      if (changed >= 5) visible.push(y);
    }
    assert(visible.some(y => y < box.y) && visible.some(y => y > box.y), 'Missing lens silhouette');
    return visible.at(-1) - visible[0] + 1;
  });
  assert(heights[1] > heights[0] && Math.abs(heights[1] / heights[0] - 1.06) <= 0.045,
    'Held lens did not grow by about six percent: ' + heights.join(' -> '));
  return heights;
}

function compare(off, on, neutral, reversed, box) {
  for (const image of [on, neutral, reversed]) {
    assert.deepEqual([image.width, image.height], [off.width, off.height], 'Capture size changed');
  }
  const spans = [];
  const moved = [];
  for (const dy of [-13, -9, 9, 13]) {
    const y = box.y + dy;
    const difference = (first, second, x) => Math.abs(tone(first, x, y) - tone(second, x, y));
    const plain = [];
    const optical = [];
    for (let x = box.left; x < box.right; x++) {
      if (difference(off, neutral, x) >= 8) plain.push(x);
      if (difference(on, neutral, x) >= 8) optical.push(x);
    }
    assert(plain.length && optical.length, 'Expected both button bodies to be visible');
    assert(Math.abs(plain[0] - optical[0]) <= 2 &&
      Math.abs(plain.at(-1) - optical.at(-1)) <= 2, 'The lens boundary drifted away from the button');
    spans.push(optical.at(-1) - optical[0] + 1);
    for (let x = box.left - 10; x < box.right + 10; x++) {
      if (x < plain[0] - 2 || x > plain.at(-1) + 2) {
        assert(difference(on, neutral, x) <= 1, 'Glass changed exterior pixels');
      }
    }

    // Swapping the scene's light and dark stripes removes stationary rim light and
    // tint from the comparison. A zero crossing marks a boundary between samples
    // of the two source stripes even when blur has softened its output.
    const signal = x => tone(on, x, y) - tone(reversed, x, y);
    for (let x = plain[0] + 4; x <= plain.at(-1) - 4; x++) {
      if (x - plain[0] > 18 && plain.at(-1) - x > 18) continue;
      const step = tone(neutral, x, y) - tone(neutral, x - 1, y);
      if (Math.abs(step) < 70) continue;
      const sign = Math.sign(step);
      const offsets = [0, -1, 1, -2, 2, -3, 3];
      const shift = offsets.find(offset =>
        sign * signal(x + offset - 1) < 0 && sign * signal(x + offset) >= 0);
      if (shift && Math.abs(signal(x + shift) - signal(x + shift - 1)) >= 8) {
        moved.push(Math.abs(shift));
      }
    }
  }
  assert(moved.length >= 2, 'No displaced stripe transitions in the visible bevel');

  const luminance = value => value <= 10.3 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4;
  const contrast = [];
  for (let y = box.y - 6; y <= box.y + 6; y++) {
    for (let x = box.left + 18; x < box.right - 18; x++) {
      if (tone(neutral, x, y) > 40 || tone(on, x, y) > 45) continue;
      const backdrop = Math.min(tone(on, x, box.y - 10), tone(on, x, box.y + 10));
      contrast.push((luminance(backdrop) + 0.05) / (luminance(tone(on, x, y)) + 0.05));
    }
  }
  assert(contrast.length >= 15, 'Could not recognize the original foreground label through the glass');
  const minimum = Math.min(...contrast);
  assert(minimum >= 4.5, 'Insufficient contrast at a sampled label pixel: ' + minimum.toFixed(2));
  return { width: Math.max(...spans), edges: moved.length, shifts: [...new Set(moved)], minimum };
}

async function run(short) {
  const name = short ? 'short' : 'long';
  const label = short ? 'Play' : 'Continue to the next track';
  await open(short, false);
  const initial = readUi(name + '-off');
  const action = node(label, initial);
  assert.equal(action.class, 'android.widget.Button');
  assert.equal(action.enabled, 'true');
  const box = bounds(action);
  const toggle = node('Glass', initial);
  assert.equal(toggle.checked, 'false', 'Glass should be off on launch');
  const off = capture(name + '-off');
  click(bounds(toggle));
  const enabled = readUi(name + '-on');
  assert.equal(node('Glass', enabled).checked, 'true');
  assert.equal(node(label, enabled).bounds, action.bounds, 'Turning on glass changed the hit target');
  const on = capture(name + '-on');
  node('Activations: 0', enabled);
  const held = short ? null : await holdAndRelease(box, on);
  click(box);
  node(short ? 'Activations: 1' : 'Activations: 2', readUi(name + '-activation'));
  click(bounds(toggle));
  assert.equal(node('Glass', readUi()).checked, 'false');
  await open(short, true);
  const backdrop = readUi();
  assert.equal(node('Glass', backdrop).checked, 'true');
  assert.equal(node(label, backdrop).bounds, action.bounds);
  const neutral = capture(name + '-backdrop');
  await open(short, false, true);
  readUi();
  const reversed = capture(name + '-reversed');
  return {
    target: box.right - box.left,
    ...compare(off, on, neutral, reversed, box),
    ...(held ? { heldHeight: heldGeometry(on, held, neutral, box) } : {}),
  };
}

const long = await run(false);
const short = await run(true);
assert(long.target - short.target >= 40 && long.width - short.width >= 35,
  'Changing the label did not resize both hit target and lens');
console.log('Android API ' + sdk + ' glass button: ' + JSON.stringify({ long, short }));
