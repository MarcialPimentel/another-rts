import type { VisionCircle } from "../../../shared/sim/vision";

/** Fog colour: a see-through dark grey, which dims the map and drains its colour in one layer. */
const FOG = "rgba(9, 10, 9, 0.5)";

/**
 * Fog of war look (GDD: Camera and fog of war): outside your vision the map is dimmed and muted,
 * with soft edges, and nothing is fully hidden. It's painted on a small canvas that the page lays
 * over the map, stretched to fit (which softens it further). Never blend it into the full-size
 * map canvas: Firefox does that without the graphics card, at 41 ms a frame on a wide screen.
 * What's hidden was already left out of the snapshot by the server; this only shows where your
 * sight ends.
 */
export class FogLayer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  /** `resolution` is fog pixels per screen pixel (lower is cheaper and softer). */
  constructor(private readonly resolution: number) {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d")!;
  }

  /**
   * Paints fog for an area `width` × `height` everywhere outside the circles, which are already
   * in those units. `feather` is the soft edge width.
   */
  paint(width: number, height: number, circles: readonly VisionCircle[], feather: number): void {
    const k = this.resolution;
    const w = Math.max(1, Math.ceil(width * k));
    const h = Math.max(1, Math.ceil(height * k));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const m = this.ctx;
    m.globalCompositeOperation = "source-over";
    m.clearRect(0, 0, w, h);
    m.fillStyle = FOG;
    m.fillRect(0, 0, w, h);

    // Cut a soft-edged hole for each vision circle.
    m.globalCompositeOperation = "destination-out";
    for (const c of circles) {
      const r = c.r * k;
      if (r <= 0) continue;
      const x = c.x * k;
      const y = c.y * k;
      const inner = Math.max(0, r - feather * k);
      const g = m.createRadialGradient(x, y, inner, x, y, r);
      g.addColorStop(0, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      m.fillStyle = g;
      m.beginPath();
      m.arc(x, y, r, 0, Math.PI * 2);
      m.fill();
    }
  }
}
