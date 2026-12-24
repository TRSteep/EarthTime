// Rotation follows altitude above the surface, rather than distance to the
// planet's centre: a close view needs much smaller angular movements.
export function rotationSpeed(base: number, distance: number, maxDistance: number): number {
  const altitude = Math.max(0, distance - 1);
  return base * Math.min(1, Math.max(0.04, altitude / Math.max(0.01, maxDistance - 1)));
}
