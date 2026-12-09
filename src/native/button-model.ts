import { BUTTON_SIZES, defaultSize, minTarget } from '../kit/sizes';
import { pressResponse } from '../kit/response';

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
