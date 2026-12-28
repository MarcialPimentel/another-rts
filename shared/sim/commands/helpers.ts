import type { CompiledGame } from "../../data";
import { distance, formationOffset } from "../geometry";
import type { Entity, World } from "../world";
import { MAX_UNITS_PER_COMMAND } from "./types";

/** Keeps only ids of living, movable units owned by `player`, without duplicates. */
export function ownedMovableUnits(
  world: World,
  player: number,
  ids: number[],
  game: CompiledGame,
): number[] {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const id of ids.slice(0, MAX_UNITS_PER_COMMAND)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const e = world.entities[id];
    if (!e || e.owner !== player) continue;
    const def = game.defs[e.type];
    if (!def || def.kind !== "unit" || def.speedPerTick <= 0) continue;
    result.push(id);
  }
  return result;
}

/** Returns the building if it exists and belongs to `player`. */
export function ownedProducer(
  world: World,
  player: number,
  id: number,
  game: CompiledGame,
): Entity | null {
  const e = world.entities[id];
  if (!e || e.owner !== player) return null;
  const def = game.defs[e.type];
  if (!def || def.produces.length === 0) return null;
  return e;
}

/**
 * One destination per unit id around the clicked point, clamped to the map. A group that is already
 * together keeps its shape; a scattered one gathers into rings, each unit taking the slot on its own
 * side so they don't cross through each other.
 */
export function groupDestinations(
  world: World,
  units: number[],
  x: number,
  y: number,
  game: CompiledGame,
): { x: number; y: number }[] {
  const group = units.map((id) => world.entities[id]!);
  const spacing = Math.max(0, ...group.map((e) => game.defs[e.type]!.radius)) * game.feel.groupSpacing;
  const cx = group.reduce((sum, e) => sum + e.x, 0) / group.length;
  const cy = group.reduce((sum, e) => sum + e.y, 0) / group.length;
  const slots = group.map((_, slot) => formationOffset(slot, spacing));
  const outer = slots.at(-1) ?? { dx: 0, dy: 0 };
  const reach = Math.hypot(outer.dx, outer.dy) * game.feel.keepShape;
  if (group.every((e) => distance(e.x, e.y, cx, cy) <= reach)) {
    return group.map((e) => clampToMap(x + e.x - cx, y + e.y - cy, game));
  }

  const goals: { x: number; y: number }[] = [];
  const free = new Set(slots);
  const outermost = [...group.keys()].sort(
    (a, b) => distance(group[b]!.x, group[b]!.y, cx, cy) - distance(group[a]!.x, group[a]!.y, cx, cy),
  );
  // Units farthest out choose first, each taking the free slot farthest in its own direction.
  for (const i of outermost) {
    const along = (s: { dx: number; dy: number }) => (group[i]!.x - cx) * s.dx + (group[i]!.y - cy) * s.dy;
    const slot = [...free].reduce((best, s) => (along(s) > along(best) ? s : best));
    free.delete(slot);
    goals[i] = clampToMap(x + slot.dx, y + slot.dy, game);
  }
  return goals;
}

export function clampToMap(x: number, y: number, game: CompiledGame): { x: number; y: number } {
  return {
    x: Math.min(Math.max(x, 0), game.map.width),
    y: Math.min(Math.max(y, 0), game.map.height),
  };
}

/** Units alive plus units waiting in production queues, for the unit cap. */
export function unitCount(world: World, player: number, game: CompiledGame): number {
  let count = 0;
  for (const e of Object.values(world.entities)) {
    if (e.owner !== player) continue;
    if (game.defs[e.type]?.kind === "unit") count++;
    count += e.queue.length;
  }
  return count;
}
