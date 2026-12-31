import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { EarthImagery, textureBytes } from "./imagery.ts";
import type { ImageryTile } from "./imagery-lod.ts";

const tile = (id: string, level = 1): ImageryTile => ({
  id,
  level,
  x: 0,
  y: 0,
  bounds: [0, 0, 0.125, 0.25],
  score: 0,
});
function texture() {
  return new THREE.DataTexture(null, 1032, 1032);
}
function setup() {
  let uploads = 0;
  const renderer = {
    extensions: { has: () => false },
    getPixelRatio: () => 1,
    capabilities: { getMaxAnisotropy: () => 1 },
    initTexture: () => uploads++,
  };
  const imagery = new EarthImagery(renderer as unknown as THREE.WebGLRenderer);
  // Inject completed loader results; exercise the actual queue/eviction policy.
  const state = imagery as any;
  state.lastSelection = 1e10;
  state.inflight = 2;
  return { imagery, state, uploads: () => uploads };
}
test("a stale upload preserves useful parent tiles and their memory budget", () => {
  const { imagery, state, uploads } = setup();
  const parents = Array.from({ length: 8 }, (_, i) => tile(`parent-${i}`));
  const size = textureBytes(texture());
  for (const parent of parents)
    state.entries.set(parent.id, {
      tile: parent,
      texture: texture(),
      bytes: size,
      used: 0,
      readyAt: 0,
      retryAt: 0,
    });
  state.bytes = 8 * size;
  state.parentTiles = parents;
  const stale = {
    tile: tile("stale", 2),
    bytes: 0,
    used: 0,
    readyAt: 0,
    retryAt: 0,
  };
  const pending = texture();
  let disposed = false;
  pending.addEventListener("dispose", () => (disposed = true));
  state.entries.set(stale.tile.id, stale);
  state.uploads.push({ entry: stale, texture: pending });
  imagery.update(new THREE.PerspectiveCamera(), 700, 1000);
  assert.equal(disposed, true);
  assert.equal(uploads(), 0);
  assert.equal(state.bytes, 8 * size);
  assert.equal(state.entries.size, 8);
  assert.equal(imagery.metrics.readyTiles, 8);
  assert.equal(state.residentLimit, 12);
  imagery.dispose();
});
test("a useful upload evicts old tiles while respecting the RGBA fallback budget", () => {
  const { imagery, state, uploads } = setup();
  const size = textureBytes(texture());
  for (let i = 0; i < 8; i++) {
    const old = tile(`old-${i}`);
    state.entries.set(old.id, {
      tile: old,
      texture: texture(),
      bytes: size,
      used: i,
      readyAt: 0,
      retryAt: 0,
    });
  }
  state.bytes = 8 * size;
  const current = tile("current", 2);
  state.wanted = [current];
  const entry = { tile: current, bytes: 0, used: 0, readyAt: 0, retryAt: 0 };
  state.entries.set(current.id, entry);
  state.uploads.push({ entry, texture: texture() });
  imagery.update(new THREE.PerspectiveCamera(), 700, 1000);
  assert.equal(uploads(), 1);
  assert.equal(state.entries.has("old-0"), false);
  assert.ok(imagery.metrics.tileBytes <= 48 * 1024 * 1024);
  assert.equal(imagery.metrics.readyTiles, 1);
  assert.equal(state.residentLimit, 8);
  imagery.dispose();
});
test("stationary cameras skip tile selection; moving cameras invalidate it", () => {
  const { imagery, state } = setup();
  state.lastSelection = 0;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 0, 5);
  imagery.update(camera, 700, 1000);
  assert.equal(state.lastSelection, 1000);
  imagery.update(camera, 700, 1500);
  assert.equal(state.lastSelection, 1000);
  camera.position.x = 0.1;
  imagery.update(camera, 700, 2000);
  assert.equal(state.lastSelection, 2000);
  imagery.setActive(false);
  camera.position.x = 0.2;
  imagery.update(camera, 700, 2500);
  assert.equal(state.lastSelection, 2000);
  imagery.setActive(true);
  imagery.update(camera, 700, 3000);
  assert.equal(state.lastSelection, 3000);
  imagery.dispose();
});
