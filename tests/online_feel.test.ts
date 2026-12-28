/** Online, your own units obey about as fast as offline, and the server's corrections don't show. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection as ClientConnection } from "../client/src/net/connection";
import { OnlineSession } from "../client/src/net/online_session";
import type { Connection as ServerConnection } from "../server/src/net";
import { Room } from "../server/src/rooms";
import { GAME } from "../shared/data";
import type { ClientMessage, ServerMessage } from "../shared/protocol";
import type { Command } from "../shared/sim/commands";
import { TICK_MS } from "../shared/sim/constants";
import { spawnEntity } from "../shared/sim/world";

const FRAME = 1000 / 60;
const RAIDER = 140; // px per second

/** A real room and a real client session, joined by a line with delay and jitter that keeps order. */
class Match {
  now = 0;
  readonly room = new Room("TEST", { countdownMs: 0, forfeitMs: 1e9, cleanupMs: 1e9 });
  readonly session: OnlineSession;
  private readonly line: { at: number; run: () => void }[] = [];
  private readonly lastAt = { up: 0, down: 0 };
  private nextTick = 0;
  private seed = 7;
  serverPaused = false;

  constructor(private readonly ping: number, private readonly jitter: number) {
    const me = this.player(0, (m) => this.later("down", () => this.session?.handle(m)));
    const them = this.player(1, () => {});
    this.room.join(me, 0);
    this.room.join(them, 0);
    this.room.setReady(me, true, 0);
    this.room.setReady(them, true, 0);
    const conn = {
      send: (m: ClientMessage) =>
        this.later("up", () => {
          if (m.t === "command") this.room.queueCommand(me, m.seq, m.cmd);
          if (m.t === "ping") this.later("down", () => this.session.handle({ t: "pong", id: m.id }));
        }),
    };
    this.session = new OnlineSession(conn as unknown as ClientConnection, 0, GAME.typeIds, [0, 1], "TEST");
  }

  private player(id: number, send: (m: ServerMessage) => void): ServerConnection {
    return { id, send, sendRaw: (text: string) => send(JSON.parse(text)) } as unknown as ServerConnection;
  }

  private later(way: "up" | "down", run: () => void): void {
    this.seed = (this.seed * 48271) % 2147483647;
    const at = this.now + this.ping / 2 + (this.seed / 2147483647) * (this.jitter / 2);
    this.lastAt[way] = Math.max(this.lastAt[way], at);
    this.line.push({ at: this.lastAt[way], run });
  }

  /** One millisecond at a time, so messages land between frames as they really do. */
  run(ms: number): void {
    for (const end = this.now + ms; this.now < end; ) {
      this.now++;
      vi.advanceTimersByTime(1);
      if (this.now >= this.nextTick) {
        if (!this.serverPaused) this.room.tick(this.now);
        this.nextTick += TICK_MS;
      }
      for (const m of this.line.filter((l) => l.at <= this.now)) {
        this.line.splice(this.line.indexOf(m), 1);
        m.run();
      }
    }
  }

  spawn(types: string[]): number[] {
    return types.map(
      (type, i) => spawnEntity(this.room.world!, 0, type, 900 + Math.floor(i / 6) * 30, 400 + (i % 6) * 30).id,
    );
  }

  drawn(ids: number[]): Map<number, { x: number; y: number }> {
    const view = this.session.view(performance.now())!;
    return new Map(view.entities.filter((e) => ids.includes(e.id)).map((e) => [e.id, { x: e.x, y: e.y }]));
  }

  /** Runs one drawn frame and returns how far each unit moved in it. */
  frame(ids: number[]): { dx: number; dy: number }[] {
    const before = this.drawn(ids);
    this.run(this.now % 50 === 0 ? 16 : 17);
    return [...this.drawn(ids)].map(([id, p]) => ({ dx: p.x - before.get(id)!.x, dy: p.y - before.get(id)!.y }));
  }

  send(command: Command): void {
    this.session.send(command);
  }
}

describe("online movement", () => {
  let match: Match;
  const start = (ping: number, jitter: number, types: string[]) => {
    match = new Match(ping, jitter);
    match.run(100);
    const ids = match.spawn(types);
    match.run(5000); // the clock and ping settle
    return ids;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 0, toFake: ["performance", "setInterval", "clearInterval"] });
    vi.stubGlobal("window", globalThis);
  });
  afterEach(() => {
    match.session.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  for (const [ping, jitter] of [[0, 0], [50, 10], [100, 20], [150, 30]] as const) {
    it(`obeys the newest click within 80 ms at ${ping} ms of ping, without visible jumps`, () => {
      const [id] = start(ping, jitter, ["raider"]);
      let worstJump = 0;
      let slowest = 0;
      let slowestPace = Infinity;
      for (let click = 0; click < 40; click++) {
        const dir = click % 2 ? -1 : 1; // every click is a full reversal
        match.send({ type: "move", units: [id!], x: 900 + dir * 400, y: 400 });
        let obeyed = Infinity;
        for (let f = 1; f <= 8; f++) {
          const { dx, dy } = match.frame([id!])[0]!;
          if (obeyed < Infinity) slowestPace = Math.min(slowestPace, dx * dir);
          else if (dx * dir > 0.5) obeyed = f * FRAME;
          worstJump = Math.max(worstJump, Math.hypot(dx, dy) - (RAIDER * 17) / 1000);
        }
        slowest = Math.max(slowest, obeyed);
      }
      expect(slowest).toBeLessThan(80);
      expect(worstJump).toBeLessThan(1.5);
      expect(slowestPace).toBeGreaterThan(0); // never slides back once it has turned
    });
  }

  it("ends up exactly where the server says, with a group and a bad connection", () => {
    const ids = start(150, 30, Array.from({ length: 30 }, (_, i) => ["line", "raider", "ranged"][i % 3]!));
    for (let click = 0; click < 20; click++) {
      match.send({ type: "move", units: ids, x: click % 2 ? 700 : 1100, y: 500 });
      match.run(130);
    }
    match.send({ type: "stop", units: ids });
    match.run(3000);
    for (const [id, p] of match.drawn(ids)) {
      const real = match.room.world!.entities[id]!;
      expect(Math.hypot(p.x - real.x, p.y - real.y)).toBeLessThan(0.2);
    }
  });

  it("stays smooth in a crowded fight on a bad connection", () => {
    const army = Array.from({ length: 30 }, (_, i) => ["line", "raider", "ranged"][i % 3]!);
    const ids = start(150, 30, army);
    const world = match.room.world!;
    army.forEach((type, i) => spawnEntity(world, 1, type, 1250 + Math.floor(i / 6) * 30, 400 + (i % 6) * 30));
    let worst = 0;
    for (let click = 0; click < 24; click++) {
      // Dive in, pull back, dive again.
      const type = click % 3 === 2 ? "move" : "attack_move";
      match.send({ type, units: ids, x: type === "move" ? 1000 : 1350, y: 480 });
      for (let f = 0; f < 15; f++) {
        const alive = ids.filter((id) => world.entities[id] && match.drawn([id]).has(id));
        for (const { dx, dy } of match.frame(alive)) worst = Math.max(worst, Math.hypot(dx, dy));
      }
    }
    expect(ids.filter((id) => !world.entities[id]).length).toBeGreaterThan(0); // it was a real fight
    expect(worst).toBeLessThan(10);
  });

  it("waits when the server goes quiet instead of walking on, then carries on without a jump", () => {
    const [id] = start(50, 0, ["raider"]);
    match.send({ type: "move", units: [id!], x: 2200, y: 400 });
    match.run(500);
    match.serverPaused = true;
    match.run(1500);
    expect(match.frame([id!])[0]!.dx).toBe(0);
    match.serverPaused = false;
    let furthest = 0;
    for (let f = 0; f < 120; f++) furthest = Math.max(furthest, Math.abs(match.frame([id!])[0]!.dx));
    expect(furthest).toBeLessThan(5);
  });

  it("never tells a player what the other side's units are doing", () => {
    start(0, 0, ["raider"]);
    const world = match.room.world!;
    const enemy = spawnEntity(world, 1, "raider", 950, 430);
    enemy.order = { kind: "move", x: 2000, y: 500 };
    const seen: ServerMessage[] = [];
    const handle = match.session.handle.bind(match.session);
    match.session.handle = (m) => (seen.push(m), handle(m));
    match.run(200);
    const last = seen.filter((m) => m.t === "snapshot").at(-1)!;
    expect(last.t === "snapshot" && last.s.e.some((e) => e[0] === enemy.id)).toBe(true);
    expect(last.t === "snapshot" && last.s.o.some((o) => o[0] === enemy.id)).toBe(false);
  });
});
