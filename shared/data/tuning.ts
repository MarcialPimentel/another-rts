/** The numbers the test scene (`?test`) can change, with their ranges. They live in game.ts. */
import { compileDef, type CompiledGame } from "./index";
import type { GameData } from "./types";

export interface Tunable {
  /** Where it lives in the game data, e.g. "feel.turnMs" or "raider.speed". */
  path: string;
  label: string;
  min: number;
  max: number;
  step: number;
  get(data: GameData): number;
  set(data: GameData, value: number): void;
}

const feel = (key: keyof GameData["feel"], label: string, min: number, max: number, step: number): Tunable => ({
  path: `feel.${key}`,
  label,
  min,
  max,
  step,
  get: (data) => data.feel[key],
  set: (data, value) => void (data.feel[key] = value),
});

const def = (data: GameData, id: string) => data.defs.find((d) => d.id === id)!;

const unit = (id: string, name: string): Tunable[] => [
  {
    path: `${id}.speed`,
    label: `${name} speed (px/s)`,
    min: 20,
    max: 300,
    step: 5,
    get: (data) => def(data, id).speed!,
    set: (data, value) => void (def(data, id).speed = value),
  },
  {
    path: `${id}.attack.range`,
    label: `${name} range (px)`,
    min: 5,
    max: 400,
    step: 5,
    get: (data) => def(data, id).attack!.range,
    set: (data, value) => void (def(data, id).attack!.range = value),
  },
  {
    path: `${id}.attack.interval`,
    label: `${name} time between hits (s)`,
    min: 0.1,
    max: 5,
    step: 0.05,
    get: (data) => def(data, id).attack!.interval,
    set: (data, value) => void (def(data, id).attack!.interval = value),
  },
];

export const TUNABLES: Tunable[] = [
  feel("turnMs", "Turn time (ms per half turn)", 0, 600, 10),
  feel("flashMs", "Order flash (ms)", 0, 800, 10),
  feel("groupSpacing", "Group spacing (unit radii)", 2, 6, 0.1),
  feel("keepShape", "Keep shape up to (× gathered size)", 0, 6, 0.1),
  feel("pushStrength", "Push apart strength", 0.05, 1, 0.05),
  ...unit("line", "Line"),
  ...unit("raider", "Raider"),
  ...unit("ranged", "Ranged"),
  ...unit("siege", "Siege"),
];

/** Puts edited data into a running game, in place, so everything already holding it sees the change. */
export function applyData(game: CompiledGame, data: GameData): void {
  Object.assign(game.feel, data.feel);
  for (const d of data.defs) Object.assign(game.defs[d.id]!, compileDef(d));
}

/** Only the numbers that differ from `original`, by path. */
export function changes(original: GameData, edited: GameData): Record<string, number> {
  return Object.fromEntries(
    TUNABLES.filter((t) => t.get(edited) !== t.get(original)).map((t) => [t.path, t.get(edited)]),
  );
}
