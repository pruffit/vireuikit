import { BUTTON_SIZES, defaultSize, iconButtonSize, menuSize, minTarget } from '../kit/sizes';
import { pressResponse } from '../kit/response';
import { ICON_DISABLED_INK_OPACITY, ICON_PRESS_INK_LOSS } from '../kit/icon-ink';
import { atomMaterial, ATOM_AT_REST } from '../kit/atom';
import { menuMaterial } from '../kit/menu';
import { debugIndex, resolveOptics, toLensProps, VIREGLASS_CONTROL_MATERIAL } from 'vireglass';

const input = { touch: true };
const size = BUTTON_SIZES[defaultSize(input)];
const icon = iconButtonSize(defaultSize(input));
const iconResponse = pressResponse('iconButton');
const menu = menuSize(defaultSize(input));
const target = Math.max(minTarget(input), 48);
const menuWidth = 220;
const menuRow = Math.max(menu.row, target);
const menuHeight = menuRow * 2 + menu.padding * 2;

export const metrics = {
  HEIGHT_DP: size.height,
  PADDING_DP: size.paddingX,
  RADIUS_DP: size.radius,
  // The Android target floor is 48 dp (docs/acceptance.md, sizes table).
  MIN_TARGET_DP: target,
  PRESS_GROWTH: pressResponse('button').grow,
  ICON_HEIGHT_DP: icon.height,
  ICON_RADIUS_DP: icon.radius,
  ICON_SIZE_DP: icon.icon,
  ICON_PRESS_GROWTH: iconResponse.grow,
  ICON_DEFOCUS: iconResponse.defocus,
  ICON_HELD_OPACITY: 1 - ICON_PRESS_INK_LOSS,
  ICON_DISABLED_OPACITY: ICON_DISABLED_INK_OPACITY,
  MENU_WIDTH_DP: menuWidth,
  MENU_HEIGHT_DP: menuHeight,
  MENU_ROW_DP: menuRow,
  MENU_PADDING_DP: menu.padding,
  MENU_RADIUS_DP: menu.radius,
  MENU_LABEL_PAD_DP: menu.labelPad,
};

// The light Android lab theme supplies dark foreground ink.
const material = { ...VIREGLASS_CONTROL_MATERIAL, ink: 0 };
const geometryUniforms = ['u_bevel', 'u_thick', 'u_rim'];

function projectedChannel(normal: ReturnType<typeof toLensProps>, doubleDensity: typeof normal,
                          skip: readonly string[] = []) {
  const uniforms: Record<string, number[]> = {};
  const pixelUniforms: string[] = [];
  let offset = 0;
  normal.uniformNames.forEach((name, index) => {
    const end = offset + normal.uniformSizes[index];
    const values = normal.uniformValues.slice(offset, end);
    const doubled = doubleDensity.uniformValues.slice(offset, end);
    offset = end;
    if (skip.includes(name)) return;
    uniforms[name] = values;
    if (values.every((value, i) => value === doubled[i])) return;
    if (!values.every((value, i) => 2 * value === doubled[i])) {
      throw new Error('Nonlinear lens density uniform: ' + name);
    }
    pixelUniforms.push(name);
  });
  return { uniforms, pixelUniforms, backdropMode: debugIndex('backdrop') };
}

function lensFor(kind: 'button' | 'iconButton', pressed: 0 | 1) {
  const isIcon = kind === 'iconButton';
  const optics = resolveOptics(atomMaterial(material, kind, { ...ATOM_AT_REST, pressed }));
  const baseline = isIcon ? icon.height : size.height;
  const height = Math.round(baseline * (1 + pressed * pressResponse(kind).grow));
  const channelFor = (width: number, density: number) => toLensProps(optics, {
    width, height, cornerRadius: height / 2,
  }, density);
  const profile = projectedChannel(channelFor(height, 1), channelFor(height, 2),
    ['u_halfSize', 'u_corner', ...geometryUniforms]);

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
    ...profile,
    widths: { start: height, channels: geometryUniforms, values },
  };
}

export const buttonLens = { rest: lensFor('button', 0), held: lensFor('button', 1) };
export const iconLens = { rest: lensFor('iconButton', 0), held: lensFor('iconButton', 1) };
const menuOptics = resolveOptics(menuMaterial(material, 0));
const menuGeometry = { width: menuWidth, height: menuHeight, cornerRadius: menu.radius };
export const menuLens = projectedChannel(toLensProps(menuOptics, menuGeometry, 1),
  toLensProps(menuOptics, menuGeometry, 2));
