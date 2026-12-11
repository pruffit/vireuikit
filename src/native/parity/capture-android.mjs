import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';

const [repository, serial, outputArgument] = process.argv.slice(2);
assert(outputArgument, 'Usage: node capture-android.mjs <checkout> <serial> <new-output-dir>');
const output = resolve(outputArgument);
const nativeRoot = resolve(repository, 'src/native');
const apk = join(nativeRoot, 'build/outputs/apk/debug/VireUIKitAndroidLab-debug.apk');
const app = 'dev.vireuikit.androidlab';
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
const device = (...args) => execFileSync('adb', ['-s', serial, ...args], { timeout: 25_000, maxBuffer: 16 * 1024 * 1024 });
const shell = (...args) => device('shell', ...args).toString().trim();
const runId = randomUUID();
const dumpPath = '/data/local/tmp/vireuikit-parity-' + runId + '.xml';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => join(output, name);
const inputs = {};
const applicationInputs = ['src/native/src', 'src/native/build.gradle', 'src/native/settings.gradle',
  'src/native/gradle', 'src/native/package-lock.json', 'src/native/generate-button.mjs',
  'src/native/generate-glass.mjs', 'src/native/button-model.ts', 'src/kit'];
const nativeCommit = git('rev-parse', 'HEAD');
function assertNativeSources() {
  assert.equal(git('diff', nativeCommit, '--', ...applicationInputs), '',
    'Capture requires committed native application inputs');
  assert.equal(git('ls-files', '--others', '--exclude-standard', '--', ...applicationInputs), '',
    'Capture requires tracked native application inputs');
}
assertNativeSources();

function deviceSettings() {
  const size = shell('wm', 'size');
  const density = shell('wm', 'density');
  const displayedSize = [...size.matchAll(/size:\s*(\d+)x(\d+)/gi)].at(-1)?.slice(1).map(Number);
  const densityDpi = Number([...density.matchAll(/density:\s*(\d+)/gi)].at(-1)?.[1]);
  const configuration = shell('am', 'get-config');
  const locale = configuration.match(/\b([a-z]{2}-r[A-Z]{2})\b/)?.[1];
  const fontScaleSetting = shell('settings', 'get', 'system', 'font_scale');
  const fontScale = fontScaleSetting === 'null' ? 1 : Number(fontScaleSetting);
  return {
    serial, avd: device('emu', 'avd', 'name').toString().split(/\r?\n/)[0].trim(),
    api: Number(shell('getprop', 'ro.build.version.sdk')),
    fingerprint: shell('getprop', 'ro.build.fingerprint'),
    width: displayedSize?.[0], height: displayedSize?.[1], densityDpi, fontScale, locale,
    observations: { size, density, fontScaleSetting, configuration },
  };
}

function installedApk() {
  const paths = shell('pm', 'path', app).split(/\r?\n/);
  assert.equal(paths.length, 1, 'Expected one installed APK');
  assert.match(paths[0], /^package:\/.*\/base\.apk$/);
  const pulled = file('installed.apk');
  try {
    device('pull', paths[0].slice('package:'.length), pulled);
    return sha256(readFileSync(pulled));
  } finally {
    rmSync(pulled, { force: true });
  }
}

function save(name, bytes) {
  assert(!inputs[name], 'Duplicate capture: ' + name);
  writeFileSync(file(name), bytes, { flag: 'wx' });
  inputs[name] = { sha256: sha256(bytes), capturedAt: new Date().toISOString() };
}

async function readUi(name) {
  let dumped = false;
  for (let attempt = 0; attempt < 4 && !dumped; attempt++) {
    await delay(350);
    dumped = shell('uiautomator', 'dump', '--compressed', dumpPath).includes('dumped to:');
  }
  assert(dumped, 'Android did not return a fresh accessibility hierarchy');
  const bytes = device('exec-out', 'cat', dumpPath);
  const nodes = [...bytes.toString().matchAll(/<node\b([^>]*)>/g)].map(([, attributes]) =>
    Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])))
    .filter(node => node.package === app);
  assert(nodes.length > 0, 'Expected the Android lab foreground accessibility tree');
  if (name) save(name + '.xml', bytes);
  return nodes;
}

function named(nodes, label) {
  const matches = nodes.filter(node => (node.text || node['content-desc']) === label);
  assert.equal(matches.length, 1, 'Expected one native node for ' + label);
  return matches[0];
}

function tap(nodes, label) {
  const [left, top, right, bottom] = named(nodes, label).bounds.match(/\d+/g).map(Number);
  shell('input', 'touchscreen', 'tap', String(Math.floor((left + right) / 2)), String(Math.floor((top + bottom) / 2)));
}

async function capture(name, label) {
  const nodes = await readUi(name);
  named(nodes, label);
  const png = device('exec-out', 'screencap', '-p');
  const decoded = PNG.sync.read(png);
  assert.deepEqual([decoded.width, decoded.height], [settings.width, settings.height]);
  save(name + '.png', png);
  return nodes;
}

function launch(flags) {
  assert.match(shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    ...flags.flatMap(name => ['--ez', name, 'true'])), /^Status: ok\s*$/m);
}

mkdirSync(output);
const settings = deviceSettings();
assert.deepEqual([settings.api, settings.width, settings.height, settings.densityDpi, settings.fontScale],
  [36, 440, 800, 160, 1], 'Use the reference emulator display and font scale');
assert.equal(settings.locale, 'en-rUS', 'Use English (United States) for the reference labels');
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
execFileSync(java, ['-classpath', 'gradle/wrapper/gradle-wrapper.jar',
  'org.gradle.wrapper.GradleWrapperMain', 'assembleDebug'], { cwd: nativeRoot, stdio: 'inherit' });
assertNativeSources();
assert.match(device('install', '-r', apk).toString(), /\bSuccess\b/, 'Install the checkout debug APK');
const apkSha256 = sha256(readFileSync(apk));
assert.equal(installedApk(), apkSha256, 'The installed APK differs from the selected local build');
const startedAt = new Date().toISOString();

try {
  launch(['shortLabel']);
  const plainText = await capture('android-text-source', 'Play');
  assert.equal(named(plainText, 'Glass').checked, 'false');
  tap(plainText, 'Glass');
  const text = await capture('android-text', 'Play');
  assert.equal(named(text, 'Glass').checked, 'true');
  tap(text, 'Play');
  named(await readUi('android-text-activated'), 'Activations: 1');

  launch(['trackBackdrop', 'iconButton', 'rawBackdrop']);
  await capture('android-icon-source', 'Northbound');
  launch(['trackBackdrop', 'iconButton', 'glass']);
  const icon = await capture('android-icon', 'Next track');
  assert.equal(named(icon, 'Glass').checked, 'true');
  tap(icon, 'Next track');
  named(await readUi('android-icon-activated'), 'Activations: 1');

  launch(['trackBackdrop', 'trackMenu', 'glass']);
  const closed = await readUi('android-menu-closed');
  assert.equal(named(closed, 'Glass').checked, 'true');
  named(closed, 'Northbound');
  named(closed, 'Activations: 0');
  tap(closed, 'Track options');
  const opened = await capture('android-open', 'Next track');
  const pid = shell('pidof', app);
  assert.match(pid, /^\d+$/);
  const placement = device('logcat', '-d', '--pid', pid, '-s', 'TrackMenuGeometry').toString();
  const geometry = [...placement.matchAll(/viewport=(\d+),(\d+) trigger=(\d+),(\d+),(\d+),(\d+) natural=\d+,\d+ panel=(\d+),(\d+),(\d+),(\d+)/g)].at(-1);
  assert(geometry, 'Missing the native panel placement log');
  const [width, height, tx, ty, tw, th, x, y, pw, ph] = geometry.slice(1).map(Number);
  save('android-geometry.json', JSON.stringify({
    viewport: { width, height }, trigger: { x: tx, y: ty, width: tw, height: th },
    panel: { x, y, width: pw, height: ph },
  }, null, 2) + '\n');
  tap(opened, 'Add to queue');
  await capture('android-menu-disabled', 'Next track');
  shell('input', 'keyevent', 'KEYCODE_ESCAPE');
  const afterDisabled = await readUi('android-menu-after-disabled-close');
  named(afterDisabled, 'Track options');
  named(afterDisabled, 'Northbound');
  named(afterDisabled, 'Activations: 0');
  tap(afterDisabled, 'Track options');
  tap(await readUi(), 'Next track');
  const selected = await readUi('android-menu-activated');
  named(selected, 'Track options');
  named(selected, 'Night Bus');
  named(selected, 'Activations: 1');
  assert.deepEqual(deviceSettings(), settings, 'Emulator configuration changed during capture');
  assert.equal(installedApk(), apkSha256, 'The installed APK changed during capture');
  assertNativeSources();
  writeFileSync(file('android-receipt.json'), JSON.stringify({
    schema: 1, runId, startedAt, finishedAt: new Date().toISOString(),
    nativeCommit, nativeSourceTree: git('rev-parse', nativeCommit + ':src/native/src'),
    apkSha256, device: settings, inputs,
  }, null, 2) + '\n', { flag: 'wx' });
  console.log('Captured', Object.keys(inputs).length, 'native inputs with APK SHA-256', apkSha256);
} finally {
  shell('rm', '-f', dumpPath);
}
