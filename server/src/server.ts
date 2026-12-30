import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { TICK_MS } from "../../shared/sim/constants";
import { BUILD_ID } from "./build";
import { wrapSocket, type Connection } from "./net";
import { DEFAULT_TIMINGS, RoomManager, type RoomTimings } from "./rooms";

export interface ServerOptions {
  port: number;
  timings?: RoomTimings;
  /** Log connections and rooms to stdout. */
  log?: boolean;
  /** Pages allowed to connect. Connections with no Origin (scripts, tests) always are. Empty = any page. */
  allowedOrigins?: string[];
  /** Most rooms at once; creating one more is refused. */
  maxRooms?: number;
}

export interface RunningServer {
  port: number;
  manager: RoomManager;
  close(): Promise<void>;
}

/** Max size of one client message; real messages are far smaller. */
const MAX_PAYLOAD = 16 * 1024;
/** How often dead sockets are detected and dropped. */
const HEARTBEAT_MS = 15_000;
const DEFAULT_MAX_ROOMS = 50;
/** Messages one connection may send: far above the fastest clicking. Anything past it is dropped. */
const RATE_PER_SEC = 60;
export const RATE_BURST = 120;
/** A step that starts this long after it was due counts as late: half a step, enough to see. */
const LATE_MS = TICK_MS / 2;

/**
 * Starts the game server: an HTTP endpoint for health checks and a WebSocket endpoint for players,
 * plus one fixed-rate loop that ticks every room at 20 ticks per second.
 */
export function startServer(options: ServerOptions): Promise<RunningServer> {
  const manager = new RoomManager(options.timings ?? DEFAULT_TIMINGS);
  const log = (...args: unknown[]) => options.log && console.log(new Date().toISOString(), ...args);

  const allowed = new Set(options.allowedOrigins ?? []);
  const maxRooms = options.maxRooms ?? DEFAULT_MAX_ROOMS;
  /** How well the server keeps up, counted since it started and only while a match is on. */
  const load = { steps: 0, lateSteps: 0, worstStepMs: 0 };

  const http: Server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/healthz") {
      // The client calls this cross-origin to wake a sleeping server.
      res.writeHead(200, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({ ok: true, build: BUILD_ID, rooms: manager.rooms.size, players: wss.clients.size, ...load }),
      );
      return;
    }
    if (path === "/") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`Another RTS game server, build ${BUILD_ID}. Connect over WebSocket.`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({
    server: http,
    maxPayload: MAX_PAYLOAD,
    perMessageDeflate: { threshold: 512 },
    verifyClient: ({ origin }: { origin?: string }) => !origin || allowed.size === 0 || allowed.has(origin),
  });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (socket) => {
    alive.set(socket, true);
    socket.on("pong", () => alive.set(socket, true));
    let budget = RATE_BURST;
    let refilled = performance.now();
    /** Takes one message from this connection's budget; false when it is flooding. */
    const spend = (): boolean => {
      const at = performance.now();
      budget = Math.min(RATE_BURST, budget + ((at - refilled) / 1000) * RATE_PER_SEC);
      refilled = at;
      if (budget < 1) return false;
      budget -= 1;
      return true;
    };
    const conn = wrapSocket(socket, {
      onMessage: (c, message) => {
        if (!spend()) return;
        const now = performance.now();
        switch (message.t) {
          case "create_room": {
            manager.leave(c, now);
            if (!manager.makeSpace(maxRooms)) {
              c.send({ t: "error", code: "server_full", message: "The server is full. Try again in a few minutes." });
              log(`conn ${c.id} refused a room: server full`);
              break;
            }
            const room = manager.create(c, now);
            log(`conn ${c.id} created room ${room.code}`);
            break;
          }
          case "join_room": {
            const result = manager.join(c, message.code, now);
            if (result === "room_not_found") {
              c.send({ t: "error", code: "room_not_found", message: `No room with code ${message.code}.` });
            } else if (result === "room_full") {
              c.send({ t: "error", code: "room_full", message: `Room ${message.code} is already full.` });
            } else {
              log(`conn ${c.id} joined room ${result.code}`);
            }
            break;
          }
          case "command":
            manager.roomFor(c)?.queueCommand(c, message.seq, message.cmd);
            break;
          case "ping":
            c.send({ t: "pong", id: message.id });
            break;
          case "set_color":
            manager.roomFor(c)?.setColor(c, message.color, now);
            break;
          case "set_ready":
            manager.roomFor(c)?.setReady(c, message.ready, now);
            break;
          case "leave":
            manager.leave(c, now, true);
            break;
        }
      },
      onBadMessage: (c) => {
        if (spend()) c.send({ t: "error", code: "bad_message", message: "Malformed message." });
      },
      onClose: (c: Connection) => {
        manager.leave(c, performance.now());
        log(`conn ${c.id} closed`);
      },
    });
    conn.send({ t: "hello", build: BUILD_ID });
    log(`conn ${conn.id} connected`);
  });

  // Fixed-rate loop: run exactly one room tick per 50 ms of real time, catching up if late.
  let last = performance.now();
  const loop = setInterval(() => {
    const now = performance.now();
    const playing = [...manager.rooms.values()].some((r) => r.phase === "playing");
    const stalled = now - last > 1000;
    if (stalled) last = now - TICK_MS; // after a long stall, don't fast-forward
    while (now - last >= TICK_MS) {
      last += TICK_MS;
      const started = performance.now();
      manager.tick(last);
      if (!playing) continue;
      load.steps++;
      if (stalled || started - last > LATE_MS) load.lateSteps++;
      load.worstStepMs = Math.max(load.worstStepMs, Math.round(performance.now() - started));
    }
  }, TICK_MS / 5);

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (alive.get(socket) === false) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, HEARTBEAT_MS);

  return new Promise((resolve) => {
    http.listen(options.port, () => {
      const port = (http.address() as AddressInfo).port;
      resolve({
        port,
        manager,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(loop);
            clearInterval(heartbeat);
            for (const socket of wss.clients) socket.terminate();
            wss.close(() => http.close(() => done()));
          }),
      });
    });
  });
}
