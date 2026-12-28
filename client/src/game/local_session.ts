import { GAME } from "../../../shared/data";
import type { Command, PlayerCommand } from "../../../shared/sim/commands";
import { TICK_MS } from "../../../shared/sim/constants";
import { step } from "../../../shared/sim/step";
import { PlayerVision } from "../../../shared/sim/vision";
import { formationOffset } from "../../../shared/sim/geometry";
import { createWorld, entityList, spawnEntity, type World } from "../../../shared/sim/world";
import { interpolateView, worldToView, type ViewState } from "../../../shared/view";
import { DEFAULT_COLORS } from "../../../shared/lobby";
import type { Session } from "./session";

/**
 * Offline sandbox: runs the real simulation in the browser at 20 ticks per second.
 * Commands still go through the same validate/apply path the server uses, and the view goes
 * through the same fog of war filter, for whichever player is being controlled.
 */
export class LocalSession implements Session {
  localPlayer = 0;
  readonly colors = DEFAULT_COLORS;
  private world: World = createWorld(GAME);
  private queue: PlayerCommand[] = [];
  private readonly visions = this.world.players.map((p) => new PlayerVision(p.id));
  private prev: ViewState;
  private current: ViewState;
  private lastStepAt = performance.now();
  private timer: number;

  constructor() {
    this.prev = this.seen();
    this.current = this.prev;
    this.timer = window.setInterval(() => this.advance(), TICK_MS / 2);
  }

  send(command: Command): void {
    this.queue.push({ player: this.localPlayer, command });
  }

  view(nowMs: number): ViewState {
    return interpolateView(this.prev, this.current, (nowMs - this.lastStepAt) / TICK_MS);
  }

  pendingTrains(buildingId: number): number {
    return this.queue.filter(
      (c) => c.command.type === "train" && c.command.building === buildingId,
    ).length;
  }

  status(): string {
    return `Sandbox · controlling Player ${this.localPlayer + 1} · Tab to switch`;
  }

  switchPlayer(): void {
    this.localPlayer = (this.localPlayer + 1) % this.world.players.length;
    this.prev = this.current = this.seen();
  }

  /** Test scene: adds units in rings around a point, ignoring gold and the unit cap. */
  spawnGroup(owner: number, types: readonly string[], x: number, y: number): void {
    types.forEach((type, slot) => {
      const { dx, dy } = formationOffset(slot, 34);
      spawnEntity(this.world, owner, type, x + dx, y + dy, GAME);
    });
  }

  /** Test scene: removes every unit. */
  clearUnits(): void {
    for (const e of entityList(this.world)) if (GAME.defs[e.type]!.kind === "unit") delete this.world.entities[e.id];
  }

  dispose(): void {
    window.clearInterval(this.timer);
  }

  /** The world as the controlled player sees it. Every player's vision runs, to keep its memory. */
  private seen(): ViewState {
    const views = this.visions.map((v) => v.apply(this.world, GAME));
    return worldToView(views[this.localPlayer]!);
  }

  /** Runs as many fixed ticks as real time requires (catching up after tab throttling, capped). */
  private advance(): void {
    const now = performance.now();
    let steps = 0;
    while (now - this.lastStepAt >= TICK_MS && steps < 10) {
      this.prev = this.current;
      step(this.world, this.queue.splice(0), GAME);
      this.current = this.seen();
      this.lastStepAt += TICK_MS;
      steps++;
    }
    if (now - this.lastStepAt > TICK_MS * 10) this.lastStepAt = now;
  }
}
