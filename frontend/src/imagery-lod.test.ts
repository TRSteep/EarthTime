import { test } from "node:test";
import assert from "node:assert/strict";
import { PerspectiveCamera } from "three";
import { imageryLevel, visibleTiles } from "./imagery-lod.ts";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const level = { level: 2, width: 16384, height: 8192, columns: 16, rows: 8 };
function camera(x: number, y: number, z: number) {
  const result = new PerspectiveCamera(40, 0.6, 0.05, 100);
  result.position.set(x, y, z);
  result.lookAt(0, 0, 0);
  result.updateMatrixWorld();
  return result;
}
test("detail thresholds have hysteresis and never require tiles in the orbital overview", () => {
  assert.equal(imageryLevel(2000), 0);
  assert.equal(imageryLevel(5000), 1);
  assert.equal(imageryLevel(4000, 1), 1);
  assert.equal(imageryLevel(10000, 1), 2);
  assert.equal(imageryLevel(8000, 2), 2);
  assert.equal(imageryLevel(7000, 2), 1);
});
test("visible tile selection respects geography, centre priority and sampler budget", () => {
  const tiles = visibleTiles(camera(1.65, 0, 0), level);
  assert.ok(tiles.length > 0 && tiles.length <= 12);
  assert.ok(tiles.some((tile) => tile.x === 7 || tile.x === 8));
  assert.ok(!tiles.some((tile) => tile.x === 0 || tile.x === 15));
  assert.ok(
    tiles.every((tile, i) => i === 0 || tile.score >= tiles[i - 1].score),
  );
  const seam = visibleTiles(camera(-1.65, 0, 0), level);
  assert.ok(
    seam.some((tile) => tile.x === 0) && seam.some((tile) => tile.x === 15),
  );
  assert.ok(
    seam.every(
      (tile) =>
        tile.bounds[0] >= 0 &&
        tile.bounds[1] >= 0 &&
        tile.bounds[0] + tile.bounds[2] <= 1 &&
        tile.bounds[1] + tile.bounds[3] <= 1,
    ),
  );
});
test("offline KTX2 pack matches provenance hashes, mip chains and GL texture orientation", () => {
  const root = new URL("../public/imagery/", import.meta.url);
  const manifest = JSON.parse(
    readFileSync(new URL("manifest.json", root), "utf8"),
  );
  assert.equal(manifest.sourceWidth, 21600);
  assert.equal(manifest.assets.length, 163);
  for (const asset of manifest.assets) {
    const buffer = readFileSync(new URL(asset.path, root));
    assert.equal(
      buffer.subarray(0, 12).toString("hex"),
      "ab4b5458203230bb0d0a1a0a",
    );
    assert.equal(buffer.length, asset.bytes);
    assert.equal(
      createHash("sha256").update(buffer).digest("hex"),
      asset.sha256,
    );
    assert.ok(buffer.readUInt32LE(40) > 1);
    assert.ok(buffer.includes(Buffer.from("KTXorientation\0ru")));
    if (asset.path.startsWith("tiles/")) {
      assert.equal(buffer.readUInt32LE(20), 1032);
      assert.equal(buffer.readUInt32LE(24), 1032);
    }
    if (asset.path === "base.ktx2" || asset.path === "night.ktx2") {
      assert.equal(buffer.readUInt32LE(20), 4096);
      assert.equal(buffer.readUInt32LE(24), 2048);
    }
  }
});
