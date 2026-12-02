/** A horizontal swipe on a touch screen: returns -1 (towards the left), 1 (towards the right) or 0. */
export function swipeDirection(start: { x: number; y: number } | null, end: { x: number; y: number }): -1 | 0 | 1 {
  if (!start) return 0;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < 56 || Math.abs(dy) > Math.abs(dx) * 0.6) return 0;
  return dx < 0 ? -1 : 1;
}
