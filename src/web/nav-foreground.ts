import type { MorphBox } from '../kit/adaptive/form-morph';
import type { NavLayout } from '../kit/nav';

type Box = Readonly<MorphBox>;
type Rect = Readonly<Pick<MorphBox, 'x' | 'y' | 'width' | 'height'>>;

export type NavForegroundLayout = Readonly<{
  roots: readonly HTMLAnchorElement[];
  order: readonly HTMLAnchorElement[];
  slots: readonly HTMLElement[];
  form: NavLayout['form'];
  modeKey: string;
  minimized: boolean;
  forced: boolean;
  glass: boolean;
  hit: number;
  boxes: readonly (Box | null)[];
}>;

export type NavForegroundPaint = NavForegroundLayout & Readonly<{
  kind: 'drag';
  frameId: number;
  lensElement: HTMLElement;
  lensBox: Box;
  lift: number;
  hover: number;
}>;

export type NavForegroundMap = Rect & Readonly<{ href: string; scale: number }>;
type Prepared = 'applied' | 'superseded' | 'disabled';
type Control = {
  status: 'attached';
  setMap(map: NavForegroundMap | null): void;
  setMapPrepared(map: NavForegroundMap): Promise<Prepared>;
  destroy(): void;
};

export type NavForegroundRoute = {
  paint(frame: NavForegroundPaint): void;
  invalidate(): void;
  drop(root: HTMLAnchorElement): void;
  destroy(): void;
};

type FieldFrame = Readonly<{
  paint: NavForegroundPaint;
  rects: readonly Rect[];
  lens: Rect;
}>;

type ForegroundSource = {
  attach(root: HTMLAnchorElement): Control | { status: 'unsupported'; reason: string };
  eligible(root: HTMLAnchorElement, rect: Rect): boolean;
  field(frame: FieldFrame): { common: NavForegroundMap | null; enabled: readonly boolean[] };
  onFault(): void;
};

type Binding = {
  control: Control;
  version: number;
  pending: NavForegroundMap | null;
  applied: NavForegroundMap | null;
};

const sameOrder = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);
const sameRect = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const sameMap = (a: NavForegroundMap | null, b: NavForegroundMap) =>
  a !== null && a.href === b.href && a.scale === b.scale && sameRect(a, b);
const measure = (el: HTMLElement): Rect => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return Object.freeze({ x, y, width, height });
};
const validRect = ({ x, y, width, height }: Rect) =>
  [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;

export function sameForegroundLayout(a: NavForegroundLayout, b: NavForegroundLayout): boolean {
  return a.form === b.form && a.modeKey === b.modeKey && a.minimized === b.minimized &&
    a.forced === b.forced && a.glass === b.glass && a.hit === b.hit &&
    sameOrder(a.roots, b.roots) && sameOrder(a.order, b.order) && sameOrder(a.slots, b.slots) &&
    a.boxes.length === b.boxes.length && a.boxes.every((box, i) => {
      const next = b.boxes[i];
      return box === next || (box !== null && next !== null && box.radius === next.radius && sameRect(box, next));
    });
}

export function createNavForegroundRoute(source: ForegroundSource): NavForegroundRoute {
  const bindings = new Map<HTMLAnchorElement, Binding>();
  let destroyed = false;

  function clear(binding: Binding): void {
    binding.version++;
    binding.pending = binding.applied = null;
    binding.control.setMap(null);
  }

  function invalidate(): void {
    let failed = false;
    for (const binding of bindings.values()) {
      try { clear(binding); } catch { failed = true; }
    }
    if (failed) fail();
  }

  function release(root: HTMLAnchorElement, binding: Binding): boolean {
    let failed = false;
    try { clear(binding); } catch { failed = true; }
    try { binding.control.destroy(); } catch { failed = true; }
    bindings.delete(root);
    return !failed;
  }

  function destroy(): boolean {
    if (destroyed) return true;
    destroyed = true;
    let clean = true;
    for (const [root, binding] of bindings) if (!release(root, binding)) clean = false;
    return clean;
  }

  function fail(): void {
    if (destroyed) return;
    destroy();
    source.onFault();
  }

  function submit(binding: Binding, map: NavForegroundMap | null): void {
    if (!map || map.scale === 0) {
      clear(binding);
      return;
    }
    if (sameMap(binding.pending ?? binding.applied, map)) return;
    const version = ++binding.version;
    binding.pending = map;
    void binding.control.setMapPrepared(map).then((status) => {
      if (destroyed || version !== binding.version) return;
      binding.pending = null;
      binding.applied = status === 'applied' ? map : null;
    }, () => {
      if (!destroyed && version === binding.version) fail();
    });
  }

  return {
    paint(paint) {
      if (destroyed) return;
      try {
        const { roots, lensElement } = paint;
        if (new Set(roots).size !== roots.length) throw new Error('Duplicate original NAV root');
        for (const [root, binding] of bindings) {
          if (!roots.includes(root) && !release(root, binding)) throw new Error('Could not release original NAV root');
        }
        if (roots.length === 0) return;
        const rects = Object.freeze(roots.map(measure));
        const lens = measure(lensElement);
        for (const [index, root] of roots.entries()) {
          if (!validRect(rects[index]) || !source.eligible(root, rects[index])) throw new Error('Ineligible original NAV root');
          if (bindings.has(root)) continue;
          const control = source.attach(root);
          if (control.status !== 'attached') throw new Error(control.reason);
          bindings.set(root, { control, version: 0, pending: null, applied: null });
        }
        const { common, enabled } = source.field(Object.freeze({ paint, rects, lens }));
        if (common && (enabled.length !== roots.length || !validRect(common) ||
            !Number.isFinite(common.scale) || !common.href.trim())) throw new Error('Invalid original NAV map');
        for (const [index, root] of roots.entries()) {
          const map = common && enabled[index]
            ? Object.freeze({ ...common, x: common.x - rects[index].x, y: common.y - rects[index].y })
            : null;
          submit(bindings.get(root)!, map);
        }
      } catch {
        fail();
      }
    },
    invalidate,
    drop(root) {
      if (!bindings.has(root)) return;
      invalidate();
      const binding = bindings.get(root);
      if (binding && !release(root, binding)) fail();
    },
    destroy() {
      if (!destroy()) throw new Error('Could not release original NAV controls');
    },
  };
}
