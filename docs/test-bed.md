# Another RTS — Test scene

Open **https://marz.gg/games/rts/?test** once a build with it is live. It runs offline in your browser, so nothing you do there reaches online matches.

You start with ten units (blue) and six enemies (red) hidden in the fog to the right. The enemies stand still until they see you. They are for dodging and shooting at, not a real opponent.

## The numbers at the top

- **Frame:** time between pictures. 17 ms is smooth (60 a second); over 25 looks choppy. "Slowest" covers the last 120 frames.
- **Click to move:** from your click until the units are drawn heading there, over the last 20 orders. Around 50 ms is normal.
- **Window:** the size being drawn. Send all three lines when something feels slow.

## Controls

| Control | What it does |
| --- | --- |
| Add my group / Add enemies | Drops another group in the same place, ignoring gold and the unit cap |
| Clear units | Removes every unit |
| Start over | New match with your slider numbers kept |
| Reset numbers | Back to the game's own numbers |
| Copy changes | Copies only the numbers you changed. Paste them to Claude to put them in the game |
| Turn time | How long a unit takes to swing half a circle. Drawing only |
| Order flash | How long the ring swells after an order. Drawing only |
| Group spacing | Gap between units when a scattered group gathers |
| Keep shape up to | How spread out a group can be and still keep its shape. 0 always gathers |
| Push apart strength | How hard overlapping units push each other |
| Speed, range, time between hits | Per unit type |

A changed number turns gold. Reloading the page forgets your changes, so copy them first.

## For Claude

Numbers live in `shared/data/game.ts`; the sliders and their ranges are in `shared/data/tuning.ts`. Pasted changes go into `game.ts` in a PR, with a Decision Log row.

Not built yet: pause, step and slow motion, an animation viewer, jumping to a moment, a balance sim and the balance loop.
