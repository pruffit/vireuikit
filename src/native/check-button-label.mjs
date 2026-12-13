import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { PNG } from 'pngjs';
import { shouldInkBeLight } from 'vireglass';
import { statsFromSamples } from 'vireglass/dom';

const evidence = 'build/button-label-check';
const app = 'dev.vireuikit.androidlab';
const viewport = { width: 440, height: 800 };
mkdirSync(evidence, { recursive: true });

function adb(args, input) {
  return execFileSync('adb', args, { input, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
}

function upload(file, data) {
  writeFileSync(evidence + '/' + file, data);
  // The Windows adb shell client can translate binary stdin as text.
  adb(['shell', '-T', `run-as ${app} sh -c 'base64 -d >cache/${file}'`], data.toString('base64'));
  const sent = adb(['shell', 'run-as', app, 'sha256sum', 'cache/' + file]).toString().split(' ')[0];
  assert.equal(sent, createHash('sha256').update(data).digest('hex'), 'Incomplete backdrop upload: ' + file);
}

function sampleBackdrop(bytes) {
  const image = PNG.sync.read(bytes);
  const pixels = [];
  // Resting Play bounds on the reference display.
  for (let y = 378; y < 422; y++) {
    for (let x = 184; x < 256; x++) {
      const p = 4 * (y * image.width + x);
      pixels.push({ r: image.data[p], g: image.data[p + 1], b: image.data[p + 2] });
    }
  }
  const sample = statsFromSamples(pixels);
  return { ...sample, lightInk: shouldInkBeLight(sample, false) };
}

// The browser supplies only the lab backdrops. The entire button is rendered by Android.
async function fixtures() {
  const bundle = await build({
    entryPoints: ['../../lab/backdrops.ts'],
    bundle: true, format: 'iife', globalName: 'lab', write: false,
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport });
    await page.setContent('<main style="position:fixed;inset:0;isolation:isolate"></main>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const names = await page.evaluate(() => [...lab.BACKDROPS, 'split']);
    const samples = new Map();
    for (const name of names) {
      assert.match(name, /^[a-z]+$/);
      await page.evaluate(async kind => {
        const stage = document.querySelector('main');
        if (kind === 'split') {
          stage.replaceChildren();
          stage.style.background = 'linear-gradient(90deg, #121216 50%, #f2f2f4 50%)';
        } else {
          await lab.paintBackdrop(stage, kind);
          const url = stage.firstElementChild.style.backgroundImage;
          if (url) {
            const image = new Image();
            image.src = url.slice(5, -2);
            await image.decode();
          }
        }
      }, name);
      const png = await page.screenshot();
      const sample = sampleBackdrop(png);
      samples.set(name, sample);
      upload('label-' + name + '.png', png);
      upload('label-' + name + '.json', Buffer.from(JSON.stringify(sample)));
    }
    return samples;
  } finally {
    await browser.close();
  }
}

function frame(name) {
  const file = 'label-' + name + '.png';
  const data = adb(['exec-out', 'run-as', app, 'cat', 'files/track-input/' + file]);
  writeFileSync(evidence + '/' + file, data);
  return PNG.sync.read(data);
}

function luminance(image, p) {
  const linear = i => {
    const value = image.data[p + i] / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
}

function profile(name, sample) {
  const label = frame(name);
  const glass = frame(name + '-glass');
  // Estimate the ink mask from matching pixels with and without the label.
  // Normalizing squared gradients by ink energy rejects a mere change in opacity.
  const ink = (x, y) => {
    const p = 4 * (y * label.width + x);
    const sum = image => image.data[p] + image.data[p + 1] + image.data[p + 2];
    const delta = (sample.lightInk ? 3 * 255 : 0) - sum(glass);
    return delta ? (sum(label) - sum(glass)) / delta : 0;
  };
  let energy = 0, edges = 0, mass = 0, peak = 0;
  const contrast = [[], []];
  for (let y = 388; y < 412; y++) {
    for (let x = 200; x < 240; x++) {
      const value = ink(x, y);
      if (value > 0.6) {
        const p = 4 * (y * label.width + x);
        const a = luminance(label, p) + 0.05, b = luminance(glass, p) + 0.05;
        contrast[Number(x >= 220)].push(Math.max(a, b) / Math.min(a, b));
      }
      mass += value;
      peak = Math.max(peak, value);
      energy += value ** 2;
      edges += (value - ink(x - 1, y)) ** 2 + (value - ink(x, y - 1)) ** 2;
    }
  }
  const medianContrast = contrast.map(side => side.sort((a, b) => a - b)[Math.floor(side.length / 2)]);
  return { mass, peak, sharpness: edges / energy, medianContrast };
}

const samples = await fixtures();
const names = [...samples.keys()];
const output = adb(['shell', 'am', 'instrument', '-w', '-e', 'mode', 'button-label',
  '-e', 'backdrops', names.join(','), app + '.test/' + app + '.TrackInputTest']).toString();
assert.match(output, /button-label PASS/, output);
const results = names.map(name => ({
  name, rest: profile(name + '-rest', samples.get(name)), held: profile(name + '-held', samples.get(name)),
}));
writeFileSync(evidence + '/measurements.json', JSON.stringify(results, null, 2) + '\n');
for (const { name, rest, held } of results) {
  console.log(name, { rest, held });
  assert(rest.mass > 50 && rest.peak > 0.7 && rest.sharpness > 0.5, 'Missing sharp Play label: ' + name);
  assert(held.mass > 0.7 * rest.mass && held.mass < 1.6 * rest.mass && held.peak > 0.6,
    'Held Play label lost its core or spread too far: ' + name);
  assert(held.sharpness < 0.8 * rest.sharpness, 'Held Play edges did not soften: ' + name);
  assert([...rest.medianContrast, ...held.medianContrast].every(value => value >= 4.5),
    'Poor median contrast in one half of the Play label: ' + name);
}
