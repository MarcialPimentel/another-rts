import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Camera } from "../client/src/game/camera";
import { Input } from "../client/src/game/input";
import type { Session } from "../client/src/game/session";
import { GAME } from "../shared/data";

const event = (type: string, props = {}) => Object.assign(new Event(type, { cancelable: true }), props);

describe("Mouse input", () => {
  let win: EventTarget;
  let canvas: EventTarget;
  let input: Input;

  beforeEach(() => {
    win = new EventTarget();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", new EventTarget());
    canvas = Object.assign(new EventTarget(), {
      clientWidth: 800,
      clientHeight: 600,
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    });
    const session = { localPlayer: 0, send: () => {} } as unknown as Session;
    input = new Input(canvas as HTMLCanvasElement, {} as Camera, session, GAME, { onCommand: () => {} });
  });
  afterEach(() => {
    input.dispose();
    vi.unstubAllGlobals();
  });

  it("never lets the browser drag the page", () => {
    const drag = event("dragstart");
    win.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
  });

  it("doesn't select the page on Ctrl+A", () => {
    vi.stubGlobal("HTMLInputElement", class {});
    const key = event("keydown", { key: "a", ctrlKey: true });
    win.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
  });

  it("drops the selection box when the mouse release was lost", () => {
    canvas.dispatchEvent(event("mousedown", { button: 0, clientX: 100, clientY: 100 }));
    win.dispatchEvent(event("mousemove", { buttons: 1, clientX: 200, clientY: 200 }));
    expect(input.dragBox).not.toBeNull();
    win.dispatchEvent(event("mousemove", { buttons: 0, clientX: 300, clientY: 300 }));
    expect(input.dragBox).toBeNull();
  });
});
