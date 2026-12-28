/** Units obey fast clicking, and offline movement is drawn smoothly (Marz, 2026-12-28: "slow to obey units"). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FogLayer } from "../client/src/game/fog";
import { LocalSession } from "../client/src/game/local_session";
import { Readout } from "../client/src/game/readout";

const FRAME = 1000 / 60;

describe("offline movement", () => {
  let session: LocalSession;
  const units = () => session.view(performance.now()).entities.filter((e) => e.type === "raider");
  const frame = () => {
    vi.advanceTimersByTime(FRAME);
    return units();
  };

  beforeEach(() => {
    // Only the clock is faked: real timers fire late, so movement on screen must not wait for one.
    vi.useFakeTimers({ now: 0, toFake: ["performance"] });
    vi.stubGlobal("window", globalThis);
    vi.advanceTimersByTime(13); // sessions don't start in step with the 50 ms simulation
    session = new LocalSession();
    session.spawnGroup(0, ["raider"], 1200, 500);
  });
  afterEach(() => {
    session.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("draws a moving unit further along on every single frame", () => {
    for (let i = 0; i < 5; i++) frame(); // it shows up after the first step
    session.send({ type: "move", units: units().map((e) => e.id), x: 2000, y: 500 });
    for (let i = 0; i < 8; i++) frame();
    let last = units()[0]!.x;
    for (let i = 0; i < 90; i++) {
      const x = frame()[0]!.x;
      expect(x - last, `frame ${i}`).toBeGreaterThan(0.5);
      last = x;
    }
  });

  it("obeys the newest of 10 clicks a second, without losing speed", () => {
    for (let i = 0; i < 5; i++) frame();
    let path = 0;
    let at = units()[0]!;
    const { id } = at;
    for (let click = 0; click < 30; click++) {
      const dir = click % 2 ? -1 : 1; // every click is a full reversal
      session.send({ type: "move", units: [id], x: at.x + dir * 300, y: 500 });
      for (let i = 0; i < 6; i++) {
        const next = frame()[0]!;
        path += Math.abs(next.x - at.x);
        // One simulation step plus two frames at most, then it heads for the newest click.
        if (i >= 5) expect((next.x - at.x) * dir, `click ${click}`).toBeGreaterThan(0);
        at = next;
      }
    }
    const straight = 140 * 3; // one order, three seconds
    expect(path).toBeGreaterThan(straight * 0.8);
  });
});

it("paints fog without touching the full-size picture", () => {
  // Blending fog over the whole screen took Firefox 41 ms a frame at 3440 x 1300.
  const sizes: number[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (o, k: string) => o[k] ?? (k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}),
    set: (o, k: string, v) => ((o[k] = v), true),
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => canvas });
  new FogLayer(0.25).paint(3440, 1300, [{ x: 100, y: 100, r: 300 }], 45);
  sizes.push(canvas.width, canvas.height);
  vi.unstubAllGlobals();
  expect(sizes).toEqual([860, 325]);
});

it("the readout reports frame times and click-to-move", () => {
  const r = new Readout();
  r.frame(0, { x: 0, y: 0 });
  r.frame(20, { x: 0, y: 0 });
  r.order({ x: 100, y: 0 }, 20);
  r.frame(40, { x: 0, y: 0 });
  r.frame(100, { x: 5, y: 0 });
  expect(r.text()).toBe("Frame 20 ms, slowest 60\nClick to move 80 ms, slowest 80");
});
