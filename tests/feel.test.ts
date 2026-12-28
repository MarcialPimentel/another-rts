/** Movement feel: groups, the order response, and the numbers the test scene can change. */
import { describe, expect, it } from "vitest";
import { Effects } from "../client/src/game/effects";
import { GAME, compileGame } from "../shared/data";
import { GAME_DATA } from "../shared/data/game";
import { TUNABLES, applyData, changes } from "../shared/data/tuning";
import { applyCommand } from "../shared/sim/commands";
import { step } from "../shared/sim/step";
import { createWorld, spawnEntity, type Entity } from "../shared/sim/world";
import { worldToView } from "../shared/view";

const goal = (e: Entity) => e.order as { x: number; y: number };

describe("group moves", () => {
  it("a group that is together keeps its shape", () => {
    const w = createWorld();
    const units = [0, 1, 2, 3, 4].map((i) => spawnEntity(w, 0, "line", 800, 440 + i * 30));
    applyCommand(w, 0, { type: "move", units: units.map((u) => u.id), x: 1100, y: 500 });
    units.forEach((u, i) => {
      expect(goal(u).x).toBeCloseTo(1100);
      expect(goal(u).y).toBeCloseTo(440 + i * 30);
    });
  });

  it("a scattered group gathers, each unit on its own side", () => {
    const w = createWorld();
    const units = [100, 300, 500, 700, 900].map((y) => spawnEntity(w, 0, "line", 800, y));
    applyCommand(w, 0, { type: "attack_move", units: units.map((u) => u.id), x: 1300, y: 500 });
    for (const u of units) expect(Math.hypot(goal(u).x - 1300, goal(u).y - 500)).toBeLessThan(40);
    expect(goal(units[0]!).y).toBeLessThan(goal(units[4]!).y);
  });

  it("30 scattered units settle within a second of the last one arriving", () => {
    const w = createWorld();
    const units = Array.from({ length: 30 }, (_, i) =>
      spawnEntity(w, 0, (["line", "raider", "ranged"] as const)[i % 3]!, 700 + (i % 6) * 90, 200 + Math.floor(i / 6) * 140),
    );
    applyCommand(w, 0, { type: "move", units: units.map((u) => u.id), x: 1500, y: 500 });
    let ticks = 0;
    while (units.some((u) => u.order.kind !== "idle") && ticks < 1000) {
      step(w);
      ticks++;
    }
    expect(ticks).toBeLessThan(1000);
    for (let i = 0; i < 20; i++) step(w);
    const before = units.map((u) => ({ x: u.x, y: u.y }));
    for (let i = 0; i < 20; i++) step(w);
    units.forEach((u, i) => expect(Math.hypot(u.x - before[i]!.x, u.y - before[i]!.y)).toBeLessThan(1));
  });
});

describe("order response", () => {
  it("turns and flashes on the order, before the simulation moves the unit", () => {
    const w = createWorld();
    const u = spawnEntity(w, 0, "raider", 1000, 500);
    const view = worldToView(w);
    const fx = new Effects();
    fx.observe(view, GAME, 0);
    fx.observe(view, GAME, 16);
    fx.order([u.id], { x: 500, y: 500 }, 16);
    expect(fx.orderFlash(u.id, 16, GAME.feel.flashMs)).toBe(1);
    fx.observe(view, GAME, 32);
    expect(fx.facing(u.id).x).toBeLessThan(1);
    fx.observe(view, GAME, 32 + GAME.feel.turnMs);
    expect(fx.facing(u.id).x).toBeCloseTo(-1);
    expect(fx.orderFlash(u.id, 16 + GAME.feel.flashMs, GAME.feel.flashMs)).toBe(0);
  });
});

describe("tuning", () => {
  it("every number starts inside its range", () => {
    for (const t of TUNABLES) {
      expect(t.get(GAME_DATA), t.path).toBeGreaterThanOrEqual(t.min);
      expect(t.get(GAME_DATA), t.path).toBeLessThanOrEqual(t.max);
    }
  });

  it("reaches a running game, lists only what changed, and leaves the real numbers alone", () => {
    const game = compileGame(GAME_DATA);
    const raider = game.defs["raider"]!;
    const edited = structuredClone(GAME_DATA);
    TUNABLES.find((t) => t.path === "raider.speed")!.set(edited, 200);
    applyData(game, edited);
    expect(raider.speedPerTick).toBe(10);
    expect(changes(GAME_DATA, edited)).toEqual({ "raider.speed": 200 });
    expect(GAME.defs["raider"]!.speedPerTick).toBe(7);
  });
});
