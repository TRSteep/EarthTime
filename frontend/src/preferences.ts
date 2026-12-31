export const DEFAULT_REACTION_SPEED = 1.15;
export const REACTION_KEY = "earthtime.reaction.v2";
export const LEGACY_REACTION_KEY = "earthtime.reaction";
export interface ReactionPreference {
  version: 2;
  source: "default" | "user" | "legacy";
  value?: number;
}
const valid = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0.2 &&
  value <= 1.5;
export function readReaction(
  stored: string | null,
  legacy: string | null,
): ReactionPreference {
  try {
    const item = JSON.parse(stored ?? "null");
    if (item?.version === 2) {
      if (item.source === "default") return { version: 2, source: "default" };
      if (
        (item.source === "user" || item.source === "legacy") &&
        valid(item.value)
      )
        return { version: 2, source: item.source, value: item.value };
    }
  } catch {
    /* Ignore malformed optional preferences. */
  }
  // Old versions saved their default as well as user choices. Preserve both:
  // we cannot infer whether a particular legacy speed was chosen deliberately.
  if (legacy !== null && legacy.trim() !== "" && valid(Number(legacy)))
    return { version: 2, source: "legacy", value: Number(legacy) };
  return { version: 2, source: "default" };
}
export function reactionSpeed(preference: ReactionPreference): number {
  return preference.source === "default"
    ? DEFAULT_REACTION_SPEED
    : preference.value!;
}
