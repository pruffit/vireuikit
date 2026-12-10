import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';

const app = 'dev.vireuikit.androidlab';
const out = 'build/menu-release-frames';
const adb = (...args) => execFileSync('adb', args, { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
const shell = (...args) => adb('shell', ...args).toString();
const write = (filename, contents) => writeFileSync(out + '/' + filename, contents);
const json = (filename, data) => write(filename, JSON.stringify(data, null, 2) + '\n');
const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const ms = ns => ns / 1e6;
const round = value => Math.round(value * 1000) / 1000;

mkdirSync(out, { recursive: true });
assert.match(adb('emu', 'avd', 'name').toString(), /^VireMusic_Test\s/m);
const packageDump = shell('dumpsys', 'package', app);
assert.match(packageDump, /^\s*flags=\[ *HAS_CODE\b/m, 'Install the locally signed release APK');
assert.doesNotMatch(packageDump, /\bDEBUGGABLE\b/, 'Install the locally signed release APK');
const size = shell('wm', 'size');
const density = shell('wm', 'density');
assert.match(size, /Override size: 440x800\b/);
assert.match(density, /Override density: 160\b/);
rmSync(out + '/summary.json', { force: true });
write('environment.txt', size + density + shell('getprop', 'ro.build.fingerprint') +
  shell('dumpsys', 'SurfaceFlinger') + '\n' + packageDump);

function frameRows(raw) {
  return raw.split('---PROFILEDATA---').flatMap(section => {
    const [header, ...lines] = section.trim().split(/\r?\n/);
    if (!header.startsWith('Flags,FrameTimelineVsyncId,')) return [];
    const fields = header.split(',');
    return lines.filter(Boolean).map(line => Object.fromEntries(
      line.split(',').map((value, i) => [fields[i], Number(value)]),
    ));
  });
}

function matchFrames(raw, ids, times) {
  const rows = frameRows(raw);
  const valid = [];
  const exclusions = { missing: [], invalid: [], duplicates: [], extraInWindow: [] };
  for (const [i, id] of ids.entries()) {
    const matches = rows.filter(row => row.FrameTimelineVsyncId === id);
    if (matches.length === 0) exclusions.missing.push(id);
    else if (matches.length !== 1) exclusions.duplicates.push(id);
    else {
      const { Flags, IntendedVsync, FrameCompleted, FrameDeadline } = matches[0];
      if (Flags !== 0 || !Number.isSafeInteger(FrameCompleted) || !Number.isSafeInteger(FrameDeadline) ||
          FrameCompleted < IntendedVsync || FrameDeadline < IntendedVsync ||
          Math.abs(IntendedVsync - times[i]) >= 2e6) {
        exclusions.invalid.push(id);
      } else {
        valid.push({ id, totalMs: ms(FrameCompleted - IntendedVsync), late: FrameCompleted > FrameDeadline });
      }
    }
  }
  exclusions.extraInWindow = rows.filter(row => row.IntendedVsync >= times[0] &&
    row.IntendedVsync <= times.at(-1) && !ids.includes(row.FrameTimelineVsyncId))
    .map(row => row.FrameTimelineVsyncId);
  return { valid, exclusions, rowCount: rows.length };
}

async function trial(index, glass) {
  const name = String(index) + '-' + (glass ? 'on' : 'off');
  const launch = shell('am', 'start', '-S', '-W', '-n', app + '/.GlassButtonActivity',
    '--ez', 'trackBackdrop', 'true', '--ez', 'trackMenu', 'true',
    '--ez', 'measureMenu', 'true', '--ez', 'glass', String(glass));
  write(name + '-launch.txt', launch);
  assert.match(launch, /^Status: ok\s*$/m);
  const pid = shell('pidof', app).trim();
  await delay(9_000);
  const raw = shell('dumpsys', 'gfxinfo', app, 'framestats');
  const log = adb('logcat', '-d', '--pid', pid, '-s', 'MenuFrameRun', 'TrackMenuGeometry').toString();
  write(name + '-gfxinfo.txt', raw);
  write(name + '-log.txt', log);
  const run = log.match(/glass=(true|false) warmup=(\d+) ids=(\[[^\]]+\]) times=(\[[^\]]+\])/);
  assert(run, 'The track run did not complete: ' + name);
  assert.equal(run[1], String(glass));
  assert.equal(Number(run[2]), 24);
  const ids = JSON.parse(run[3]);
  const times = JSON.parse(run[4]);
  assert.equal(new Set(ids).size, 80);
  assert.equal(times.length, ids.length);
  assert(times.every((time, i) => i === 0 || time > times[i - 1]));
  const geometry = log.match(/viewport=440,800 trigger=([^\s]+) natural=([^\s]+) panel=([^\s]+)/)?.slice(1);
  assert(geometry, 'Missing measured reference geometry');
  const matched = matchFrames(raw, ids, times);
  const lengths = matched.valid.map(sample => sample.totalMs);
  const intervals = times.slice(1).map((time, i) => ms(time - times[i]));
  const result = {
    name, glass, geometry, requested: ids.length, ...matched,
    cadenceMs: { p50: round(percentile(intervals, 0.5)), p95: round(percentile(intervals, 0.95)),
      max: round(Math.max(...intervals)), above75ms: intervals.filter(value => value > 75).length },
    p50: lengths.length ? round(percentile(lengths, 0.5)) : null,
    p95: lengths.length ? round(percentile(lengths, 0.95)) : null,
    late: matched.valid.filter(sample => sample.late).length,
  };
  json(name + '-samples.json', result);
  assert(lengths.length >= 76 && matched.valid[0]?.id === ids[0] && matched.valid.at(-1)?.id === ids.at(-1),
    'Insufficient timed-frame coverage; see raw files for ' + name);
  if (index <= 2) await captureTracks(name);
  console.log(name, lengths.length + '/' + ids.length + ' valid', 'p50', result.p50, 'p95', result.p95);
  return result;
}

async function captureTracks(name) {
  const path = '/data/local/tmp/vireuikit-bench.xml';
  const capture = state => {
    const png = adb('exec-out', 'screencap', '-p');
    const image = PNG.sync.read(png);
    assert.deepEqual([image.width, image.height], [440, 800]);
    write(name + '-' + state + '.png', png);
    assert.match(shell('uiautomator', 'dump', '--compressed', path), /dumped to:/);
    write(name + '-' + state + '.xml', shell('cat', path));
    return image;
  };
  const north = capture('northbound');
  shell('input', 'touchscreen', 'tap', '238', '415');
  await delay(200);
  shell('input', 'touchscreen', 'tap', '220', '400');
  await delay(300);
  const night = capture('night-bus');
  const pixel = image => image.data.subarray(4 * (400 * image.width + 45), 4 * (400 * image.width + 45) + 3);
  assert.deepEqual([...pixel(north)], [35, 132, 129]);
  assert.deepEqual([...pixel(night)], [118, 95, 167]);
}

const trials = [];
for (const glass of [false, true, true, false, false, true, true, false]) {
  const result = await trial(trials.length + 1, glass);
  if (trials.length) assert.deepEqual(result.geometry, trials[0].geometry);
  trials.push(result);
}
const pairs = Array.from({ length: 4 }, (_, i) => {
  const [first, second] = trials.slice(i * 2, i * 2 + 2);
  const [off, on] = first.glass ? [second, first] : [first, second];
  return { order: [first.name, second.name], p50DeltaMs: round(on.p50 - off.p50), p95DeltaMs: round(on.p95 - off.p95),
    lateDeltaPctPoints: round(100 * (on.late / on.valid.length - off.late / off.valid.length)) };
});
json('summary.json', { trials, pairs });
console.log(JSON.stringify(pairs, null, 2));
