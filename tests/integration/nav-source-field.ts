import type { createNavForegroundRoute, NavForegroundMap } from '../../src/web/nav-foreground';

type Rect = Pick<NavForegroundMap, 'x' | 'y' | 'width' | 'height'>;
type FieldInput = {
  rects: readonly Rect[];
  lens: Rect;
  radius: number;
  nativeShown: boolean;
};

const bevel = 8.960788305605579;
const thickness = 49.28433568083069;
const rim = 41.89168532870608;
const ior = 1.69;
const scale = 128;
const byte = (value: number) => Math.max(0, Math.min(255, Math.round(128 + 255 * value / scale)));

function shift(edge: number, nx: number, ny: number): [number, number] {
  const k = 1 - Math.max(0, Math.min(1, edge / bevel));
  const h0 = rim + (thickness - rim) * Math.sqrt(Math.sqrt(Math.max(1 - k ** 4, 0)));
  const slope = edge >= bevel ? 0 : Math.min((thickness - rim) / bevel * k ** 3 / Math.max(1 - k ** 4, 1e-5) ** 0.75, 40);
  const z = Math.hypot(slope, 1);
  const nz = 1 / z;
  const eta = 1 / ior;
  const a = eta * nz - Math.sqrt(Math.max(0, 1 - eta * eta * (1 - nz * nz)));
  const tz = -eta + a * nz;
  return [
    h0 * a * (nx * slope / z) / Math.max(-tz, 0.05),
    h0 * a * (ny * slope / z) / Math.max(-tz, 0.05),
  ];
}

const inSupport = (rect: Rect, x: number, y: number) =>
  x >= rect.x - 2 && x <= rect.x + rect.width + 2 && y >= rect.y - 2 && y <= rect.y + rect.height + 2;

export function buildFieldPixels({ rects, lens, radius, nativeShown }: FieldInput) {
  const counts = rects.map(() => 0);
  if (!nativeShown || !(lens.width > 0) || !(lens.height > 0)) return null;
  const x = Math.floor(Math.min(lens.x - 2, ...rects.map((r) => r.x - 2)));
  const y = Math.floor(Math.min(lens.y - 2, ...rects.map((r) => r.y - 2)));
  const width = Math.ceil(Math.max(lens.x + lens.width + 2, ...rects.map((r) => r.x + r.width + 2))) - x;
  const height = Math.ceil(Math.max(lens.y + lens.height + 2, ...rects.map((r) => r.y + r.height + 2))) - y;
  if (![x, y, width, height, radius].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('Invalid field geometry');
  const pixels = new Uint8ClampedArray(width * height * 4);
  const corner = Math.min(radius, lens.width / 2, lens.height / 2);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const px = x + column + 0.5;
      const py = y + row + 0.5;
      const lx = px - (lens.x + lens.width / 2);
      const ly = py - (lens.y + lens.height / 2);
      const qx = Math.abs(lx) - lens.width / 2 + corner;
      const qy = Math.abs(ly) - lens.height / 2 + corner;
      const distance = Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - corner;
      let nx = 0;
      let ny = 0;
      if (qx > 0 && qy > 0) {
        const n = Math.hypot(qx, qy);
        nx = qx / n * Math.sign(lx);
        ny = qy / n * Math.sign(ly);
      } else if (qx > qy) nx = Math.sign(lx);
      else ny = Math.sign(ly);
      const [dx, dy] = distance < 0 ? shift(Math.max(-distance, 0), nx, ny) : [0, 0];
      const red = byte(dx), green = byte(dy);
      const offset = (row * width + column) * 4;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = 128;
      pixels[offset + 3] = 255;
      if (red === 128 && green === 128) continue;
      const sx = px + (red - 128) * scale / 255;
      const sy = py + (green - 128) * scale / 255;
      rects.forEach((rect, i) => {
        if (inSupport(rect, px, py) || inSupport(rect, sx, sy)) counts[i]++;
      });
    }
  }
  return { x, y, width, height, scale, pixels, counts, enabled: counts.map((n) => n > 0) };
}

type Field = Parameters<typeof createNavForegroundRoute>[0]['field'];

export function createFieldProvider(mode: () => 'map' | 'null'): Field {
  return ({ paint, rects, lens }) => {
    const empty = { common: null, enabled: rects.map(() => false) };
    if (mode() === 'null') return empty;
    const doc = paint.lensElement.ownerDocument;
    const radius = parseFloat(doc.defaultView!.getComputedStyle(paint.lensElement).borderTopLeftRadius);
    const field = buildFieldPixels({ rects, lens, radius, nativeShown: true });
    if (!field) return empty;
    const { x, y, width, height, scale, pixels, enabled } = field;
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No map canvas context');
    const image = ctx.createImageData(width, height);
    image.data.set(pixels);
    ctx.putImageData(image, 0, 0);
    return { common: { href: canvas.toDataURL(), x, y, width, height, scale }, enabled };
  };
}
