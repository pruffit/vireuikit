import { BUTTON_SIZES, defaultSize, iconButtonSize, menuSize, minTarget } from '../kit/sizes';
import { LABEL_PRESS_INK_LOSS, pressResponse } from '../kit/response';
import { ICON_DISABLED_INK_OPACITY, ICON_PRESS_INK_LOSS } from '../kit/icon-ink';
import { atomMaterial, ATOM_AT_REST } from '../kit/atom';
import { menuItemFill, menuMaterial, TYPEAHEAD_SECONDS } from '../kit/menu';
export { DEFAULT_GROWTH_TIMING } from '../kit/morph';
export { WIDTH_BREAKPOINTS } from '../kit/adaptive/classes';
import { circleGeometry, debugIndex, MAX_BEVEL_FRACTION, MAX_STRETCH, resolveOptics, RIM_FRACTION, sizeGain, toLensProps,
  VIREGLASS_CONTROL_MATERIAL } from 'vireglass';
import { ACCESSIBILITY, SPRING, TOUCH } from 'vireglass/law';

export const fingerContactLaw = {
  ...SPRING,
  maxStretch: MAX_STRETCH,
  radiusOfHalfSize: TOUCH.radiusOfHalfSize,
  pressGrow: TOUCH.pressGrow,
  waveOfTravel: TOUCH.waveOfTravel,
  releaseWave: TOUCH.releaseWave,
  stillPress: ACCESSIBILITY.stillPress,
};

const input = { touch: true };
const size = BUTTON_SIZES[defaultSize(input)];
const buttonResponse = pressResponse('button');
const icon = iconButtonSize(defaultSize(input));
const iconResponse = pressResponse('iconButton');
const menu = menuSize(defaultSize(input));
const target = Math.max(minTarget(input), 48);
const menuRow = Math.max(menu.row, target);
const menuHeight = menuRow * 2 + menu.padding * 2;

export const metrics = {
  HEIGHT_DP: size.height,
  PADDING_DP: size.paddingX,
  RADIUS_DP: size.radius,
  // The Android target floor is 48 dp (docs/acceptance.md, sizes table).
  MIN_TARGET_DP: target,
  PRESS_GROWTH: buttonResponse.grow,
  LABEL_DEFOCUS: buttonResponse.defocus,
  LABEL_HELD_OPACITY: 1 - LABEL_PRESS_INK_LOSS,
  ICON_HEIGHT_DP: icon.height,
  ICON_RADIUS_DP: icon.radius,
  ICON_SIZE_DP: icon.icon,
  ICON_PRESS_GROWTH: iconResponse.grow,
  ICON_DEFOCUS: iconResponse.defocus,
  ICON_HELD_OPACITY: 1 - ICON_PRESS_INK_LOSS,
  ICON_DISABLED_OPACITY: ICON_DISABLED_INK_OPACITY,
  MENU_ROW_DP: menuRow,
  MENU_PADDING_DP: menu.padding,
  MENU_RADIUS_DP: menu.radius,
  MENU_LABEL_PAD_DP: menu.labelPad,
  MENU_TRAILING_DP: menu.row,
  MENU_TYPEAHEAD_MS: TYPEAHEAD_SECONDS * 1000,
  MENU_ITEM_RADIUS_DP: menu.itemRadius,
  MENU_ITEM_ACTIVE_FILL: menuItemFill({ active: true, pressed: false, disabled: false }),
  MENU_ITEM_PRESSED_FILL: menuItemFill({ active: true, pressed: true, disabled: false }),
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

function widthProfile(channelFor: (width: number, density: number) => ReturnType<typeof toLensProps>,
                      start: number, count: number) {
  const profile = projectedChannel(channelFor(start, 1), channelFor(start, 2),
    ['u_halfSize', 'u_corner', ...geometryUniforms]);

  // The scene interpolates the adapter at the current measured width in dp.
  const values = Array.from({ length: count }, (_, offset) => {
    const props = channelFor(start + offset, 1);
    return geometryUniforms.map(name => {
      const index = props.uniformNames.indexOf(name);
      if (props.uniformSizes[index] !== 1) throw new Error('Expected scalar width uniform: ' + name);
      const valueIndex = props.uniformSizes.slice(0, index).reduce((sum, size) => sum + size, 0);
      return props.uniformValues[valueIndex];
    });
  });
  return {
    ...profile,
    widths: { start, channels: geometryUniforms, values },
  };
}

function lensFor(kind: 'button' | 'iconButton', pressed: 0 | 1, hovered: 0 | 1) {
  const isIcon = kind === 'iconButton';
  const optics = resolveOptics(atomMaterial(material, kind, { ...ATOM_AT_REST, pressed, hovered }));
  const baseline = isIcon ? icon.height : size.height;
  const height = Math.round(baseline * (1 + pressed * pressResponse(kind).grow));
  const channelFor = (width: number, density: number) => toLensProps(optics, {
    width, height, cornerRadius: height / 2,
  }, density);
  return widthProfile(channelFor, height, isIcon ? 1 : 1025 - height);
}

function lensProfiles(kind: 'button' | 'iconButton') {
  return {
    rest: lensFor(kind, 0, 0),
    hover: lensFor(kind, 0, 1),
    held: lensFor(kind, 1, 0),
  };
}

export const buttonLens = lensProfiles('button');
export const iconLens = lensProfiles('iconButton');
const menuOptics = resolveOptics(menuMaterial(material, 0));
const settledMenuLens = widthProfile((width, density) => toLensProps(menuOptics, {
  width, height: menuHeight, cornerRadius: menu.radius,
}, density), 1, 1024);
const motionMaterial = Array.from({ length: 11 }, (_, i) => {
  const optics = resolveOptics(menuMaterial(material, i / 10));
  const geometry = circleGeometry(64);
  const channel = projectedChannel(toLensProps(optics, geometry, 1), toLensProps(optics, geometry, 2),
    ['u_halfSize', 'u_corner', ...geometryUniforms]);
  return { ...channel, bevel: optics.bevelDp, thickness: optics.thicknessDp };
});
const varying = Object.keys(motionMaterial[0].uniforms).filter(name =>
  motionMaterial.slice(1).some(frame => frame.uniforms[name].some((value, i) =>
    value !== motionMaterial[0].uniforms[name][i])));
export const menuLens = {
  ...settledMenuLens,
  motion: {
    sizeGains: Array.from({ length: 1024 }, (_, i) => sizeGain(circleGeometry(2 * (i + 1)))),
    maxBevelFraction: MAX_BEVEL_FRACTION,
    rimFraction: RIM_FRACTION,
    channels: varying,
    pixelChannels: varying.map(name => motionMaterial[0].pixelUniforms.includes(name)),
    materials: motionMaterial.map(frame => ({
      bevel: frame.bevel,
      thickness: frame.thickness,
      values: varying.map(name => frame.uniforms[name]),
    })),
  },
};
