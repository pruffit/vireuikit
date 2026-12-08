import { createNavElementClass } from '../../src/web/nav';
import { createNavForegroundRoute, type NavForegroundMap } from '../../src/web/nav-foreground';
import { defineVireElements, NAV_TAG } from '../../src/web';

type Source = Parameters<typeof createNavForegroundRoute>[0];

export function registerOriginalNav(createForegroundRoute: NonNullable<Parameters<typeof createNavElementClass>[0]>['createForegroundRoute']): void {
  if (customElements.get(NAV_TAG)) throw new Error('NAV was already registered');
  customElements.define(NAV_TAG, createNavElementClass({ createForegroundRoute }));
  defineVireElements();
}

export function registerWithField(attach: Source['attach'], field: Source['field']): void {
  registerOriginalNav((host, onFault) => createNavForegroundRoute({
    attach, field, onFault,
    eligible: (root, rect) => eligible(root, rect, host.ownerDocument),
  }));
}

type PaintStyle = Pick<CSSStyleDeclaration, 'backgroundColor' | 'backgroundImage' | 'boxShadow' |
  'backdropFilter' | 'maskImage' | 'clipPath' | 'transform' | 'content' | 'color'>;
const paintChecks = ['backgroundImage', 'boxShadow', 'backdropFilter', 'maskImage', 'clipPath'] as const;
const tolerance = 1e-4;
const none = (style: PaintStyle) => paintChecks.every((key) => style[key] === 'none');

function color(value: string): number[] | null {
  const srgb = /^color\(srgb\s+(.+)\)$/.exec(value);
  const rgb = /^rgba?\((.+)\)$/.exec(value);
  const numbers = (srgb?.[1] ?? rgb?.[1])?.trim().split(/[\s,/]+/).map((token, i) =>
    token.endsWith('%') ? parseFloat(token) / 100 : parseFloat(token) / (rgb && i < 3 ? 255 : 1));
  if (!numbers || numbers.length < 3 || numbers.length > 4 || numbers.some((n) => !Number.isFinite(n))) return null;
  return [numbers[0], numbers[1], numbers[2], numbers[3] ?? 1];
}

function flatFill(style: PaintStyle, hover: boolean): boolean {
  const bg = color(style.backgroundColor);
  if (!bg) return false;
  if (Math.abs(bg[3]) < 1e-9) return true;
  const fg = color(style.color);
  return hover && fg !== null && Math.abs(bg[3] - fg[3] * 0.05) < 1e-6 &&
    bg.slice(0, 3).every((value, i) => Math.abs(value - fg[i]) < 1e-5);
}

function eligible(root: HTMLAnchorElement, rect: Pick<NavForegroundMap, 'width' | 'height'>, doc: Document): boolean {
  if (!root.isConnected || root.ownerDocument !== doc ||
      Math.abs(rect.width / root.offsetWidth - 1) > tolerance ||
      Math.abs(rect.height / root.offsetHeight - 1) > tolerance) return false;
  const win = doc.defaultView!;
  const style = win.getComputedStyle(root);
  if (!none(style) || !flatFill(style, root.matches(':hover')) ||
      root.hasAttribute('data-lens-ink') || root.hasAttribute('data-lens-active')) return false;
  const rootMatrix = /^matrix\(([^)]+)\)$/.exec(style.transform)?.[1].split(',').map(Number);
  if (style.transform !== 'none' && (rootMatrix?.length !== 6 || !unitAxes(rootMatrix[0], rootMatrix[1], rootMatrix[2], rootMatrix[3]))) return false;
  for (const pseudo of ['::before', '::after']) {
    const paint = win.getComputedStyle(root, pseudo);
    const bg = color(paint.backgroundColor);
    if (!none(paint) || !['none', 'normal', '""', "''"].includes(paint.content) || !bg || Math.abs(bg[3]) > 1e-9) return false;
  }
  for (let ancestor: Element | null = root; ancestor;) {
    const transform = win.getComputedStyle(ancestor).transform;
    if (transform !== 'none') {
      const m = new DOMMatrix(transform);
      if (!m.is2D || !unitAxes(m.a, m.b, m.c, m.d)) return false;
    }
    const tree = ancestor.getRootNode();
    ancestor = ancestor.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null);
  }
  return [root, ...root.querySelectorAll('*')].every((el) =>
    win.getComputedStyle(el).backdropFilter === 'none' && !el.hasAttribute('data-vireglass'));
}

const unitAxes = (a: number, b: number, c: number, d: number) =>
  Math.abs(a - 1) <= tolerance && Math.abs(d - 1) <= tolerance && Math.abs(b) <= tolerance && Math.abs(c) <= tolerance;

export { createNavForegroundRoute, defineVireElements };
export { buildFieldPixels, createFieldProvider } from './nav-source-field';
