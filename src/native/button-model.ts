import { BUTTON_SIZES, defaultSize, iconButtonSize, minTarget } from '../kit/sizes';
import { pressResponse } from '../kit/response';
import { ICON_DISABLED_INK_OPACITY, ICON_PRESS_INK_LOSS } from '../kit/icon-ink';
import { atomMaterial, ATOM_AT_REST } from '../kit/atom';
import { debugIndex, resolveOptics, toLensProps, VIREGLASS_CONTROL_MATERIAL } from 'vireglass';

const input = { touch: true };
const size = BUTTON_SIZES[defaultSize(input)];
const icon = iconButtonSize(defaultSize(input));
const iconResponse = pressResponse('iconButton');

export const metrics = {
  HEIGHT_DP: size.height,
  PADDING_DP: size.paddingX,
  RADIUS_DP: size.radius,
  // The Android target floor is 48 dp (docs/acceptance.md, sizes table).
  MIN_TARGET_DP: Math.max(minTarget(input), 48),
  PRESS_GROWTH: pressResponse('button').grow,
  ICON_HEIGHT_DP: icon.height,
  ICON_RADIUS_DP: icon.radius,
  ICON_SIZE_DP: icon.icon,
  ICON_PRESS_GROWTH: iconResponse.grow,
  ICON_DEFOCUS: iconResponse.defocus,
  ICON_HELD_OPACITY: 1 - ICON_PRESS_INK_LOSS,
  ICON_DISABLED_OPACITY: ICON_DISABLED_INK_OPACITY,
};

// The light Android lab theme supplies dark foreground ink.
const material = { ...VIREGLASS_CONTROL_MATERIAL, ink: 0 };
const geometryUniforms = ['u_bevel', 'u_thick', 'u_rim'];

function lensFor(kind: 'button' | 'iconButton', pressed: 0 | 1) {
  const isIcon = kind === 'iconButton';
  const optics = resolveOptics(atomMaterial(material, kind, { ...ATOM_AT_REST, pressed }));
  const baseline = isIcon ? icon.height : size.height;
  const height = Math.round(baseline * (1 + pressed * pressResponse(kind).grow));
  const channelFor = (width: number, density: number) => toLensProps(optics, {
    width, height, cornerRadius: height / 2,
  }, density);
  const normal = channelFor(height, 1);
  const doubleDensity = channelFor(height, 2);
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

  // The scene interpolates the adapter at the current measured width in dp.
  const values = Array.from({ length: isIcon ? 1 : 1025 - height }, (_, offset) => {
    const props = channelFor(height + offset, 1);
    return geometryUniforms.map(name => {
      const index = props.uniformNames.indexOf(name);
      if (props.uniformSizes[index] !== 1) throw new Error('Expected scalar button uniform: ' + name);
      const valueIndex = props.uniformSizes.slice(0, index).reduce((sum, size) => sum + size, 0);
      return props.uniformValues[valueIndex];
    });
  });
  return {
    uniforms, pixelUniforms, backdropMode: debugIndex('backdrop'),
    widths: { start: height, channels: geometryUniforms, values },
  };
}

export const buttonLens = { rest: lensFor('button', 0), held: lensFor('button', 1) };
export const iconLens = { rest: lensFor('iconButton', 0), held: lensFor('iconButton', 1) };
