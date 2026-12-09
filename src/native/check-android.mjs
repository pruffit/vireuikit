import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { PNG } from 'pngjs';

const activity = 'dev.vireuikit.androidlab/.SmokeActivity';
const adb = (...args) => execFileSync('adb', args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 });
const sdk = Number(adb('shell', 'getprop', 'ro.build.version.sdk').toString().trim());
assert(sdk >= 33, 'This smoke needs Android API 33 or newer');
mkdirSync('build/smoke', { recursive: true });

async function screenshot(mode) {
  const started = adb('shell', 'am', 'start', '-S', '-W', '-n', activity,
    '--ez', 'glass', String(mode !== 'off'), '--ez', 'backdropOnly', String(mode === 'backdrop'));
  assert.match(started.toString(), /^Status: ok\s*$/m, 'The lab activity did not start');
  for (let attempt = 0; attempt < 12; attempt++) {
    await setTimeout(1000);
    const bytes = adb('exec-out', 'screencap', '-p');
    writeFileSync('build/smoke/glass-' + mode + '.png', bytes);
    const png = PNG.sync.read(bytes);
    assert(png.width >= 420 && png.height >= 480, 'Use a portrait display of at least 420 x 480 pixels');
    const x = Math.floor(png.width / 2);
    const y = Math.floor(png.height / 2);
    // Outside the lens, a dark and a light stripe must be visible at their known intensity.
    if (luminance(png, x - 190, y) < 40 && luminance(png, x + 204, y) < 40 &&
        luminance(png, x - 204, y) > 230 && luminance(png, x + 190, y) > 230) {
      return png;
    }
  }
  throw new Error('Stripe scene did not become visible in mode ' + mode + '. See build/smoke.');
}

function luminance(png, x, y) {
  const at = (y * png.width + x) * 4;
  return 0.2126 * png.data[at] + 0.7152 * png.data[at + 1] + 0.0722 * png.data[at + 2];
}

function stripeEdges(png, y, center) {
  const edges = [];
  for (let x = center - 174; x <= center + 174; x++) {
    const before = luminance(png, x - 1, y);
    const after = luminance(png, x, y);
    if ((before < 128) === (after < 128)) continue;
    const contrast = luminance(png, x + 3, y) - luminance(png, x - 4, y);
    if (Math.abs(contrast) >= 70) edges.push({ x, sign: Math.sign(contrast) });
  }
  return edges;
}

const off = await screenshot('off');
const neutral = await screenshot('backdrop');
const on = await screenshot('on');
assert.deepEqual([neutral.width, neutral.height], [off.width, off.height], 'Capture size changed');
assert.deepEqual([on.width, on.height], [off.width, off.height], 'Capture size changed');

const centerX = Math.floor(on.width / 2);
const centerY = Math.floor(on.height / 2);
const moved = [];
for (const dy of [-36, -18, 0, 18, 36]) {
  const y = centerY + dy;
  assert.deepEqual(stripeEdges(neutral, y, centerX), stripeEdges(off, y, centerX),
    'VireGlass backdrop mode must preserve the baseline stripe positions');
  for (let x = 0; x < on.width; x++) {
    if (Math.abs(x - centerX) <= 184) continue;
    const at = (y * on.width + x) * 4;
    assert.equal(on.data.readUInt32LE(at), off.data.readUInt32LE(at),
      'Backdrop changed outside the lens at ' + x + ', ' + y);
  }

  const baseline = stripeEdges(neutral, y, centerX);
  assert.equal(baseline.length, 15, 'The glass-off capture must contain the known stripe edges');
  assert(baseline.every(({ x }) => (x - centerX) % 24 === 0),
    'The glass-off stripe edges must be at their expected positions');
  for (const edge of stripeEdges(on, y, centerX)) {
    const relativeX = Math.abs(edge.x - centerX);
    if (relativeX < 144 || relativeX > 174) continue;
    const shift = Math.min(...baseline.filter(({ sign }) => sign === edge.sign)
      .map(({ x }) => Math.abs(x - edge.x)));
    if (shift >= 2 && shift <= 15) moved.push(shift);
  }
}

assert(moved.length >= 5, 'Expected refraction at the bevel, found only ' + moved.length + ' moved edges');
console.log('API ' + sdk + ': ' + moved.length + ' bevel stripe edges shifted by ' +
  Math.min(...moved) + '–' + Math.max(...moved) +
  ' px. Backdrop-only edges and exterior pixels matched on all five sampled rows.');
