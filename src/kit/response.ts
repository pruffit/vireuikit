import { atomLift, type VireUIKitAtomKind } from './atom';

/** A full press leaves part of the sharp label over its defocused copy. */
export const LABEL_PRESS_INK_LOSS = 0.55;

export type PressResponse = {
  /** Fraction of its own size the body adds at full press. */
  grow: number;
  /** Glyph blur at full press, px. */
  defocus: number;
};

// A lifted piece grows more: the finger covers it, so the enlarged lens is the only sign of a hit.
const LIFTING: PressResponse = { grow: 0.18, defocus: 1.6 };
const SINKING: PressResponse = { grow: 0.06, defocus: 1 };

export function pressResponse(kind: VireUIKitAtomKind): PressResponse {
  return atomLift(kind) === 1 ? LIFTING : SINKING;
}
