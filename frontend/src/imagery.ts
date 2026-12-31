import * as THREE from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import {
  imageryLevel,
  visibleTiles,
  type ImageryLevel,
  type ImageryTile,
} from "./imagery-lod.ts";

export const TILE_SLOTS = 12;
// The same sampling function is shared by the land and zero-level ocean shell.
export const detailShader = `
uniform sampler2D detailMaps[12];
uniform vec4 detailBounds[12];
uniform float detailBlend[12];
vec3 detailedSurface(vec2 uv, vec3 base) {
  vec3 result = base;
  // Derivatives must be evaluated outside the per-pixel tile boundary branch.
  // Implicit LOD inside that branch produces dashed mip seams on mobile GPUs.
  vec2 uvDx = dFdx(uv);
  vec2 uvDy = dFdy(uv);
  #pragma unroll_loop_start
  for (int i = 0; i < 12; i++) {
    if (detailBounds[i].z > 0.0) {
      vec2 local = (uv - detailBounds[i].xy) / detailBounds[i].zw;
      if (local.x >= 0.0 && local.x <= 1.0 && local.y >= 0.0 && local.y <= 1.0) {
        vec2 scale = vec2(1024.0 / 1032.0) / detailBounds[i].zw;
        result = mix(result, textureGrad(detailMaps[i], (local * 1024.0 + 4.0) / 1032.0, uvDx * scale, uvDy * scale).rgb, detailBlend[i]);
      }
    }
  }
  #pragma unroll_loop_end
  return result;
}
`;

interface Entry {
  tile: ImageryTile;
  texture?: THREE.Texture;
  bytes: number;
  used: number;
  readyAt: number;
  retryAt: number;
}
export function textureBytes(texture: THREE.Texture): number {
  const mipBytes = texture.mipmaps.reduce(
    (sum, mip) =>
      sum +
      ("data" in mip && ArrayBuffer.isView(mip.data) ? mip.data.byteLength : 0),
    0,
  );
  const image = texture.image as { width: number; height: number };
  return mipBytes || Math.ceil((image.width * image.height * 4 * 4) / 3);
}

export class EarthImagery {
  readonly loader: KTX2Loader;
  private readonly empty = new THREE.DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
  );
  readonly uniforms = {
    detailMaps: { value: Array<THREE.Texture>(TILE_SLOTS).fill(this.empty) },
    detailBounds: {
      value: Array.from({ length: TILE_SLOTS }, () => new THREE.Vector4()),
    },
    detailBlend: { value: new Float32Array(TILE_SLOTS) },
  };
  private levels: ImageryLevel[] = [];
  private entries = new Map<string, Entry>();
  private wanted: ImageryTile[] = [];
  private parentTiles: ImageryTile[] = [];
  private uploads: { entry: Entry; texture: THREE.Texture }[] = [];
  private inflight = 0;
  private level = 0;
  private lastSelection = 0;
  private disposed = false;
  private active = true;
  private bytes = 0;
  private readonly budget = 48 * 1024 * 1024;
  private residentLimit = TILE_SLOTS;
  private selectionDirty = true;
  private selectionCamera: number[] = [];
  private renderer: THREE.WebGLRenderer;
  readonly metrics = { readyTiles: 0, tileBytes: 0, inflight: 0, uploads: 0 };

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.empty.needsUpdate = true;
    this.loader = new KTX2Loader()
      .setTranscoderPath("/basis/")
      .setWorkerLimit(2)
      .detectSupport(renderer);
  }
  async prepare(): Promise<void> {
    const response = await fetch("/imagery/manifest.json");
    if (!response.ok)
      throw new Error("Не удалось загрузить каталог изображений");
    const manifest = await response.json();
    if (
      manifest.version !== 1 ||
      manifest.tileSize !== 1024 ||
      manifest.gutter !== 4
    )
      throw new Error("Некорректный каталог изображений");
    if (!this.disposed) {
      this.levels = manifest.levels;
      this.invalidateSelection();
    }
  }
  invalidateSelection(): void {
    this.selectionDirty = true;
  }
  setActive(value: boolean): void {
    this.active = value;
    if (value) this.invalidateSelection();
  }
  update(camera: THREE.PerspectiveCamera, height: number, now: number): void {
    if (this.disposed || !this.active) return;
    const cameraState = [
      camera.position.x,
      camera.position.y,
      camera.position.z,
      camera.quaternion.x,
      camera.quaternion.y,
      camera.quaternion.z,
      camera.quaternion.w,
      ...camera.projectionMatrix.elements,
      height,
      this.renderer.getPixelRatio(),
    ];
    const cameraChanged = cameraState.some(
      (value, index) => value !== this.selectionCamera[index],
    );
    if (
      now - this.lastSelection > 180 &&
      (this.selectionDirty || cameraChanged)
    ) {
      this.selectionDirty = false;
      this.selectionCamera = cameraState;
      this.lastSelection = now;
      // Camera motion changes framebuffer resolution, not the tile request LOD.
      const qualityRatio = Math.max(
        this.renderer.getPixelRatio(),
        Math.min(
          typeof devicePixelRatio === "number" ? devicePixelRatio : 1,
          2,
        ),
      );
      const globalPixels =
        (Math.PI * height * qualityRatio) /
        (Math.tan((camera.fov * Math.PI) / 360) *
          Math.max(0.1, camera.position.length() - 1));
      this.level = imageryLevel(globalPixels, this.level);
      const data = this.levels.find((level) => level.level === this.level);
      this.wanted = data ? visibleTiles(camera, data, this.residentLimit) : [];
      this.parentTiles =
        this.level === 2 && this.levels[0]
          ? visibleTiles(camera, this.levels[0], TILE_SLOTS)
          : [];
    }
    // At most one compressed texture upload per animation frame.
    const upload = this.uploads.shift();
    if (upload) {
      const priority = this.wanted.findIndex(
        (tile) => tile.id === upload.entry.tile.id,
      );
      // A stale result must not change budgets or evict a useful parent tile.
      if (priority < 0) {
        upload.texture.dispose();
        if (this.entries.get(upload.entry.tile.id) === upload.entry)
          this.entries.delete(upload.entry.tile.id);
      } else {
        const size = textureBytes(upload.texture);
        this.residentLimit = Math.max(
          1,
          Math.min(TILE_SLOTS, Math.floor(this.budget / size)),
        );
        this.wanted = this.wanted.slice(0, this.residentLimit);
        const victims = [...this.entries.values()]
          .filter((entry) => entry.texture && entry !== upload.entry)
          .sort(
            (a, b) =>
              Number(this.wanted.some((tile) => tile.id === a.tile.id)) -
                Number(this.wanted.some((tile) => tile.id === b.tile.id)) ||
              a.used - b.used,
          );
        while (
          (this.bytes + size > this.budget || this.entries.size > 24) &&
          victims.length
        ) {
          const victim = victims.shift()!;
          victim.texture!.dispose();
          this.bytes -= victim.bytes;
          this.entries.delete(victim.tile.id);
        }
        if (this.bytes + size > this.budget) {
          upload.texture.dispose();
          this.entries.delete(upload.entry.tile.id);
        } else {
          upload.texture.anisotropy = Math.min(
            8,
            this.renderer.capabilities.getMaxAnisotropy(),
          );
          this.renderer.initTexture(upload.texture);
          upload.entry.texture = upload.texture;
          upload.entry.bytes = size;
          upload.entry.readyAt = now;
          upload.entry.used = now;
          this.bytes += size;
          this.metrics.uploads++;
        }
      }
    }
    const desired = this.wanted
      .map((tile) => this.entries.get(tile.id))
      .filter((entry): entry is Entry => !!entry?.texture);
    // Keep previously loaded parent tiles until finer tiles are available.
    const parents = this.parentTiles
      .map((tile) => this.entries.get(tile.id))
      .filter((entry): entry is Entry => !!entry?.texture);
    const selected = [...desired, ...parents]
      .slice(0, TILE_SLOTS)
      .sort((a, b) => a.tile.level - b.tile.level);
    for (let i = 0; i < TILE_SLOTS; i++) {
      const entry = selected[i];
      this.uniforms.detailMaps.value[i] = entry?.texture ?? this.empty;
      this.uniforms.detailBounds.value[i].set(
        ...(entry?.tile.bounds ??
          ([0, 0, 0, 0] as [number, number, number, number])),
      );
      this.uniforms.detailBlend.value[i] = entry
        ? Math.min(1, (now - entry.readyAt) / 250)
        : 0;
      if (entry) entry.used = now;
    }
    while (this.inflight + this.uploads.length < 2) {
      const tile = this.wanted.find(
        (tile) =>
          !this.entries.has(tile.id) ||
          (this.entries.get(tile.id)!.retryAt > 0 &&
            now > this.entries.get(tile.id)!.retryAt),
      );
      if (!tile) break;
      const entry: Entry = {
        tile,
        bytes: 0,
        used: now,
        readyAt: 0,
        retryAt: 0,
      };
      this.entries.set(tile.id, entry);
      this.inflight++;
      void this.loader
        .loadAsync(`/imagery/tiles/${tile.id}.ktx2`)
        .then((texture) => {
          if (this.disposed) texture.dispose();
          else this.uploads.push({ entry, texture });
        })
        .catch(() => {
          entry.retryAt = performance.now() + 30000;
        })
        .finally(() => {
          this.inflight--;
        });
    }
    this.metrics.readyTiles = selected.length;
    this.metrics.tileBytes = this.bytes;
    this.metrics.inflight = this.inflight;
  }
  dispose(): void {
    this.disposed = true;
    for (const entry of this.entries.values()) entry.texture?.dispose();
    for (const upload of this.uploads) upload.texture.dispose();
    this.uploads = [];
    this.entries.clear();
    this.empty.dispose();
    this.loader.dispose();
  }
}
