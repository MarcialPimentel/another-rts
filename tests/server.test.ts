/**
 * Server integration tests: the real server on a random port with real WebSocket clients
 * (GDD: server integration tests). Timings are shortened so the suite runs in seconds.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GAME } from "../shared/data";
import { decodeSnapshot } from "../shared/protocol";
import WebSocket from "ws";
import { RATE_BURST, startServer, type RunningServer } from "../server/src/server";
import { TestClient } from "./helpers/test_client";

let server: RunningServer;
const clients: TestClient[] = [];

beforeEach(async () => {
  server = await startServer({
    port: 0,
    timings: { countdownMs: 100, forfeitMs: 400, cleanupMs: 2000 },
    allowedOrigins: ["https://marz.gg"],
    maxRooms: 2,
  });
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

async function connect(): Promise<TestClient> {
  const c = await TestClient.connect(server.port);
  clients.push(c);
  return c;
}

/** Two players in a started match. */
async function startMatch() {
  const a = await connect();
  const b = await connect();
  a.send({ t: "create_room" });
  const room = await a.waitFor("room");
  b.send({ t: "join_room", code: room.code.toLowerCase() });
  await b.waitFor("room");
  a.send({ t: "set_ready", ready: true });
  b.send({ t: "set_ready", ready: true });
  const [startA, startB] = await Promise.all([a.waitFor("match_start"), b.waitFor("match_start")]);
  return { a, b, code: room.code, startA, startB };
}

describe("game server", () => {
  it("answers health checks with its build", async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/healthz`);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toMatchObject({ ok: true, build: expect.any(String) });
  });

  it("greets each connection with its build number", async () => {
    const c = await connect();
    expect(await c.waitFor("hello")).toMatchObject({ build: expect.any(String) });
  });

  it("creates a room, lets a second player join by code, and starts the match", async () => {
    const { startA, startB } = await startMatch();
    expect(startA.you).toBe(0);
    expect(startB.you).toBe(1);
    expect(startA.typeIds).toEqual(GAME.typeIds);
  });

  it("reports unknown room codes and malformed messages", async () => {
    const c = await connect();
    c.send({ t: "join_room", code: "QQQQ" });
    expect(await c.waitFor("error")).toMatchObject({ code: "room_not_found" });
    c.clear();
    c.sendRaw("{not json");
    expect(await c.waitFor("error")).toMatchObject({ code: "bad_message" });
  });

  it("applies a player's command; the opponent sees the same world through fog of war", async () => {
    const { a, b } = await startMatch();
    const first = await a.waitFor("snapshot");
    const view = decodeSnapshot(first.s, GAME.typeIds, GAME.researchIds);
    const barracks = view.entities.find((e) => e.owner === 0 && e.type === "barracks")!;

    a.send({ t: "command", seq: 1, cmd: { type: "train", building: barracks.id, unit: "line" } });
    const acked = await a.waitFor("snapshot", (m) => m.s.a === 1);
    const ackedView = decodeSnapshot(acked.s, GAME.typeIds, GAME.researchIds);
    expect(ackedView.entities.find((e) => e.id === barracks.id)!.queue).toEqual(["line"]);
    expect(ackedView.players[0]!.gold).toBeLessThan(150);

    // Same tick for the opponent: same buildings and points in the same places, but not
    // player 1's production queue or gold.
    const sameTick = await b.waitFor("snapshot", (m) => m.s.k === acked.s.k);
    const theirView = decodeSnapshot(sameTick.s, GAME.typeIds, GAME.researchIds);
    const placed = (v: typeof theirView) =>
      v.entities.filter((e) => GAME.defs[e.type]!.kind !== "unit").map((e) => [e.id, e.type, e.owner, e.x, e.y]);
    expect(placed(theirView)).toEqual(placed(ackedView));
    expect(theirView.entities.find((e) => e.id === barracks.id)!.queue).toEqual([]);
    expect(theirView.players[0]!.gold).toBe(0);
    expect(theirView.players[1]!.gold).toBeGreaterThan(0);
  });

  it("never sends a player enemy units they can't see", async () => {
    const { a, b } = await startMatch();
    const first = await a.waitFor("snapshot");
    const view = decodeSnapshot(first.s, GAME.typeIds, GAME.researchIds);
    const barracks = view.entities.find((e) => e.owner === 0 && e.type === "barracks")!;
    a.send({ t: "command", seq: 1, cmd: { type: "train", building: barracks.id, unit: "raider" } });
    // A Raider takes 4 s (80 ticks) to train; wait until player 1 has it.
    const trained = await a.waitFor(
      "snapshot",
      (m) => decodeSnapshot(m.s, GAME.typeIds, GAME.researchIds).entities.some((e) => e.type === "raider"),
      8000,
    );
    const theirs = await b.waitFor("snapshot", (m) => m.s.k >= trained.s.k);
    const theirView = decodeSnapshot(theirs.s, GAME.typeIds, GAME.researchIds);
    expect(theirView.entities.some((e) => e.owner === 0 && GAME.defs[e.type]!.kind === "unit")).toBe(false);
  }, 10000);

  it("ignores commands for the other player's buildings", async () => {
    const { a, b } = await startMatch();
    const first = await a.waitFor("snapshot");
    const view = decodeSnapshot(first.s, GAME.typeIds, GAME.researchIds);
    const theirs = view.entities.find((e) => e.owner === 0 && e.type === "barracks")!;
    b.send({ t: "command", seq: 1, cmd: { type: "train", building: theirs.id, unit: "line" } });
    const later = await b.waitFor("snapshot", (m) => m.s.k > first.s.k + 4);
    const after = decodeSnapshot(later.s, GAME.typeIds, GAME.researchIds);
    expect(after.players[1]!.gold).toBeGreaterThanOrEqual(150);
    // The owner sees its real queue (the opponent's view of it is always hidden by fog).
    const ownerView = await a.waitFor("snapshot", (m) => m.s.k >= later.s.k);
    const owner = decodeSnapshot(ownerView.s, GAME.typeIds, GAME.researchIds);
    expect(owner.entities.find((e) => e.id === theirs.id)!.queue).toEqual([]);
  });

  it("a dropped player forfeits after the grace period", async () => {
    const { a, b } = await startMatch();
    b.close();
    expect(await a.waitFor("opponent_disconnected")).toEqual({
      t: "opponent_disconnected",
      forfeitInMs: 400,
    });
    expect(await a.waitFor("match_end")).toEqual({ t: "match_end", winner: 0, reason: "forfeit" });
    const last = await a.waitFor("snapshot", (m) => m.s.st === 1);
    expect(last.s.w).toBe(0);
  });

  it("leaving mid-match forfeits immediately", async () => {
    const { a, b } = await startMatch();
    await b.waitFor("snapshot");
    const started = performance.now();
    b.send({ t: "leave" });
    expect(await a.waitFor("match_end")).toEqual({ t: "match_end", winner: 0, reason: "forfeit" });
    expect(performance.now() - started).toBeLessThan(300);
    expect(a.inbox.some((m) => m.t === "opponent_disconnected")).toBe(false);
  });

  it("answers pings", async () => {
    const c = await connect();
    c.send({ t: "ping", id: 77 });
    expect(await c.waitFor("pong")).toEqual({ t: "pong", id: 77 });
  });

  it("only lets the game's own page connect", async () => {
    const open = (origin: string) =>
      new Promise<boolean>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${server.port}`, { origin });
        socket.once("open", () => (socket.close(), resolve(true)));
        socket.once("error", () => resolve(false));
      });
    expect(await open("https://marz.gg")).toBe(true);
    expect(await open("https://example.com")).toBe(false);
  });

  it("refuses a room when full, however it is asked, and an empty lobby gives up its place", async () => {
    const [a, b, c] = [await connect(), await connect(), await connect()];
    a.send({ t: "create_room" });
    b.send({ t: "create_room" });
    await Promise.all([a.waitFor("room"), b.waitFor("room")]);
    for (let i = 0; i < 5; i++) a.send({ t: "create_room" });
    a.send({ t: "ping", id: 1 });
    await a.waitFor("pong");
    expect(server.manager.rooms.size).toBe(2);
    c.send({ t: "create_room" });
    expect(await c.waitFor("error")).toMatchObject({ code: "server_full" });
    b.send({ t: "leave" });
    b.send({ t: "ping", id: 2 });
    await b.waitFor("pong");
    c.send({ t: "create_room" });
    await c.waitFor("room");
    expect(server.manager.rooms.size).toBe(2);
  });

  it("drops messages from a flooding connection, then listens again", async () => {
    const c = await connect();
    for (let i = 0; i < RATE_BURST * 5; i++) c.send({ t: "ping", id: i });
    await new Promise((r) => setTimeout(r, 300));
    const answered = c.inbox.filter((m) => m.t === "pong").length;
    expect(answered).toBeGreaterThanOrEqual(RATE_BURST);
    expect(answered).toBeLessThan(RATE_BURST * 2);
    c.send({ t: "ping", id: 9999 });
    await c.waitFor("pong", (m) => m.id === 9999);
  });

  it("counts steps and late steps while a match is on", async () => {
    const health = async () => (await fetch(`http://127.0.0.1:${server.port}/healthz`)).json();
    expect(await health()).toMatchObject({ rooms: 0, players: 0, steps: 0, lateSteps: 0 });
    const { a } = await startMatch();
    await a.waitFor("snapshot");
    const stallUntil = performance.now() + 200;
    while (performance.now() < stallUntil); // the server runs in this process, so this holds it up
    await new Promise((r) => setTimeout(r, 100));
    const after = await health();
    expect(after).toMatchObject({ rooms: 1, players: 2 });
    expect(after.steps).toBeGreaterThan(3);
    expect(after.lateSteps).toBeGreaterThanOrEqual(2);
  });
});
