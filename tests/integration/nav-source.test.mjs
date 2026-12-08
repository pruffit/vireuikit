// With Node 22.22.2 or newer in the 22.x series (or Node 24.15.0 or newer in 24.x),
// run npm ci in UIKit and in a clone of https://github.com/pruffit/vireglass.git
// checked out at the revision pinned below. Keep both checkouts on the same volume.
// Set NAV_GLASS_CHECKOUT to that Glass clone and run
// node --test tests/integration/nav-source.test.mjs from UIKit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { decodePng } from '../lab/scenarios/png.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
assert.ok(process.env.NAV_GLASS_CHECKOUT, 'Set NAV_GLASS_CHECKOUT to the pinned Glass checkout');
const glass = resolve(process.env.NAV_GLASS_CHECKOUT);
assert.ok(!isAbsolute(relative(root, glass)), 'UIKit and Glass must share a volume for checkout-relative imports');
const adapter = join(glass, 'src/dom/foreground.ts');
assert.equal(execFileSync('git', ['-C', glass, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  '3898b56fa1754c61f7964dc4ea1e7fc16888c3cd');
assert.equal(createHash('sha256').update(readFileSync(adapter)).digest('hex'),
  'ceed407bf7d60596e4189f3fa4eb13632343dd676af5b0ea8cb34f2d6017050a');
const requireGlass = createRequire(join(glass, 'package.json'));
const { JSDOM } = requireGlass('jsdom');

const temporary = mkdtempSync(join(root, 'node_modules/.nav-source-'));
const local = (file) => './' + relative(temporary, file).replaceAll('\\', '/');
const entry = join(temporary, 'entry.ts');
let bundle;
try {
  writeFileSync(entry, `
    import { attachForegroundControl } from ${JSON.stringify(local(adapter))};
    import { createFieldProvider, registerWithField } from ${JSON.stringify(local(join(root, 'tests/integration/nav-source-entry.ts')))};
    export * from ${JSON.stringify(local(join(root, 'tests/integration/nav-source-entry.ts')))};
    export const registerPinned = (field: Parameters<typeof registerWithField>[1]) => registerWithField(attachForegroundControl, field);
    export const registerPinnedField = (mode: () => 'map' | 'null') => registerPinned(createFieldProvider(mode));
  `);
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict',
    '--skipLibCheck', '--allowImportingTsExtensions', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler', entry], { stdio: 'inherit' });
  bundle = await build({ entryPoints: [entry], absWorkingDir: root, bundle: true, write: false,
    format: 'cjs', platform: 'browser', metafile: true });
  const inputs = Object.keys(bundle.metafile.inputs);
  for (const [pattern, expected] of [[/\/src\/web\/nav\.ts$|^src\/web\/nav\.ts$/, join(root, 'src/web/nav.ts')],
    [/\/src\/dom\/foreground\.ts$/, adapter]]) {
    assert.deepEqual(inputs.filter((input) => pattern.test(input)).map((input) => resolve(root, input)), [expected]);
  }
  assert.ok(inputs.some((input) => input.startsWith('node_modules/vireglass/') && input.endsWith('/dom.js')));
} finally {
  // Only the generated entry occupies the temporary directory.
  rmSync(entry, { force: true });
  rmdirSync(temporary);
}

const lens = (host) => host.querySelector('[data-vk-lens] > div');
const filterGraphs = (doc) => [...doc.querySelectorAll('filter[id^="vireglass-foreground-control-"]')];
const turn = () => new Promise((resolve) => setImmediate(resolve));
const force = 'data-vire-force-state';
const map = (change = {}) => ({ href: 'data:image/png;base64,YQ==', x: 0, y: 0, width: 430, height: 720, scale: 128, ...change });
const clone = (host) => lens(host).textContent.trim();

function documentFixture(t) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://nav.example.test/', runScripts: 'outside-only',
  });
  const { window: win } = dom;
  const { document: doc } = win;
  const frames = new Map();
  let frameId = 0, time = 0, width = 430;
  Object.defineProperties(doc.documentElement, {
    clientWidth: { get: () => width }, clientHeight: { get: () => 720 },
  });
  Object.defineProperty(win.performance, 'now', { value: () => time });
  doc.elementsFromPoint = () => [];
  win.HTMLCanvasElement.prototype.getContext = () => ({
    createImageData: (w, h) => ({ data: new win.Uint8ClampedArray(w * h * 4) }),
    putImageData() {},
  });
  win.HTMLCanvasElement.prototype.toDataURL = () => map().href;
  win.requestAnimationFrame = (callback) => (frames.set(++frameId, callback), frameId);
  win.cancelAnimationFrame = (id) => frames.delete(id);
  win.addEventListener('error', (event) => assert.fail(event.error));
  const rect = (x, y, w, h) => new win.DOMRect(x, y, w, h);
  const number = (el, property) => parseFloat(el.style.getPropertyValue(property));
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this === doc.documentElement || this.localName === 'vire-nav') return rect(0, 0, width, 720);
    if (this.localName === 'a') return rect(
      number(this, '--vk-lx'), number(this, '--vk-ly'), number(this, '--vk-lw'), number(this, '--vk-lh'));
    if (this.hasAttribute('data-vk-lens')) return rect(
      number(this, '--vk-x'), number(this, '--vk-y'), number(this, '--vk-w'), number(this, '--vk-h'));
    return rect(0, 0, 0, 0);
  };
  Object.defineProperties(win.HTMLAnchorElement.prototype, {
    offsetWidth: { get() { return Math.round(number(this, '--vk-lw')); } },
    offsetHeight: { get() { return Math.round(number(this, '--vk-lh')); } },
  });
  const css = win.getComputedStyle.bind(win);
  const defaults = {
    backdropFilter: 'none', backgroundImage: 'none', boxShadow: 'none', clipPath: 'none',
    maskImage: 'none', transform: 'none', filter: 'none', content: 'normal', backgroundColor: 'rgba(0, 0, 0, 0)',
  };
  // JSDOM has no layout or pseudo-element engine. Supply controlled computed paint inputs.
  win.getComputedStyle = (el, pseudo) => {
    const style = pseudo ? {} : css(el);
    return new Proxy(style, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (typeof value === 'function') return value.bind(target);
        if (!pseudo && key === 'borderTopLeftRadius' && el.hasAttribute('data-vk-lens')) {
          return el.style.getPropertyValue('--vk-r');
        }
        return value || defaults[key] || '';
      },
    });
  };
  const api = win.eval(`(function () { const module = { exports: {} }; ${bundle.outputFiles[0].text}; return module.exports; })()`);
  t.after(() => dom.window.close());
  const advance = (count = 1) => {
    for (let i = 0; i < count; i++) {
      time += 16.67;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(time);
    }
  };
  const pointer = (target, type, x, id = 1) => {
    const event = new win.MouseEvent(type, { bubbles: true, button: 0, clientX: x });
    Object.defineProperties(event, { pointerId: { value: id }, isPrimary: { value: true } });
    target.dispatchEvent(event);
  };
  const addHost = (name = 'a') => {
    const host = doc.createElement('vire-nav');
    host.setAttribute('form', 'bar');
    host.setAttribute('glass', '');
    host.innerHTML = '<nav><ul>' + ['One', 'Two', 'Three', 'Four'].map((label, i) =>
      `<li><a id="${name}-${i}" href="#${i}" ${i === 0 ? 'aria-current="page"' : ''}><span id="${name}-label-${i}">${label}</span></a></li>`).join('') + '</ul></nav>';
    doc.body.append(host);
    assert.equal(host.getAttribute('data-glass'), 'on');
    return host;
  };
  const drag = (host, id = 1) => {
    const anchor = host.querySelector('a');
    assert.equal(host.getAttribute('data-glass'), 'on', 'controlled DOM must retain the native glass presentation');
    const box = anchor.getBoundingClientRect();
    const x = box.x + box.width / 2;
    pointer(anchor, 'pointerdown', x, id);
    pointer(win, 'pointermove', x + 85, id);
    advance(3);
    assert.ok(host.hasAttribute('data-lens'));
  };
  const resize = (next) => {
    width = next;
    win.dispatchEvent(new win.Event('resize'));
  };
  return { win, doc, api, addHost, advance, drag, pointer, resize };
}

function record(api, config = {}) {
  const events = [], waiting = [];
  api.registerOriginalNav((host, onFault) => {
    events.push(['factory', host]);
    if (config.factoryThrows) throw new Error('factory rejected');
    return api.createNavForegroundRoute({
      onFault,
      eligible: (root, rect) => config.eligible?.(root, rect) ?? true,
      field: config.field ?? ((frame) => ({ common: map(), enabled: frame.rects.map(() => true) })),
      attach(root) {
        events.push(['attach', root.id]);
        if (config.unsupported === root.id) return { status: 'unsupported', reason: 'control refused' };
        return {
          status: 'attached',
          setMap(value) {
            assert.equal(value, null);
            events.push(['null', root.id]);
            if (config.nullThrows === root.id) throw new Error('null failed');
          },
          destroy() {
            events.push(['destroy', root.id]);
            if (config.destroyThrows === root.id) throw new Error('destroy failed');
          },
          setMapPrepared(value) {
            events.push(['request', root.id, value]);
            if (config.prepareThrows === root.id) throw new Error('prepare failed');
            return new Promise((resolve, reject) => waiting.push({ root, resolve, reject }));
          },
        };
      },
    });
  });
  return { events, waiting };
}

function placement(host, events) {
  for (const anchor of host.querySelectorAll('a')) {
    const s = anchor.style;
    const set = s.setProperty.bind(s), remove = s.removeProperty.bind(s);
    s.setProperty = (name, ...values) => {
      if (name === '--vk-lx') events.push(['place', anchor.id]);
      return set(name, ...values);
    };
    s.removeProperty = (name) => {
      if (name === '--vk-lx') events.push(['strip', anchor.id]);
      return remove(name);
    };
  }
}

function precede(events, ids, write) {
  const first = events.findIndex(write);
  assert.ok(first > 0, JSON.stringify(events));
  for (const id of ids) assert.ok(events.slice(0, first).some(([kind, root]) => kind === 'null' && root === id), id);
}

test('ordinary registration runs native drag and the selected morph clone', async (t) => {
  const f = documentFixture(t);
  f.api.defineVireElements();
  assert.throws(() => f.api.registerOriginalNav(() => assert.fail()), /already registered/);
  const host = f.addHost();
  await turn();
  f.drag(host);
  assert.ok(host.querySelector('a[data-lens-under]'));
  assert.ok(clone(host));
  host.setAttribute('form', 'rail');
  f.advance(8);
  assert.equal(clone(host), 'One');
  assert.equal(lens(host).querySelector('[id]'), null);
});

test('real NAV keeps equivalent plans and cancels before anchor resize writes, root strip and morph clone', async (t) => {
  const f = documentFixture(t);
  const { events, waiting } = record(f.api);
  const host = f.addHost();
  await turn();
  placement(host, events);
  f.drag(host);
  const roots = [...host.querySelectorAll('a')];
  assert.deepEqual(waiting.map(({ root }) => root), roots);
  assert.equal(clone(host), '');
  assert.equal(host.querySelector('a[data-lens-under]'), null);
  const start = events.length;
  roots[0].querySelector('span').append('');
  await turn();
  assert.ok(events.slice(start).some(([kind]) => kind === 'place'));
  assert.equal(events.slice(start).some(([kind]) => kind === 'null'), false);
  assert.equal(waiting.length, 4);

  const reorder = events.length;
  const list = roots[0].closest('ul');
  list.prepend(roots[3].parentElement);
  await turn();
  precede(events.slice(reorder), roots.map(({ id }) => id), ([kind]) => kind === 'place');

  const changed = events.length;
  f.resize(300);
  precede(events.slice(changed), roots.map(({ id }) => id), ([kind]) => kind === 'place');
  const removed = roots[3], removal = events.length;
  removed.parentElement.remove();
  await turn();
  precede(events.slice(removal), roots.map(({ id }) => id), ([kind, root]) => kind === 'strip' && root === removed.id);
  assert.ok(events.slice(removal).some(([kind, id]) => kind === 'destroy' && id === removed.id));

  const handoff = events.length;
  const inner = lens(host);
  const replace = inner.replaceChildren.bind(inner);
  inner.replaceChildren = (...nodes) => {
    events.push(['clone', nodes.map((node) => node.textContent).join('')]);
    return replace(...nodes);
  };
  host.setAttribute('form', 'rail');
  f.advance(8);
  precede(events.slice(handoff), roots.slice(0, 3).map(({ id }) => id), ([kind, value]) => kind === 'clone' && value === 'One');
  for (const job of waiting) job.resolve('applied');
  await turn();
  assert.equal(clone(host), 'One');
  assert.equal(events.filter(([kind]) => kind === 'factory').length, 1);
});

test('direct forced callback cancels both semantic changes and equivalent forced resets', async (t) => {
  const source = readFileSync(join(root, 'src/web/nav.ts'), 'utf8');
  const callback = source.slice(source.indexOf('    attributeChangedCallback('), source.indexOf('    // The parser connects'));
  assert.match(callback, /if \(!sameForced\(this\.#forcedState, next\)\) this\.#exitForeground\(\);\s*this\.#forcedState = next;/);
  for (const [i, state] of ['drag:.5', 'invalid-equivalent-null'].entries()) {
    const f = documentFixture(t);
    const { events, waiting } = record(f.api);
    const host = f.addHost('forced-' + i);
    await turn();
    placement(host, events);
    f.drag(host);
    const start = events.length;
    if (i === 0) host.setAttribute(force, state);
    else {
      const get = host.getAttribute.bind(host);
      host.getAttribute = (name) => name === force ? state : get(name);
      host.attributeChangedCallback(force);
    }
    precede(events.slice(start), waiting.slice(0, 4).map(({ root }) => root.id), ([kind]) => kind === 'place');
    assert.equal(host.hasAttribute('data-lens'), i === 0);
  }
});

test('independent hosts, latched partial fault, and reconnect', async (t) => {
  const f = documentFixture(t);
  const { events, waiting } = record(f.api, { unsupported: 'bad-1' });
  const bad = f.addHost('bad');
  const good = f.addHost('good');
  await turn();
  f.drag(bad, 1);
  assert.deepEqual(events.filter(([kind]) => ['attach', 'null', 'destroy'].includes(kind)),
    [['attach', 'bad-0'], ['attach', 'bad-1'], ['null', 'bad-0'], ['destroy', 'bad-0']]);
  bad.setAttribute('form', 'rail');
  f.advance(8);
  assert.equal(clone(bad), '');
  f.drag(good, 2);
  assert.equal(waiting.length, 4);
  const start = events.length;
  bad.remove();
  assert.equal(events.length, start);
  good.remove();
  assert.deepEqual(events.slice(start).filter(([kind]) => kind === 'destroy').map(([, id]) => id), ['good-0', 'good-1', 'good-2', 'good-3']);
  bad.querySelector('#bad-1').id = 'recovered-1';
  bad.setAttribute('form', 'bar');
  f.doc.body.append(bad);
  await turn();
  f.drag(bad);
  assert.deepEqual(waiting.slice(4).map(({ root }) => root.id), ['bad-0', 'recovered-1', 'bad-2', 'bad-3']);
});

test('active decode and synchronous port failures latch ownership and attempt every cleanup', async (t) => {
  for (const prepareThrows of [undefined, 'failure-1']) {
    const f = documentFixture(t);
    const { events, waiting } = record(f.api, {
      prepareThrows, nullThrows: 'failure-0', destroyThrows: 'failure-1',
    });
    const host = f.addHost('failure');
    await turn();
    f.drag(host);
    if (!prepareThrows) {
      assert.equal(waiting.length, 4);
      waiting[0].reject(new Error('current decode failed'));
      await turn();
    } else assert.equal(waiting.length, 1);
    const ids = ['failure-0', 'failure-1', 'failure-2', 'failure-3'];
    assert.deepEqual(events.filter(([kind]) => kind === 'null').map(([, id]) => id), ids);
    assert.deepEqual(events.filter(([kind]) => kind === 'destroy').map(([, id]) => id), ids);
    const end = events.length;
    for (const job of waiting) job.resolve('applied');
    host.setAttribute('form', 'rail');
    f.advance(8);
    await turn();
    assert.equal(clone(host), '');
    assert.equal(events.length, end);
  }
});

test('normal glass mode exit cancels before presentation changes and resumes native ink', async (t) => {
  const f = documentFixture(t);
  const { events, waiting } = record(f.api);
  const host = f.addHost('mode');
  await turn();
  f.drag(host);
  assert.equal(waiting.length, 4);
  const start = events.length;
  const set = host.setAttribute.bind(host);
  host.setAttribute = (name, value) => {
    if (name === 'data-glass') events.push(['presentation', value]);
    return set(name, value);
  };
  host.removeAttribute('glass');
  precede(events.slice(start), waiting.map(({ root }) => root.id),
    ([kind, value]) => kind === 'presentation' && value === 'off');
  assert.equal(host.getAttribute('data-glass'), 'off');
  assert.ok(host.querySelector('a[data-lens-under]'));
  assert.ok(clone(host));
  assert.equal(events.filter(([kind]) => kind === 'factory').length, 1);
});

test('cleanup failure on normal morph exit suppresses the native clone', async (t) => {
  const f = documentFixture(t);
  const { events, waiting } = record(f.api, { nullThrows: 'exit-0', destroyThrows: 'exit-1' });
  const host = f.addHost('exit');
  await turn();
  f.drag(host);
  const start = events.length;
  host.setAttribute('form', 'rail');
  f.advance(8);
  assert.ok(host.hasAttribute('data-lens'));
  assert.equal(clone(host), '');
  const ids = waiting.map(({ root }) => root.id);
  assert.equal(ids.length, 4);
  assert.deepEqual(events.slice(start).filter(([kind]) => kind === 'null').map(([, id]) => id), ids);
  assert.deepEqual(events.slice(start).filter(([kind]) => kind === 'destroy').map(([, id]) => id), ids);
  for (const job of waiting) job.resolve('applied');
  await turn();
  assert.equal(clone(host), '');
});

test('factory refusal latches without retry or copying original ink', async (t) => {
  const f = documentFixture(t);
  const { events } = record(f.api, { factoryThrows: true });
  const host = f.addHost();
  await turn();
  f.drag(host);
  assert.equal(host.querySelector('a[data-lens-under]'), null);
  host.setAttribute('form', 'rail');
  f.advance(8);
  assert.equal(clone(host), '');
  assert.deepEqual(events, [['factory', host]]);
});

test('lift and settling retain original ownership until the lens disappears', async (t) => {
  const f = documentFixture(t);
  const lifts = [];
  const { events, waiting } = record(f.api, {
    field: ({ paint, rects }) => {
      lifts.push(paint.lift);
      return { common: map(), enabled: rects.map(() => true) };
    },
  });
  const host = f.addHost('settle');
  await turn();
  f.drag(host);
  assert.equal(waiting.length, 4);
  assert.equal(lifts[0], 0);
  f.pointer(f.win, 'pointercancel', 0);
  f.advance();
  assert.ok(host.hasAttribute('data-lens'));
  assert.equal(clone(host), '');
  assert.equal(events.filter(([kind]) => kind === 'destroy').length, 0);
  const toggle = host.toggleAttribute.bind(host);
  host.toggleAttribute = (name, force) => {
    if (name === 'data-lens' && !force) events.push(['hide']);
    return toggle(name, force);
  };
  const start = events.length;
  for (let i = 0; i < 80 && host.hasAttribute('data-lens'); i++) f.advance();
  assert.ok(!host.hasAttribute('data-lens'));
  precede(events.slice(start), waiting.map(({ root }) => root.id), ([kind]) => kind === 'hide');
  assert.equal(events.filter(([kind]) => kind === 'factory').length, 1);
});

test('controlled pending decodes reach pinned Glass from the actual NAV and cancel before a changed layout', async (t) => {
  const f = documentFixture(t);
  const { win, doc } = f;
  const jobs = [];
  const foreground = map({ href: 'data:image/png;base64,Zm9yZWdyb3VuZA==' });
  Object.defineProperty(win.HTMLImageElement.prototype, 'decode', { value() {
    return this.src === foreground.href
      ? new win.Promise((resolve) => jobs.push({ image: this, resolve }))
      : win.Promise.resolve();
  } });
  Object.defineProperties(win.HTMLImageElement.prototype, {
    naturalWidth: { get: () => 430 }, naturalHeight: { get: () => 720 },
  });
  let mode = 'map';
  f.api.registerPinned(({ rects }) => ({ common: mode === 'map' ? foreground : null, enabled: rects.map(() => mode === 'map') }));
  const host = f.addHost('pinned');
  await turn();
  const roots = [...host.querySelectorAll('a')];
  f.drag(host);
  assert.equal(jobs.length, 4);
  const old = jobs.slice();
  assert.ok(old.every(({ image }) => image.hasAttribute('src')));
  const style = roots[0].style;
  const set = style.setProperty.bind(style);
  let observed = 0;
  style.setProperty = (name, ...values) => {
    if (name === '--vk-lx') {
      observed++;
      assert.ok(old.every(({ image }) => !image.hasAttribute('src')));
      assert.equal(filterGraphs(doc).length, 0);
    }
    return set(name, ...values);
  };
  f.resize(430 + 24);
  assert.equal(observed, 1);
  for (const job of old) job.resolve();
  await turn();
  assert.equal(filterGraphs(doc).length, 0);
  const live = jobs.slice(4);
  assert.equal(live.length, 4);
  for (const job of live) job.resolve();
  await turn();
  assert.equal(filterGraphs(doc).length, 4);
  assert.ok(roots.every((a) => /^url\(["']?#vireglass-foreground-control-/.test(a.style.filter)));
  roots[0].style.setProperty('filter', 'brightness(0.9)', 'important');
  mode = 'null';
  f.advance();
  assert.equal(filterGraphs(doc).length, 0);
  assert.equal(roots[0].style.getPropertyValue('filter'), 'brightness(0.9)');
  assert.equal(roots[0].style.getPropertyPriority('filter'), 'important');
});

test('pinned source composition uses the retained field provider and true null', async (t) => {
  const f = documentFixture(t);
  const { win, doc } = f;
  const reference = readFileSync(new URL('./nav-source-reference-field.png', import.meta.url));
  const layout = {
    rects: [95, 169, 243, 317].map((x) => ({ x, y: 715, width: 74, height: 50 })),
    lens: { x: 291, y: 709, width: 86, height: 62 },
    radius: 31,
    nativeShown: true,
  };
  const expected = decodePng(reference);
  const actual = f.api.buildFieldPixels(layout);
  assert.equal(actual.width, expected.width);
  assert.equal(actual.height, expected.height);
  assert.equal(actual.pixels.length, 79_200);
  assert.deepEqual(Buffer.from(actual.pixels), Buffer.from(expected.data));
  assert.deepEqual(Array.from(actual.counts), [0, 0, 508, 1128]);
  assert.equal(f.api.buildFieldPixels({ ...layout, nativeShown: false }), null);

  let mode = 'map', encodedFields = 0;
  const nativeGetContext = win.HTMLCanvasElement.prototype.getContext;
  win.HTMLCanvasElement.prototype.getContext = function (...args) {
    const ctx = nativeGetContext.apply(this, args);
    const draw = ctx.putImageData;
    ctx.putImageData = (image, ...offset) => {
      if (mode === 'map' && this.width > 290 && this.height >= 62) encodedFields++;
      draw(image, ...offset);
    };
    return ctx;
  };
  Object.defineProperty(win.HTMLImageElement.prototype, 'decode', { value: () => win.Promise.resolve() });
  Object.defineProperties(win.HTMLImageElement.prototype, {
    naturalWidth: { get: () => 300 }, naturalHeight: { get: () => 66 },
  });
  f.api.registerPinnedField(() => mode);
  const host = f.addHost('field');
  await turn();
  f.drag(host);
  await turn();
  assert.ok(encodedFields > 0);
  assert.ok(filterGraphs(doc).length > 0);
  mode = 'null';
  f.advance();
  assert.equal(filterGraphs(doc).length, 0);
  assert.equal(clone(host), '');
});

test('pinned composition rejects transformed original anchors without starting decode', async (t) => {
  const f = documentFixture(t);
  let jobs = 0;
  Object.defineProperty(f.win.HTMLImageElement.prototype, 'decode', { value() {
    if (this.src === 'data:original-test') jobs++;
    return f.win.Promise.resolve();
  } });
  f.api.registerPinned(({ rects }) => ({
    common: map({ href: 'data:original-test' }), enabled: rects.map(() => true),
  }));
  const host = f.addHost('transformed');
  await turn();
  host.querySelector('a').style.transform = 'scale(1.01)';
  f.drag(host);
  await turn();
  assert.equal(jobs, 0);
  assert.equal(filterGraphs(f.doc).length, 0);
  assert.equal(host.querySelector('a[data-lens-under]'), null);
  host.setAttribute('form', 'rail');
  f.advance(8);
  assert.equal(clone(host), '');
});

test('all six map fields reuse pending and applied work and supersede changed requests', async (t) => {
  const f = documentFixture(t);
  const root = f.doc.createElement('a');
  root.style.cssText = '--vk-lx:10px;--vk-ly:5px;--vk-lw:74px;--vk-lh:50px';
  const frame = {
    roots: [root], order: [root], slots: [root], form: 'bar', modeKey: 'glass',
    minimized: false, forced: false, glass: true, hit: 44, boxes: [],
    kind: 'drag', frameId: 1, lensElement: root, lensBox: { x: 10, y: 5, width: 74, height: 50, radius: 25 },
    lift: 1, hover: 0,
  };
  for (const key of ['href', 'x', 'y', 'width', 'height', 'scale']) {
    let common = map();
    const jobs = [];
    const route = f.api.createNavForegroundRoute({
      eligible: () => true,
      field: () => ({ common, enabled: [true] }),
      onFault: () => assert.fail('superseded work must not fault'),
      attach: () => ({
        status: 'attached', setMap: () => {}, destroy: () => {},
        setMapPrepared: (value) => new Promise((resolve, reject) => jobs.push({ value, resolve, reject })),
      }),
    });
    route.paint(frame);
    route.paint(frame);
    assert.equal(jobs.length, 1, key);
    assert.equal(jobs[0].value.x, -10);
    assert.equal(jobs[0].value.y, -5);
    jobs[0].resolve('applied');
    await turn();
    route.paint(frame);
    assert.equal(jobs.length, 1, key);
    common = { ...common, [key]: key === 'href' ? 'data:changed' : common[key] + 1 };
    route.paint(frame);
    common = map();
    route.paint(frame);
    assert.equal(jobs.length, 3, key);
    jobs[1].reject(new Error('stale request rejected'));
    jobs[2].resolve('superseded');
    await turn();
    route.paint(frame);
    assert.equal(jobs.length, 4, key);
    jobs[3].resolve('disabled');
    await turn();
    route.paint(frame);
    assert.equal(jobs.length, 5, key);
    route.destroy();
    jobs[4].reject(new Error('stale request after destroy'));
    await turn();
  }
});
