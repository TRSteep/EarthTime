export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Keep a fixed offset from the projected city, including near the viewport edge.
// Clamping the card to the screen makes it slide independently of its marker.
export function anchoredLabel(
  x: number,
  y: number,
  width: number,
  height: number,
  w: number,
  h: number,
): LabelRect {
  return {
    x: (x * 0.5 + 0.5) * width + 10,
    y: (-y * 0.5 + 0.5) * height - h / 2,
    w,
    h,
  };
}
export function overlaps(a: LabelRect, b: LabelRect): boolean {
  return (
    a.x < b.x + b.w + 4 &&
    a.x + a.w + 4 > b.x &&
    a.y < b.y + b.h + 4 &&
    a.y + a.h + 4 > b.y
  );
}
export function writeLabelQuad(
  target: Float32Array,
  index: number,
  rect: LabelRect,
  width: number,
  height: number,
): void {
  const left = (rect.x / width) * 2 - 1,
    right = ((rect.x + rect.w) / width) * 2 - 1;
  const top = 1 - (rect.y / height) * 2,
    bottom = 1 - ((rect.y + rect.h) / height) * 2;
  target.set(
    [left, top, 0, right, top, 0, left, bottom, 0, right, bottom, 0],
    index * 12,
  );
}
