import { GAME } from "../../../shared/data";
import type { ViewState } from "../../../shared/view";
import { Camera } from "./camera";
import { Effects } from "./effects";
import { Feedback } from "./feedback";
import { FogLayer } from "./fog";
import { visionCircles } from "../../../shared/sim/vision";
import { Hud } from "./hud";
import { Input, type FeedbackKind } from "./input";
import { Minimap } from "./minimap";
import { drawRaidWarnings, renderWorld } from "./render";
import type { Session } from "./session";

export interface EndAction {
  label: string;
  run(): void;
}

export interface GameScreenOptions {
  /** Buttons shown on the victory/defeat screen. */
  endActions: EndAction[];
}

const HUD_TOP = 40;
const HUD_BOTTOM = 96;
/** Width of the soft edge of vision, in world pixels. */
const FOG_FEATHER = 45;

/** The in-match screen: canvas, camera, input, HUD and the end-of-match overlay. */
export class GameScreen {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly camera = new Camera(GAME);
  private readonly feedback = new Feedback();
  private readonly effects = new Effects();
  /** Quarter-resolution mask: cheap, and the upscale softens the edges. */
  private readonly fog = new FogLayer(0.25);
  /** Above the fog: click markers and raid warnings, which stay bright. */
  private readonly marks = document.createElement("canvas");
  private readonly marksCtx = this.marks.getContext("2d")!;
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly minimap: Minimap;
  private readonly endOverlay: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private frame = 0;
  private lastFrameAt = performance.now();
  private flippedFor = -1;
  private ended = false;

  constructor(
    container: HTMLElement,
    private readonly session: Session,
    private readonly options: GameScreenOptions,
  ) {
    this.root = document.createElement("div");
    this.root.className = "game";
    this.canvas = document.createElement("canvas");
    this.fog.canvas.className = this.marks.className = "layer";
    this.root.append(this.canvas, this.fog.canvas, this.marks);
    container.append(this.root);
    this.ctx = this.canvas.getContext("2d")!;

    this.input = new Input(this.canvas, this.camera, session, GAME, {
      onCommand: (kind: FeedbackKind, at) => {
        this.feedback.onCommand(kind, at);
        if (kind === "move" || kind === "attack" || kind === "stop") {
          this.effects.order(this.input.selectedUnits(), at, performance.now());
        }
      },
    });
    this.hud = new Hud(this.root, GAME, session, this.input);
    this.minimap = new Minimap(this.hud.bottom, GAME, this.camera, this.input);

    this.banner = document.createElement("div");
    this.banner.className = "banner hidden";
    this.endOverlay = document.createElement("div");
    this.endOverlay.className = "overlay hidden";
    this.root.append(this.banner, this.endOverlay);

    window.addEventListener("resize", this.resize);
    this.resize();

    // Read-only hook for automated browser tests (screenshots, scripted clicks).
    (window as unknown as { __rts: unknown }).__rts = {
      toScreen: (x: number, y: number) => this.camera.toScreen(x, y),
      camera: () => ({ x: this.camera.x, y: this.camera.y, scale: this.camera.scale }),
      view: () => this.session.view(performance.now()),
      localPlayer: () => this.session.localPlayer,
      effects: () => this.effects.stats(),
    };
    this.frame = requestAnimationFrame(this.loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    window.removeEventListener("resize", this.resize);
    this.input.dispose();
    this.minimap.dispose();
    this.session.dispose();
    this.root.remove();
  }

  private readonly resize = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = this.marks.width = Math.round(w * dpr);
    this.canvas.height = this.marks.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.marksCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.camera.resize(w, h, HUD_BOTTOM, HUD_TOP);
  };

  private readonly loop = (now: number): void => {
    const dt = Math.min(0.1, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    const view = this.session.view(now);
    if (view) this.draw(view, now, dt);
    this.frame = requestAnimationFrame(this.loop);
  };

  private draw(view: ViewState, now: number, dt: number): void {
    this.input.update(view);
    // Mirror the map for player 2 so the local base is always on the left.
    if (this.flippedFor !== this.session.localPlayer) {
      this.flippedFor = this.session.localPlayer;
      this.camera.flipped = this.session.localPlayer % 2 === 1;
      this.input.focusHome();
    }

    this.camera.update(dt, this.input.keyPan, this.input.mouse, window.innerWidth);

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
    this.effects.observe(view, GAME, now);
    renderWorld(ctx, view, this.camera, GAME, {
      localPlayer: this.session.localPlayer,
      colors: this.session.colors,
      selection: this.input.selection,
      dragBox: this.input.dragBox,
      effects: this.effects,
      now,
    });
    this.effects.draw(ctx, this.camera, this.session.colors, now);
    this.fog.canvas.style.visibility = view.status === "playing" ? "" : "hidden";
    if (view.status === "playing") this.paintFog(view);
    this.marksCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    drawRaidWarnings(this.marksCtx, view, this.camera, GAME, this.session.localPlayer, this.session.colors, now);
    this.feedback.draw(this.marksCtx, this.camera, now);
    this.canvas.style.cursor = this.input.attackMoveArmed ? "crosshair" : "default";
    this.hud.update(view);
    this.minimap.draw(view, this.session.colors, this.session.localPlayer, now);

    const alert = this.session.alert?.() ?? null;
    if (alert) {
      if (this.banner.textContent !== alert) this.banner.textContent = alert;
      this.banner.classList.remove("hidden");
    } else {
      this.banner.classList.add("hidden");
    }

    if (view.status === "ended" && !this.ended) {
      this.ended = true;
      this.showEnd(view);
    } else if (view.status === "playing" && this.ended) {
      this.ended = false;
      this.endOverlay.classList.add("hidden");
    }
  }

  /** Dims everything outside the local player's sight (the server already hid enemy units there). */
  private paintFog(view: ViewState): void {
    const scale = this.camera.scale;
    const circles = visionCircles(view.entities, this.session.localPlayer, GAME).map((c) => {
      const p = this.camera.toScreen(c.x, c.y);
      return { x: p.x, y: p.y, r: c.r * scale };
    });
    this.fog.paint(window.innerWidth, window.innerHeight, circles, FOG_FEATHER * scale);
  }

  /** A status line under the result buttons (e.g. rematch status). */
  setEndNote(text: string): void {
    const note = this.endOverlay.querySelector(".note");
    if (note) note.textContent = text;
  }

  private showEnd(view: ViewState): void {
    const won = view.winner === this.session.localPlayer;
    const title = view.winner === null ? "Draw" : won ? "Victory" : "Defeat";
    const reason =
      view.endReason === "forfeit"
        ? won
          ? "Your opponent left the match."
          : "You left the match."
        : view.endReason === "headquarters_destroyed"
          ? won
            ? "You destroyed the enemy HQ."
            : "Your HQ was destroyed."
          : "";
    this.endOverlay.innerHTML = `<div class="card"><h2 class="${won ? "win" : "lose"}">${title}</h2><p>${reason}</p><div class="actions"></div><p class="note"></p></div>`;
    const actions = this.endOverlay.querySelector(".actions")!;
    for (const a of this.options.endActions) {
      const b = document.createElement("button");
      b.textContent = a.label;
      b.addEventListener("click", () => a.run());
      actions.append(b);
    }
    this.endOverlay.classList.remove("hidden");
  }
}
