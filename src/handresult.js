// Every hand in one MediaPipe hand-tracker result, with which side it is. No imports, so the vision
// worker can use it without pulling in the game.

/** @returns [{ lm, wl, side: 'Left'|'Right' }] (empty when no hand is seen) */
export function handsFromResult(hr) {
  const lms = hr?.landmarks ?? [];
  const sides = hr?.handedness ?? hr?.handednesses ?? [];
  return lms.map((lm, i) => ({
    lm,
    wl: hr.worldLandmarks?.[i] ?? null,
    side: sides[i]?.[0]?.categoryName ?? (i === 0 ? 'Right' : 'Left'),
  }));
}
