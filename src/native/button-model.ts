import { BUTTON_SIZES, defaultSize, minTarget } from '../kit/sizes';
import { pressResponse } from '../kit/response';
import { atomMaterial, ATOM_AT_REST } from '../kit/atom';
import { debugIndex, resolveOptics, toLensProps, VIREGLASS_CONTROL_MATERIAL } from 'vireglass';

const input = { touch: true };
const size = BUTTON_SIZES[defaultSize(input)];

export const metrics = {
  HEIGHT_DP: size.height,
  PADDING_DP: size.paddingX,
  RADIUS_DP: size.radius,
  // The Android target floor is 48 dp (docs/acceptance.md, sizes table).
  MIN_TARGET_DP: Math.max(minTarget(input), 48),
  PRESS_GROWTH: pressResponse('button').grow,
};

// The light Android lab theme supplies dark foreground ink.
const material = { ...VIREGLASS_CONTROL_MATERIAL, ink: 0 };
const optics = resolveOptics(atomMaterial(material, 'button', ATOM_AT_REST));
const channelFor = (width: number, density: number) => toLensProps(optics, {
  width, height: size.height, cornerRadius: size.radius,
}, density);
const normal = channelFor(size.height, 1);
const doubleDensity = channelFor(size.height, 2);
const geometryUniforms = ['u_bevel', 'u_thick', 'u_rim'];
const uniforms: Record<string, number[]> = {};
const pixelUniforms: string[] = [];
let offset = 0;
normal.uniformNames.forEach((name, index) => {
  const end = offset + normal.uniformSizes[index];
  const values = normal.uniformValues.slice(offset, end);
  const doubled = doubleDensity.uniformValues.slice(offset, end);
  offset = end;
  if (name === 'u_halfSize' || name === 'u_corner' || geometryUniforms.includes(name)) return;
  uniforms[name] = values;
  if (values.every((value, i) => value === doubled[i])) return;
  if (!values.every((value, i) => 2 * value === doubled[i])) {
    throw new Error('Nonlinear button lens density uniform: ' + name);
  }
  pixelUniforms.push(name);
});

// The native scene interpolates this adapter output at its measured width in dp.
// Integer widths (including the AVD's 160 dpi widths) use the exact sampled values.
const widthValues = Array.from({ length: 1025 - size.height }, (_, offset) => {
  const props = channelFor(size.height + offset, 1);
  return geometryUniforms.map(name => {
    const index = props.uniformNames.indexOf(name);
    if (props.uniformSizes[index] !== 1) throw new Error('Expected scalar button uniform: ' + name);
    const valueIndex = props.uniformSizes.slice(0, index).reduce((sum, size) => sum + size, 0);
    return props.uniformValues[valueIndex];
  });
});

export const restingLens = {
  uniforms, pixelUniforms, backdropMode: debugIndex('backdrop'),
  widths: { start: size.height, channels: geometryUniforms, values: widthValues },
};
