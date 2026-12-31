import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readReaction,
  reactionSpeed,
  DEFAULT_REACTION_SPEED,
} from "./preferences.ts";
test("fresh and reset preferences follow the default without saving it as a user choice", () => {
  assert.deepEqual(readReaction(null, null), { version: 2, source: "default" });
  const reset = readReaction(
    '{"version":2,"source":"default","value":0.55}',
    "0.3",
  );
  assert.equal(reactionSpeed(reset), DEFAULT_REACTION_SPEED);
  assert.equal(reset.value, undefined);
});
test("manual and ambiguous legacy speeds survive migration", () => {
  assert.deepEqual(readReaction(null, "0.55"), {
    version: 2,
    source: "legacy",
    value: 0.55,
  });
  assert.deepEqual(
    readReaction('{"version":2,"source":"user","value":0.3}', "0.55"),
    { version: 2, source: "user", value: 0.3 },
  );
});
test("corrupt and out of range speeds fall back safely", () => {
  for (const value of ["NaN", "", "0", "2", "Infinity"])
    assert.equal(reactionSpeed(readReaction("broken", value)), 1.15);
  assert.equal(
    reactionSpeed(
      readReaction('{"version":2,"source":"user","value":null}', null),
    ),
    1.15,
  );
});
