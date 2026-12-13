import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const app = 'dev.vireuikit.androidlab';
const out = 'build/menu-motion-check';
const xmlPath = '/data/local/tmp/vireuikit-menu-motion.xml';
const videoPath = '/data/local/tmp/vireuikit-menu-motion.mp4';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
const write = (name, data) => writeFileSync(out + '/' + name, data);
mkdirSync(out, { recursive: true });

const reference = await build({
  stdin: { contents: "export * from '../kit/morph'; export { menuPlacement, menuSurfaceFrame } from '../kit/menu';",
    resolveDir: process.cwd() },
  alias: { vireglass: fileURLToPath(import.meta.resolve('vireglass')) },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const kit = await import('data:text/javascript;base64,' + Buffer.from(reference.outputFiles[0].contents).toString('base64'));

function ui(name) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!shell('uiautomator', 'dump', '--compressed', xmlPath).includes('dumped to:')) continue;
    const xml = shell('cat', xmlPath);
    if (name) write(name + '.xml', xml);
    return xml;
  }
  assert.fail('Missing fresh accessibility XML');
}

function boxFor(xml, label) {
  const found = [...xml.matchAll(/<node\b[^>]*>/g)].map(([node]) => node)
    .find(node => node.includes('text="' + label + '"'));
  assert(found, 'Missing ' + label);
  return found.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
}

function tap(x, y) {
  shell('input', 'touchscreen', 'tap', String(x), String(y));
}

function middle([left, top, right, bottom]) {
  return [Math.floor((left + right) / 2), Math.floor((top + bottom) / 2)];
}

function launch() {
  assert.match(shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true', '--ez', 'glass', 'true',
    '--ez', 'traceMenuMotion', 'true'), /^Status: ok\s*$/m);
  return shell('pidof', app).trim();
}

function trace(pid, name) {
  const log = adb('logcat', '-d', '--pid', pid, '-s', 'TrackMenuMotion', 'TrackMenuGeometry').toString();
  write(name + '.log', log);
  const geometry = log.match(/viewport=440,800 trigger=([^\s]+) natural=([^\s]+) panel=([^\s]+)/);
  assert(geometry);
  const shape = (text, radius) => {
    const [x,y,width,height] = text.split(',').map(Number);
    return { x,y,width,height,radius: radius ?? height / 2 };
  };
  const trigger = shape(geometry[1]);
  const [width, height] = geometry[2].split(',').map(Number);
  const menu = shape(geometry[3], 35);
  const viewport = {x: 0, y: 0, width: 440, height: 800};
  const placement = kit.menuPlacement(trigger, { width, height }, viewport);
  assert.deepEqual(menu, { ...placement.rect, radius: menu.radius });
  const steps = [...log.matchAll(/stage=(\w+) time=(\d+) dt=([\d.Ee+-]+) open=(\w+) moving=(\w+) box=([^\s]+) anchor=([^\s]+) merge=(\w+) ink=([^\s]+)/g)];
  assert(steps.length);
  const state = kit.createGrowthState();
  const closeEnough = (value, expected) => assert(Math.abs(value - expected) < 0.0002, value + ' versus ' + expected);
  const frames = steps.map(([, stage, time, dt, open, moving, shape, pin, merge, ink]) => {
    const opening = open === 'true';
    const [x,y] = pin.split(',').map(Number);
    assert.deepEqual({x,y}, placement.anchor);
    if (stage !== 'handoff') kit.stepGrowth(state, Number(dt), opening, stage === 'instant');
    const frame = kit.menuSurfaceFrame(trigger, menu, {x,y}, kit.growthPhase(state), viewport);
    const observed = shape.split(',').map(Number);
    [frame.box.x, frame.box.y, frame.box.width, frame.box.height, frame.box.radius]
      .forEach((value, i) => closeEnough(observed[i], value));
    assert.equal(merge === 'true', Boolean(frame.morph));
    const [outgoing, incoming] = ink.split(',').map(Number);
    closeEnough(outgoing, frame.ink.outgoing);
    closeEnough(incoming, frame.ink.incoming);
    return { stage, time: Number(time), opening, moving: moving === 'true', observed, incoming, outgoing, merge };
  });
  write(name + '.json', JSON.stringify({ trigger, menu, frames }, null, 2) + '\n');
  return { trigger, menu, frames };
}

assert.match(adb('emu', 'avd', 'name').toString(), /^VireMusic_Test\s/m);
assert.match(shell('wm', 'size'), /Override size: 440x800\b/);
assert.match(shell('wm', 'density'), /Override density: 160\b/);
const originalScale = shell('settings', 'get', 'global', 'animator_duration_scale').trim();
write('original-scale.txt', originalScale + '\n');
try {
  shell('settings', 'put', 'global', 'animator_duration_scale', '1');
  const pid = launch();
  const center = middle(boxFor(ui('rest'), 'Track options'));
  const video = spawn('adb', ['shell', 'screenrecord', '--time-limit', '15', videoPath],
    { stdio: 'ignore' });
  const recorded = once(video, 'exit');
  await delay(800);
  tap(...center);
  await delay(750);
  write('open.png', adb('exec-out', 'screencap', '-p'));
  shell('input', 'keyevent', 'KEYCODE_ESCAPE');
  await delay(800);
  tap(...center);
  await delay(750);
  shell('input keyevent KEYCODE_ESCAPE; sleep 0.08; input touchscreen tap ' + center.join(' '));
  await delay(750);
  boxFor(ui('touch-reversed-open'), 'Next track');
  shell('input', 'keyboard', 'keyevent', 'KEYCODE_DPAD_DOWN');
  assert.match(ui('keyboard-focused'), /text="Next track"[^>]+focused="true"/);
  shell('input keyevent KEYCODE_ESCAPE; sleep 0.08; input keyboard keyevent KEYCODE_ENTER');
  await delay(750);
  const keyboardReopened = ui('keyboard-reversed-open');
  assert.match(keyboardReopened, /text="Next track"[^>]+focused="true"/);
  const next = middle(boxFor(keyboardReopened, 'Next track'));
  tap(...next);
  const selected = ui('selected');
  assert.match(selected, /text="Night Bus"/);
  assert.match(selected, /text="Activations: 1"/);
  const [status] = await recorded;
  assert.equal(status, 0, 'Screen recording failed');
  adb('pull', videoPath, out + '/menu-motion.mp4');
  const { trigger, menu, frames } = trace(pid, 'motion');
  const commits = [...readFileSync(out + '/motion.log', 'utf8')
    .matchAll(/firstGlassCommit=([^\s]+) merge=(\w+)/g)];
  assert(commits.length >= 2 && commits.every(([, box, merge]) =>
    box.split(',').map(Number).every((value, i) => value ===
      [trigger.x, trigger.y, trigger.width, trigger.height, trigger.radius][i]) && merge === 'false'),
  'The first submitted glass frame must match the painted trigger exactly');
  assert(frames.some(f => f.observed[2] < trigger.width * 0.7 && f.incoming === 0 && f.merge === 'true'));
  assert(frames.some(f => f.observed[2] > menu.width && f.incoming === 1));
  const handoffs = frames.filter(f => f.stage === 'handoff');
  assert(handoffs.length >= 4 &&
    handoffs.filter(f => f.observed[2] !== trigger.width && f.observed[2] !== menu.width).length >= 2,
    'Touch and keyboard must both reverse a moving close');
  assert(frames.some(f => !f.opening && !f.moving && f.observed[2] === trigger.width));

  shell('settings', 'put', 'global', 'animator_duration_scale', '0');
  const reducedPid = launch();
  tap(...middle(boxFor(ui(), 'Track options')));
  const reducedOpen = ui('reduced-open');
  assert.match(reducedOpen, /text="Next track"/);
  shell('input', 'keyevent', 'KEYCODE_ESCAPE');
  assert.match(ui('reduced-closed'), /text="Track options"[^>]+focused="true"/,
    'Escape after a touch opening must return keyboard focus to the trigger');
  const reduced = trace(reducedPid, 'reduced').frames;
  assert.equal(reduced.filter(f => f.stage === 'frame').length, 0);
  assert.equal(reduced.filter(f => f.stage === 'instant').length, 2);
} finally {
  // Deleting an unset override alone leaves WindowManager at the last applied
  // value (zero on API 36). Let it apply the default before removing the key.
  shell('settings', 'put', 'global', 'animator_duration_scale', originalScale === 'null' ? '1' : originalScale);
  if (originalScale === 'null') {
    await delay(650);
    shell('settings', 'delete', 'global', 'animator_duration_scale');
  }
  assert.equal(shell('settings', 'get', 'global', 'animator_duration_scale').trim(), originalScale);
}
if (originalScale === 'null') {
  const restoredPid = launch();
  tap(...middle(boxFor(ui(), 'Track options')));
  assert.match(ui('restored-open'), /text="Next track"/);
  assert(trace(restoredPid, 'restored').frames.some(frame => frame.stage === 'frame' && frame.moving),
    'Default motion did not resume after removing the temporary scale override');
}
console.log('Track menu: live spring, interrupted reversal, single selection and system reduced motion');
