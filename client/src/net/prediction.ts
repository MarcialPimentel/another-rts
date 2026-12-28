import { GAME, type CompiledGame } from "../../../shared/data";
import { decodeOrders, type EncodedSnapshot } from "../../../shared/protocol";
import { applyCommand, type Command } from "../../../shared/sim/commands";
import { TICK_MS } from "../../../shared/sim/constants";
import { movement } from "../../../shared/sim/systems/movement";
import { targeting } from "../../../shared/sim/systems/targeting";
import type { Vec, World } from "../../../shared/sim/world";
import type { ViewState } from "../../../shared/view";

/** Corrections from the server are eased in: about two thirds of one is gone after this long. */
const EASE_MS = 200;
/** shortcut: never guesses more ticks ahead than this; raise it if pings over 700 ms ever matter. */
const MAX_AHEAD = 20;

type Positions = Map<number, Vec>;

/**
 * Moves the local player's own units the moment they're ordered to, ahead of the server.
 * Every snapshot is the truth: the guess restarts from it, replays the orders the server hasn't
 * applied yet with the shared movement rules, and any difference is eased away. Drawing only:
 * enemies, damage and deaths always wait for the server.
 */
export class Prediction {
  /** Orders the server hasn't confirmed, with the tick we expect each to be applied in. */
  private pending: { seq: number; command: Command; tick: number }[] = [];
  private world: World | null = null;
  /** Own units' positions for consecutive ticks starting at `first`; `world` is at the last one. */
  private trail: Positions[] = [];
  private first = 0;
  /** Tick of the newest snapshot. */
  private newest = 0;
  /** What is drawn minus what is predicted, per unit, shrinking to nothing. */
  private readonly errors: Positions = new Map();
  private readonly shown: Positions = new Map();
  private easedAt = 0;

  constructor(
    private readonly player: number,
    private readonly game: CompiledGame = GAME,
  ) {}

  /** An order was sent to the server. */
  order(seq: number, command: Command): void {
    if (!("units" in command) || !this.world) return;
    this.pending.push({ seq, command, tick: this.world.tick });
  }

  /**
   * Restarts from a new snapshot. `before` and `after` are the moments being drawn (see `sample`)
   * by the clock as it was and as it is now that this snapshot has arrived.
   */
  push(view: ViewState, s: EncodedSnapshot, before: number, after: number): void {
    const old = this.trail.length > 0 ? this.at(before) : null;
    const last = this.trail[this.newest - this.first];
    this.pending = this.pending.filter((p) => p.seq > s.a);
    this.world = this.toWorld(view, s);
    const here = this.positions();
    // Keep the previous snapshot too: on a fast connection the moment drawn is just before this one.
    this.trail = last && this.newest === view.tick - 1 ? [last, here] : [here];
    this.first = view.tick - this.trail.length + 1;
    this.newest = view.tick;
    if (!old) return;
    for (const [id, now] of this.at(after)) {
      const was = old.get(id);
      const error = this.errors.get(id);
      if (was) this.errors.set(id, { x: was.x - now.x + (error?.x ?? 0), y: was.y - now.y + (error?.y ?? 0) });
    }
  }

  /** `view` with own units where they'll be at `tick`, which may lie between two ticks. */
  sample(view: ViewState, tick: number, nowMs: number): ViewState {
    if (!this.world) return view;
    const keep = Math.exp(-Math.max(0, nowMs - this.easedAt) / EASE_MS);
    this.easedAt = Math.max(this.easedAt, nowMs);
    const guess = this.at(tick);
    for (const [id, p] of guess) {
      const e = this.errors.get(id) ?? { x: 0, y: 0 };
      e.x *= keep;
      e.y *= keep;
      this.shown.set(id, { x: p.x + e.x, y: p.y + e.y });
    }
    return {
      ...view,
      // A unit the server has just removed stays where it was drawn until the view catches up.
      entities: view.entities.map((e) => (this.shown.has(e.id) ? { ...e, ...this.shown.get(e.id)! } : e)),
    };
  }

  private at(tick: number): Positions {
    const t = Math.max(this.first, Math.min(tick, this.newest + MAX_AHEAD));
    const i = Math.floor(t) - this.first;
    while (this.trail.length < i + 2) this.step();
    const a = this.trail[i]!;
    const b = this.trail[i + 1]!;
    const f = t - Math.floor(t);
    return new Map([...a].map(([id, p]) => {
      const q = b.get(id) ?? p;
      return [id, { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f }];
    }));
  }

  /** One tick of the shared rules that move units. Enemies stand still: their orders are unknown. */
  private step(): void {
    const world = this.world!;
    for (const p of this.pending) {
      p.tick = Math.max(p.tick, this.newest); // the server hadn't applied it by then after all
      if (p.tick === world.tick) applyCommand(world, this.player, p.command, this.game);
    }
    if (world.status === "playing") {
      targeting(world, this.game);
      for (const e of Object.values(world.entities)) if (e.owner !== this.player) e.target = null;
      movement(world, this.game);
    }
    world.tick++;
    this.trail.push(this.positions());
  }

  private positions(): Positions {
    const own = Object.values(this.world!.entities).filter(
      (e) => e.owner === this.player && this.game.defs[e.type]?.kind === "unit",
    );
    return new Map(own.map((e) => [e.id, { x: e.x, y: e.y }]));
  }

  private toWorld(view: ViewState, s: EncodedSnapshot): World {
    const orders = decodeOrders(s);
    return {
      tick: view.tick,
      nextId: 0,
      players: view.players.map((p) => ({ ...p, researching: null, researchProgress: 0 })),
      entities: Object.fromEntries(
        view.entities.map((e) => [
          e.id,
          { ...e, order: orders.get(e.id) ?? { kind: "idle" }, cooldown: 0, captureBy: -1, captureProgress: 0 },
        ]),
      ),
      status: view.status,
      winner: view.winner,
      endReason: view.endReason,
      recentDeaths: [],
    };
  }
}
