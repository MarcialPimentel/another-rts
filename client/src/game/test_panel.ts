import { GAME } from "../../../shared/data";
import { GAME_DATA } from "../../../shared/data/game";
import { TUNABLES, applyData, changes } from "../../../shared/data/tuning";
import type { LocalSession } from "./local_session";

const MY_GROUP = ["line", "line", "line", "line", "raider", "raider", "raider", "ranged", "ranged", "ranged"];
const ENEMY_GROUP = ["ranged", "ranged", "ranged", "line", "line", "line"];

/** Edits survive "Start over"; a page reload goes back to the game's own numbers. */
let edited = structuredClone(GAME_DATA);

/** Sliders and spawn buttons for the offline test scene. Only ever changes this page's copy of the numbers. */
export class TestPanel {
  private readonly root = document.createElement("div");

  constructor(
    parent: HTMLElement,
    private readonly session: LocalSession,
    private readonly restart: () => void,
  ) {
    this.root.className = "test-panel";
    parent.append(this.root);
    applyData(GAME, edited);
    this.render();
    this.addMine();
    this.addEnemies();
  }

  /** Online play in the same page must run on the real numbers. */
  dispose(): void {
    applyData(GAME, GAME_DATA);
    this.root.remove();
  }

  private render(): void {
    this.root.replaceChildren();
    const buttons = document.createElement("div");
    buttons.className = "test-buttons";
    const add = (label: string, run: (button: HTMLButtonElement) => void) => {
      const button = document.createElement("button");
      button.textContent = label;
      button.addEventListener("click", () => {
        run(button);
        button.blur(); // keep the game's keys working
      });
      buttons.append(button);
    };
    add("Add my group", () => this.addMine());
    add("Add enemies", () => this.addEnemies());
    add("Clear units", () => this.session.clearUnits());
    add("Start over", () => this.restart());
    add("Reset numbers", () => {
      edited = structuredClone(GAME_DATA);
      applyData(GAME, edited);
      this.render();
    });
    add("Copy changes", (button) => void this.copy(button));
    this.root.append(buttons);

    for (const t of TUNABLES) {
      const row = document.createElement("label");
      const name = document.createElement("span");
      name.textContent = t.label;
      const inputs = ["range", "number"].map((type) => {
        const input = document.createElement("input");
        input.type = type;
        input.min = String(t.min);
        input.max = String(t.max);
        input.step = String(t.step);
        return input;
      });
      const show = (except?: HTMLInputElement) => {
        for (const input of inputs) if (input !== except) input.value = String(t.get(edited));
        row.classList.toggle("changed", t.get(edited) !== t.get(GAME_DATA));
      };
      for (const input of inputs) {
        input.addEventListener("input", () => {
          if (input.value === "") return;
          t.set(edited, Math.min(t.max, Math.max(t.min, Number(input.value))));
          applyData(GAME, edited);
          show(input);
        });
        input.addEventListener("change", () => {
          show();
          input.blur();
        });
      }
      show();
      row.append(name, ...inputs);
      this.root.append(row);
    }
  }

  private async copy(button: HTMLButtonElement): Promise<void> {
    const text = JSON.stringify(changes(GAME_DATA, edited), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      window.prompt("Copy these numbers:", text);
    }
    window.setTimeout(() => (button.textContent = "Copy changes"), 1500);
  }

  private addMine(): void {
    this.session.spawnGroup(0, MY_GROUP, 640, 500);
  }

  private addEnemies(): void {
    this.session.spawnGroup(1, ENEMY_GROUP, 1100, 500);
  }
}
