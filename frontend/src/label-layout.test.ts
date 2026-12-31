import { test } from "node:test";
import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import { anchoredLabel, writeLabelQuad, overlaps } from "./label-layout.ts";

test("labels keep their city offset near every viewport edge instead of sticking to the screen", () => {
  for (const x of [-1, -0.99, 0, 0.99, 1])
    for (const y of [-1, 0, 1]) {
      const rect = anchoredLabel(x, y, 400, 700, 124, 48);
      assert.equal(rect.x - (x * 0.5 + 0.5) * 400, 10);
      assert.equal(rect.y + 24, (-y * 0.5 + 0.5) * 700);
    }
  assert.ok(anchoredLabel(1, 1, 400, 700, 124, 48).x + 124 > 400);
  assert.ok(anchoredLabel(0, 1, 400, 700, 124, 48).y < 0);
});
test("GPU quad corners match CSS hit areas at fractional coordinates and arbitrary zoom", () => {
  for (const [width, height] of [
    [400, 700],
    [1080, 2400],
    [1920, 1080],
  ]) {
    const camera = new PerspectiveCamera(40, width / height, 0.05, 100);
    camera.setViewOffset(
      width,
      height,
      -width * 0.07,
      -height * 0.025,
      width,
      height,
    );
    for (const distance of [1.65, 2.3, 7.5])
      for (const angle of [-0.2, 0, 0.2]) {
        camera.position.set(
          Math.sin(angle) * distance,
          0,
          Math.cos(angle) * distance,
        );
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        const projected = new Vector3(0.1, 0.1, 1).project(camera);
        const rect = anchoredLabel(
          projected.x,
          projected.y,
          width,
          height,
          124,
          48,
        );
        const buffer = new Float32Array(24);
        writeLabelQuad(buffer, 1, rect, width, height);
        const left = ((buffer[12] + 1) * width) / 2,
          top = ((1 - buffer[13]) * height) / 2;
        const right = ((buffer[15] + 1) * width) / 2,
          bottom = ((1 - buffer[19]) * height) / 2;
        assert.ok(Math.abs(left - rect.x) < 0.001);
        assert.ok(Math.abs(top - rect.y) < 0.001);
        assert.ok(Math.abs(right - left - 124) < 0.001);
        assert.ok(Math.abs(bottom - top - 48) < 0.001);
        assert.ok(
          Math.abs(left - 10 - (projected.x * 0.5 + 0.5) * width) < 0.001,
        );
        assert.ok(buffer.slice(0, 12).every((value) => value === 0));
      }
  }
});
test("collision checks preserve spacing and allow all separated cards", () => {
  const card = { x: 10, y: 20, w: 124, h: 48 };
  assert.equal(overlaps(card, { ...card, x: 138 }), false);
  assert.equal(overlaps(card, { ...card, x: 137.99 }), true);
  assert.equal(overlaps(card, { ...card, y: 72 }), false);
  assert.equal(overlaps(card, { ...card, y: 71.99 }), true);
});
