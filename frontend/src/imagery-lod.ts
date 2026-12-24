import { Vector3, type PerspectiveCamera } from "three";

export interface ImageryLevel {
  level: number;
  width: number;
  height: number;
  columns: number;
  rows: number;
}
export interface ImageryTile {
  id: string;
  level: number;
  x: number;
  y: number;
  bounds: [number, number, number, number];
  score: number;
}

export function imageryLevel(globalPixels: number, previous = 0): number {
  if (globalPixels > (previous === 2 ? 7500 : 9000)) return 2;
  if (globalPixels > (previous > 0 ? 3500 : 4500)) return 1;
  return 0;
}

export function visibleTiles(
  camera: PerspectiveCamera,
  level: ImageryLevel,
  limit = 12,
): ImageryTile[] {
  const result: ImageryTile[] = [];
  const world = new Vector3(),
    screen = new Vector3();
  camera.updateMatrixWorld();
  for (let y = 0; y < level.rows; y++)
    for (let x = 0; x < level.columns; x++) {
      const bounds: [number, number, number, number] = [
        x / level.columns,
        1 - (y + 1) / level.rows,
        1 / level.columns,
        1 / level.rows,
      ];
      let score = Infinity;
      for (const sx of [0, 0.5, 1])
        for (const sy of [0, 0.5, 1]) {
          const lon = (bounds[0] + bounds[2] * sx) * Math.PI * 2 - Math.PI;
          const lat = (bounds[1] + bounds[3] * sy) * Math.PI - Math.PI / 2;
          world.set(
            Math.cos(lat) * Math.cos(lon),
            Math.sin(lat),
            -Math.cos(lat) * Math.sin(lon),
          );
          if (world.dot(camera.position) - 1 <= 0) continue;
          screen.copy(world).project(camera);
          if (
            Math.abs(screen.x) > 1.15 ||
            Math.abs(screen.y) > 1.15 ||
            screen.z >= 1
          )
            continue;
          // Stable centre-first loading. Slightly prefer a tile's interior samples.
          score = Math.min(
            score,
            screen.x * screen.x +
              screen.y * screen.y +
              (sx === 0.5 && sy === 0.5 ? 0 : 0.02),
          );
        }
      if (Number.isFinite(score))
        result.push({
          id: `${level.level}/${x}-${y}`,
          level: level.level,
          x,
          y,
          bounds,
          score,
        });
    }
  return result
    .sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x)
    .slice(0, limit);
}
