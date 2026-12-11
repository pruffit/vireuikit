import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const [repository, nativeDirectory, outputDirectory, tarball, webArchive] = process.argv.slice(2);
assert(tarball, 'Usage: node check-platform-parity.mjs <checkout> <android-receipt-dir> <output-dir> <vireuikit-0.10.0.tgz> [web-archive-dir]');
const root = resolve(repository);
const archive = webArchive && resolve(webArchive);
const output = resolve(outputDirectory);
const nativeRoot = resolve(nativeDirectory);
assert(output !== archive && output !== nativeRoot, 'Use separate input and output directories');
const fromRoot = createRequire(join(root, 'package.json'));
const fromNative = createRequire(join(root, 'src/native/package.json'));
const { build } = fromRoot('esbuild');
const { chromium } = fromRoot('playwright');
const { PNG } = fromNative('pngjs');
const webCommit = 'eeb65e0a9c210f0646d2c55f83c5a0d0683fc4b5';
const webIntegrity = 'sha512-c3ukpS0eRWycMjjjNYEseTIjqaz88F3K8tM7LrQcbjnokhVzZFKP6nyPpaeCQQRoXoVAgYzO2xHyJl86IfzAFg==';
const viewport = { width: 440, height: 800 };
const hash = (file, algorithm = 'sha256', encoding = 'hex') =>
  createHash(algorithm).update(readFileSync(file)).digest(encoding);
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const input = name => join(archive, name);
const result = name => join(output, name);
const nativeInput = name => join(nativeRoot, name);
const nativeReceipt = readJson(nativeInput('android-receipt.json'));
const pair = name => [name + '.png', name + '.xml'];
const nativeInputs = [
  ...pair('android-text'), ...pair('android-text-source'), 'android-text-activated.xml',
  ...pair('android-icon'), ...pair('android-icon-source'), 'android-icon-activated.xml',
  ...pair('android-open'), 'android-menu-closed.xml', 'android-geometry.json',
  ...pair('android-menu-disabled'), 'android-menu-after-disabled-close.xml', 'android-menu-activated.xml',
];
assert.equal(nativeReceipt.schema, 1, 'Expected one capture-android receipt');
assert.match(nativeReceipt.runId, /^[0-9a-f-]{36}$/);
assert.match(nativeReceipt.apkSha256, /^[0-9a-f]{64}$/);
assert.match(nativeReceipt.nativeCommit, /^[0-9a-f]{40}$/);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const applicationInputs = ['src/native/src', 'src/native/build.gradle', 'src/native/settings.gradle',
  'src/native/gradle', 'src/native/package-lock.json', 'src/native/generate-button.mjs',
  'src/native/generate-glass.mjs', 'src/native/button-model.ts', 'src/kit'];
assert.equal(git('rev-parse', nativeReceipt.nativeCommit + ':src/native/src'), nativeReceipt.nativeSourceTree);
assert.equal(git('diff', nativeReceipt.nativeCommit, '--', ...applicationInputs), '',
  'Capture a receipt for the current Android application inputs');
assert.equal(git('ls-files', '--others', '--exclude-standard', '--', ...applicationInputs), '',
  'Capture requires tracked native application inputs');
const { device, inputs, startedAt, finishedAt } = nativeReceipt;
assert.deepEqual([device.width, device.height, device.densityDpi, device.api, device.fontScale, device.locale],
  [440, 800, 160, 36, 1, 'en-rUS'], 'Reference Android settings do not match');
assert(device.serial && device.avd && device.fingerprint, 'Missing emulator identity in the receipt');
assert.deepEqual(Object.keys(inputs).sort(), nativeInputs.sort(), 'Native capture inputs do not match the required receipt');
for (const name of nativeInputs) {
  const { capturedAt, sha256 } = inputs[name];
  assert(Date.parse(startedAt) <= Date.parse(capturedAt) && Date.parse(capturedAt) <= Date.parse(finishedAt),
    'Input timestamp outside the capture run: ' + name);
  assert.equal(hash(nativeInput(name)), sha256, 'Native capture hash mismatch: ' + name);
}
assert.equal('sha512-' + hash(resolve(tarball), 'sha512', 'base64'), webIntegrity);
const peerVersion = readJson(fromRoot.resolve('vireglass/package.json')).version;
assert.equal(peerVersion, '3.0.0', 'Use the VireUIKit root lockfile for the web peer');
mkdirSync(output, { recursive: true });
const staging = result('released-web');
mkdirSync(staging, { recursive: true });
execFileSync('tar', ['-xzf', resolve(tarball), '-C', staging]);

const fixture = readFileSync(new URL('./fixture.html', import.meta.url), 'utf8');
const scene = readFileSync(new URL('./scene.js', import.meta.url), 'utf8');
const packagedWeb = join(staging, 'package/dist/web.js');
const archivedMenu = archive && readJson(input('evidence.json'));
const nativeGeometry = readJson(nativeInput('android-geometry.json'));
assert.deepEqual(nativeGeometry.viewport, viewport, 'Native menu layout reports a different viewport');
if (archivedMenu) {
  assert.equal(archivedMenu.webBase, webCommit);
  assert.equal(archivedMenu.webVireGlass, peerVersion);
  assert.equal(hash(input('web-open.png')), archivedMenu.sha256['web-open.png'], 'Archived web menu changed');
}

function xmlNodes(name) {
  const contents = readFileSync(nativeInput(name), 'utf8');
  return Array.from(contents.matchAll(/<node\s+([^>]+)>/g), match =>
    Object.fromEntries(Array.from(match[1].matchAll(/([\w-]+)="([^"]*)"/g),
      attribute => [attribute[1], attribute[2]]))).filter(node => node.package === 'dev.vireuikit.androidlab');
}

function xmlBox(node) {
  const [x, y, right, bottom] = node.bounds.match(/-?\d+/g).map(Number);
  return { x, y, width: right - x, height: bottom - y };
}

function requireNode(nodes, name, role = 'android.widget.Button') {
  const matches = nodes.filter(node => node.class === role && (node.text || node['content-desc']) === name);
  assert.equal(matches.length, 1, 'Expected one ' + role + ' named ' + name);
  return matches[0];
}

function readPng(path) {
  const png = PNG.sync.read(readFileSync(path));
  assert.deepEqual([png.width, png.height], [viewport.width, viewport.height]);
  return png;
}

function pixel(png, x, y) {
  const offset = (y * png.width + x) * 4;
  return Array.from(png.data.subarray(offset, offset + 3));
}

function patchMedian(png, [left, top, right, bottom]) {
  const channels = [[], [], []];
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      pixel(png, x, y).forEach((value, i) => channels[i].push(value));
    }
  }
  return channels.map(values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]);
}

function changedPixels(first, second, box) {
  let count = 0;
  for (let y = Math.ceil(box.y); y < Math.floor(box.y + box.height); y++) {
    for (let x = Math.ceil(box.x); x < Math.floor(box.x + box.width); x++) {
      const firstPixel = pixel(first, x, y);
      if (pixel(second, x, y).some((value, i) => value !== firstPixel[i])) count++;
    }
  }
  return count;
}

const cases = {
  text: { title: 'Text button · Play', label: 'Play', crop: [100, 343, 340, 456], colorPatch: [192, 384, 200, 389] },
  icon: { title: 'Icon button · Next track', label: 'Next track', crop: [16, 348, 424, 452], colorPatch: [227, 385, 233, 389] },
  menu: { title: 'Open menu · Track options', label: 'Track options', crop: [16, 347, 424, 521], colorPatch: [270, 391, 291, 398] },
};
const evidence = {
  web: { package: 'vireuikit@0.10.0', commit: webCommit, integrity: webIntegrity, vireglass: peerVersion },
  nativeReceipt,
  scenarios: {},
  checks: [],
  notChecked: ['B1–B4 / I1–I4 / N8–N9 / N11 motion and held optics', 'B26–B27 / N15 calibrated body and rim',
    'AD1/AD2/AD3/AD6/AD23 adaptive thresholds, hybrid input, hover and posture',
    'B16–B19 / N18–N19 accessibility preferences', 'Rendered Android button contour and glyph bounds',
    'Android keyboard behavior', 'TalkBack / screen reader speech', 'Owner visual acceptance'],
};

function check(criterion, description, passed, scope) {
  evidence.checks.push({ criterion, description, status: passed ? 'PASS' : 'FAIL', scope });
}

function trackSource(nodes) {
  return ['Northbound', 'Field Notes · Quiet mix', '3:28']
    .map(label => ({ label, bounds: xmlBox(requireNode(nodes, label, 'android.widget.TextView')) }));
}

function center({ x, y, width, height }) {
  return [x + width / 2, y + height / 2];
}

function sameBox(a, b) {
  return ['x', 'y', 'width', 'height'].every(key => Number.isFinite(a?.[key]) && a[key] === b?.[key]);
}

function menuRows(nodes) {
  return nodes.filter(node => node.class === 'android.widget.Button').map(node => ({
    label: node.text, disabled: node.enabled !== 'true', box: xmlBox(node),
  }));
}

function rowSemantics(rows) {
  return rows.map(({ label, disabled }) => [label, disabled]);
}

function inside(inner, outer) {
  return inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.width <= outer.x + outer.width
    && inner.y + inner.height <= outer.y + outer.height;
}

const expectedRows = [['Next track', false], ['Add to queue', true]];
const isMenuClosed = nodes => {
  const rows = menuRows(nodes);
  return rows.length === 1 && rows[0].label === 'Track options' && !rows[0].disabled;
};
const textState = (nodes, text) => nodes.filter(node => node.class === 'android.widget.TextView'
  && node.text === text).length === 1;

const browser = await chromium.launch();
try {
  evidence.web.browser = browser.version();
  for (const [id, scenario] of Object.entries(cases)) {
    const nativeName = id === 'menu' ? 'android-open' : 'android-' + id;
    const nativePng = readPng(nativeInput(nativeName + '.png'));
    const nativeNodes = xmlNodes(nativeName + '.xml');
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    const bundle = await build({
      absWorkingDir: root,
      stdin: {
        contents: 'import { defineVireElements } from ' + JSON.stringify(packagedWeb.replaceAll('\\', '/'))
          + ';\n' + scene,
        resolveDir: root,
        sourcefile: 'platform-parity-scene.js',
      },
      define: { SCENARIO: JSON.stringify(id) },
      plugins: [{
        name: 'root-web-peer',
        setup(resolver) {
          resolver.onResolve({ filter: /^vireglass(\/|$)/ }, args => {
            if (args.pluginData?.rootPeer) return;
            return resolver.resolve(args.path, {
              kind: args.kind, resolveDir: root, pluginData: { rootPeer: true },
            });
          });
        },
      }],
      bundle: true,
      format: 'iife',
      metafile: true,
      write: false,
    });
    const glassFiles = Object.keys(bundle.metafile.inputs).filter(name => name.includes('/vireglass/'));
    assert(glassFiles.length && glassFiles.every(name => name.startsWith('node_modules/vireglass/')),
      'The web renderer must resolve VireGlass from the root lockfile');
    evidence.web.glassFiles = glassFiles;
    await page.route('http://vire-parity.local/**', route =>
      route.request().url().endsWith('/fixture.js')
        ? route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
        : route.fulfill({ contentType: 'text/html', body: fixture }));
    await page.goto('http://vire-parity.local/');
    const action = page.getByRole('button', { name: scenario.label, exact: true });
    assert.equal(await action.count(), 1);
    const trigger = await action.boundingBox();
    let web;
    let native;
    let source;
    const webName = 'web-' + id + '.png';
    if (id === 'menu') {
      await action.tap();
      await page.waitForFunction(() => document.querySelector('#track-menu')?.dataset.phase === 'open');
      const menu = page.getByRole('menu', { name: scenario.label });
      assert.equal(await menu.count(), 1);
      await page.waitForFunction(() => getComputedStyle(document.querySelector('[popover]')).backdropFilter !== 'none');
      const rows = menu.getByRole('menuitem');
      assert.equal(await rows.count(), 2);
      web = await page.evaluate(() => {
        const panel = document.querySelector('[popover]');
        const style = getComputedStyle(panel);
        return {
          body: panel.getBoundingClientRect().toJSON(),
          radius: parseFloat(style.borderRadius),
          filter: style.backdropFilter,
          rows: [...panel.children].map(element => ({
            label: element.textContent, disabled: element.disabled,
            box: element.getBoundingClientRect().toJSON(),
          })),
        };
      });
      web.trigger = trigger;
      web.backdrop = await page.locator('#row').boundingBox();
      web.capture = archivedMenu ? {
        kind: 'archived', browser: archivedMenu.browser, webBase: archivedMenu.webBase,
        vireglass: archivedMenu.webVireGlass, originalEvidenceSha256: hash(input('evidence.json')),
      } : { kind: 'current', browser: browser.version() };
      if (archivedMenu) {
        assert(sameBox(archivedMenu.diagnostics.panel, web.body), 'Archived menu geometry differs from current released render');
        assert(archivedMenu.diagnostics.rows.length === web.rows.length && archivedMenu.diagnostics.rows.every((row, i) =>
          row.label === web.rows[i].label && row.disabled === web.rows[i].disabled && sameBox(row.box, web.rows[i].box)),
        'Archived menu rows differ from current released render');
        copyFileSync(input('web-open.png'), result(webName));
      } else {
        await page.screenshot({ path: result(webName), scale: 'css' });
      }
      native = {
        body: nativeGeometry.panel,
        trigger: nativeGeometry.trigger,
        radiusDesignSize: 35,
        rows: menuRows(nativeNodes),
      };
      const nativePanel = nativeNodes.find(node => node.class === 'android.widget.LinearLayout');
      assert(sameBox(native.body, xmlBox(nativePanel)), 'Native geometry differs from the native AX tree');
      check('N2/N5', 'Two named rows in order; Next track enabled, Add to queue disabled',
        [web, native].every(({ rows }) => JSON.stringify(rowSemantics(rows)) === JSON.stringify(expectedRows)
          && rows[0].box.y + rows[0].box.height <= rows[1].box.y), id);
      // The released component lays out the panel and trigger in separate DOM contexts.
      // Test equality at captured pixel resolution, before any crop or image scaling.
      check('N10', 'Settled panel stays inside the viewport and meets the trigger’s leading top corner',
        [web, native].every(({ body, trigger }) =>
          inside(body, { x: 0, y: 0, ...viewport })
            && Math.round(body.x) === Math.round(trigger.x) && Math.round(body.y) === Math.round(trigger.y)), id);
      web.activeFilters = await page.locator('[data-vireglass]').evaluateAll(elements => elements
        .filter(element => getComputedStyle(element).backdropFilter !== 'none').map(element => element.id));
      check('N12/N13', 'One web lens is attached in the open state',
        web.activeFilters.length === 1 && web.activeFilters[0] === 'track-menu-list', 'menu/web only; native count not measured');
      check('B21/AD2', 'Touch rows meet the published 44 CSS px web and 48 dp Android targets',
        web.rows.every(row => row.box.height === 44) && native.rows.every(row => row.box.height === 48), id);
      const [disabledX, disabledY] = center(web.rows[1].box);
      await page.touchscreen.tap(disabledX, disabledY);
      check('N5', 'Tap disabled web row retains the open menu, original track and zero activations',
        await menu.isVisible() && await page.locator('#state').textContent() === 'Activations: 0'
          && await page.locator('#title').textContent() === 'Northbound', 'menu/web');
      await rows.first().tap();
      await menu.waitFor({ state: 'hidden', timeout: 5000 });
      check('N5', 'Tap enabled web row closes and advances exactly once',
        await page.locator('#state').textContent() === 'Activations: 1'
          && await page.locator('#title').textContent() === 'Night Bus'
          && await action.isVisible() && await action.getAttribute('aria-expanded') === 'false', 'menu/web');
    } else {
      await page.waitForFunction(() => {
        const host = document.querySelector('#menu-anchor > *');
        return host?.dataset.surface === 'glass' && !!host.querySelector('[data-vireglass]');
      });
      web = await page.evaluate(() => {
        const host = document.querySelector('#menu-anchor > *');
        const button = host.querySelector('button');
        const box = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        const slopX = +host.style.getPropertyValue('--vk-slop-x');
        const slopY = +host.style.getPropertyValue('--vk-slop-y');
        return {
          body: box.toJSON(), radius: parseFloat(style.borderRadius),
          target: { x: box.x - slopX, y: box.y - slopY, width: box.width + 2 * slopX, height: box.height + 2 * slopY },
          glyph: button.querySelector('svg')?.getBoundingClientRect().toJSON() ?? null,
          tint: style.backgroundColor,
        };
      });
      const node = requireNode(nativeNodes, scenario.label);
      const target = xmlBox(node);
      const [cx, cy] = center(target);
      // VireButton.copyRestingBodyBounds, with integer pixels at the reference density.
      const halfWidth = id === 'icon' ? 22 : (target.width / 2 - 4) / 1.06;
      // Android rounds view-local coordinates before adding the integer layout origin.
      const left = Math.round(cx - halfWidth);
      const right = Math.round(cx + halfWidth);
      native = {
        body: { x: left, y: Math.round(cy - 22), width: right - left, height: 44 },
        radius: 22,
        target,
        glyphDesignSize: id === 'icon' ? 22 : null,
        semantics: { role: node.class, name: node.text || node['content-desc'], enabled: node.enabled === 'true',
          clickable: node.clickable === 'true', focusable: node.focusable === 'true' },
      };
      source = readPng(nativeInput('android-' + id + '-source.png'));
      assert.equal(requireNode(nativeNodes, 'Glass', 'android.widget.CheckBox').checked, 'true');
      requireNode(nativeNodes, 'Activations: 0', 'android.widget.TextView');
      await page.screenshot({ path: result(webName), scale: 'css' });
      const filterOverride = await page.addStyleTag({
        content: '[data-vireglass] { backdrop-filter:none!important; -webkit-backdrop-filter:none!important }',
      });
      const diagnostic = readPng(result(webName));
      const bypassed = PNG.sync.read(await page.screenshot({ scale: 'css' }));
      await filterOverride.evaluate(style => style.remove());
      web.filterContributionPixels = changedPixels(diagnostic, bypassed, web.body);
      check('Glass renderer', 'Released web filter contributes pixels in the control body', web.filterContributionPixels > 0, id + '/web');
      check('B13/I8', 'One enabled and named native button with a reachable focus target',
        await action.isEnabled() && native.semantics.enabled && native.semantics.clickable && native.semantics.focusable, id);
      check('B21/AD2', 'Control meets the 44 CSS px web and 48 dp Android touch floors',
        Math.min(web.target.width, web.target.height) >= 44 && Math.min(target.width, target.height) >= 48, id);
      check(id === 'icon' ? 'I5' : 'Touch tier geometry', 'Web body has 44-unit height and a 22-unit radius',
        web.body.height === 44 && web.radius === 22, id + '/web');
      if (id === 'icon') {
        check('I5', 'Web icon button is circular with a half-height glyph box',
          web.body.width === 44 && web.glyph?.width === 22 && web.glyph?.height === 22, id + '/web');
      }
      await action.tap();
      check('B21/I8', 'One tap fires one web activation', await page.locator('#state').textContent() === 'Activations: 1', id + '/web');
      await page.locator('#menu-anchor > *').evaluate(host => host.removeAttribute('glass'));
      await page.waitForFunction(() => document.querySelector('#menu-anchor > *')?.dataset.surface === 'plain');
      await action.tap();
      check('B12/I8', 'Web keeps the named button clickable after glass is removed',
        await action.isVisible() && await page.locator('#state').textContent() === 'Activations: 2'
          && await page.locator('[data-vireglass]').count() === 0, id + '/web');
    }

    assert.deepEqual(pageErrors, []);
    const browserEnvironment = await page.evaluate(() => ({
      width: innerWidth, height: innerHeight, scale: devicePixelRatio,
      coarsePrimary: matchMedia('(pointer:coarse)').matches,
      coarseAvailable: matchMedia('(any-pointer:coarse)').matches,
    }));
    check('AD2', 'Web captured at 440 × 800 DPR 1 with touch primary and available',
      browserEnvironment.width === 440 && browserEnvironment.height === 800 && browserEnvironment.scale === 1
        && browserEnvironment.coarsePrimary && browserEnvironment.coarseAvailable, id + '/web');
    const exteriorPoints = id === 'text' ? [[153, 380], [154, 380], [155, 380], [156, 380], [163, 380], [164, 380],
      [275, 420], [276, 420], [283, 420], [284, 420]]
      : [[16, 350], [26, 390], [45, 395], [45, 413], [125, 430], [410, 410], [400, 450]];
    const webPng = readPng(result(webName));
    const exterior = exteriorPoints.map(([x, y]) => ({ x, y, web: pixel(webPng, x, y), android: pixel(nativePng, x, y) }));
    check('Fixture', 'Matched solid background samples at registered coordinates',
      exterior.every(({ web, android }) => web.every((value, i) => value === android[i])), id);
    if (id !== 'menu') {
      // Android integer-centers the native view and may land one half pixel off.
      const registration = center(web.body).map((value, i) => value - center(native.body)[i]);
      check('Fixture', 'Action centered at the same position, including Android pixel rounding',
        registration.every(value => Math.abs(value) <= 0.5), id);
      web.centerDelta = registration;
    }
    const selectedNativeInputs = [nativeName + '.png', nativeName + '.xml'];
    if (source) selectedNativeInputs.push('android-' + id + '-source.png', 'android-' + id + '-source.xml');
    if (id === 'menu') {
      const disabledName = 'android-menu-disabled.xml';
      const disabledTap = xmlNodes(disabledName);
      const closed = xmlNodes('android-menu-closed.xml');
      const afterDisabled = xmlNodes('android-menu-after-disabled-close.xml');
      check('N5', 'Tap disabled Android row retains the open menu, original track and zero activations after dismissal',
        JSON.stringify(menuRows(disabledTap)) === JSON.stringify(native.rows)
          && [closed, afterDisabled].every(nodes => isMenuClosed(nodes)
            && textState(nodes, 'Activations: 0') && textState(nodes, 'Northbound')), 'menu/android');
      selectedNativeInputs.push(disabledName, 'android-menu-disabled.png', 'android-menu-closed.xml',
        'android-menu-after-disabled-close.xml', 'android-geometry.json');
    }
    const activationName = 'android-' + id + '-activated.xml';
    const activation = xmlNodes(activationName);
    selectedNativeInputs.push(activationName);
    const nativeAdvanced = textState(activation, 'Night Bus');
    const activatedOnce = textState(activation, 'Activations: 1');
    check(id === 'menu' ? 'N5' : 'B21/I8', 'Recorded native activation count is one' + (id === 'text' ? '' : ' and track advances'),
      activatedOnce && (id === 'text' || nativeAdvanced) && (id !== 'menu' || isMenuClosed(activation)), id + '/android');
    evidence.scenarios[id] = {
      web, android: native, browserEnvironment, exterior,
      ...(id === 'icon' && { nativeTrack: trackSource(xmlNodes('android-icon-source.xml')) }),
      patch: { coordinates: scenario.colorPatch, web: patchMedian(webPng, scenario.colorPatch),
        android: patchMedian(nativePng, scenario.colorPatch),
        ...(source && { androidSource: patchMedian(source, scenario.colorPatch) }) },
      sha256: Object.fromEntries([...selectedNativeInputs.map(name => [name, hash(nativeInput(name))]),
        [webName, hash(result(webName))]]),
    };
    for (const name of selectedNativeInputs) copyFileSync(nativeInput(name), result(name));
    await page.close();
  }
  await makeSheet(browser);
} finally {
  await browser.close();
}
writeFileSync(result('parity-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
for (const check of evidence.checks) console.log(check.status, check.scope, check.criterion, check.description);
for (const item of evidence.notChecked) console.log('NOT CHECKED', item);
process.exitCode = evidence.checks.some(check => check.status === 'FAIL') ? 1 : 0;

async function makeSheet(browser) {
  const asset = file => 'data:image/png;base64,' + readFileSync(result(file)).toString('base64');
  const box = ({ width, height }) => width.toFixed(width % 1 ? 2 : 0) + ' × ' + height.toFixed(height % 1 ? 2 : 0);
  const html = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Web and Android · #24</title>'
    + '<style>body{margin:0;background:#f8f8fa;color:#252830;font:15px Arial,sans-serif}'
    + 'main{width:912px;margin:auto;padding:27px 0 29px}h1{font-size:27px;margin:0 0 8px}p{margin:0 0 18px;line-height:1.55}'
    + 'h2{font-size:18px;margin:19px 0 8px}.pair{display:flex;gap:12px}.pair figure{margin:0;width:450px;background:#fff}'
    + 'figcaption{padding:9px 10px 0}figcaption b{display:inline-block;margin-bottom:4px}small{color:#5a6070}'
    + '.crop{box-sizing:border-box;position:relative;overflow:hidden;margin:5px auto 10px;background:#eff2f5;border:1px solid #dfe1e8}'
    + 'img{position:absolute;width:440px;height:800px}footer{margin-top:16px;color:#5a6070;line-height:1.55}</style>'
    + '<main><h1>VireUIKit · Web and Android</h1>'
    + '<p>Web 0.10.0 · Android API ' + device.api + ' · ' + device.width + ' × ' + device.height
    + ' · DPR 1 / ' + device.densityDpi + ' dpi<br>Settled glass states. Shared crops shown at 1:1.</p>'
    + Object.entries(cases).map(([id, scenario]) => {
      const [x, y, right, bottom] = scenario.crop;
      const pair = evidence.scenarios[id];
      const nativeName = id === 'menu' ? 'android-open' : 'android-' + id;
      const figure = (label, file, dimensions) => '<figure><figcaption><b>' + label + '</b><br><small>'
        + dimensions + '</small></figcaption><div class="crop" style="width:' + (right - x + 2)
        + 'px;height:' + (bottom - y + 2) + 'px"><img alt="' + scenario.title + '" src="' + asset(file)
        + '" style="left:-' + x + 'px;top:-' + y + 'px"></div></figure>';
      const dimensions = (data, unit) => id === 'menu'
        ? 'Panel ' + box(data.body) + ' · first row ' + (data.rows[0]?.box.height ?? 'missing') + ' ' + unit
        : 'Body ' + box(data.body) + ' · hit area ' + box(data.target) + ' ' + unit;
      return '<section><h2>' + scenario.title + '</h2><div class="pair">'
        + figure(pair.web.capture?.kind === 'archived' ? 'Web · archived frame' : 'Web',
          'web-' + id + '.png', dimensions(pair.web, 'CSS px'))
        + figure('Android', nativeName + '.png', dimensions(pair.android, 'dp'))
        + '</div></section>';
    }).join('')
    + '<footer>Android button bodies are derived from measured hit areas and touch-tier dimensions.<br>'
    + 'Motion, calibrated optics and visual acceptance remain open.</footer></main>';
  writeFileSync(result('parity-sheet.html'), html);
  const page = await browser.newPage({ viewport: { width: 960, height: 920 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  await page.screenshot({ path: result('parity-sheet.png'), fullPage: true, scale: 'css' });
  await page.close();
}
