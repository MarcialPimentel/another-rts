# Another RTS — Deploy

_Current as of G4 · Camera and fog of war (2026-10-28)._

## How a merge reaches players

When a pull request is merged into `main`, three things happen on their own:

1. **CI** (`.github/workflows/ci.yml`) runs the typecheck, tests and builds.
2. **Client:** `.github/workflows/deploy-marz.yml` ("Deploy client to marz.gg") builds the web client and uploads it to the website host over SSH, at **https://marz.gg/games/rts/**. It skips with a notice if the hosting secrets aren't set; that counts as a failed deploy.
3. **Server:** Render redeploys the game server (`another-rts-server`) from `main` using `render.yaml`. This isn't a GitHub workflow and takes a few minutes. The free server sleeps after 15 minutes idle, so the first visit after that waits about a minute.

A backup copy of the client is also built on a Render static site (`another-rts-client`, from `render.yaml`). It is only a backup; players use marz.gg.

The page itself is never cached, so players get the new build on reload (`client/public/.htaccess`).

## Checking what's live

Both parts report the commit short hash they were built from, and they should match the latest merge:

- **Server:** open `https://another-rts-server.onrender.com/healthz`; it answers `{"ok":true,"build":"<hash>",...}` (may take a minute to wake).
- **Client:** the title screen at https://marz.gg/games/rts/ shows the build hash.

If they differ, players see a "please refresh" message instead of connecting; one of the two hasn't finished deploying yet.

## One-time setup (already done)

These are done for this game; they only need redoing if hosting changes.

1. **Website upload secrets.** In GitHub: the repo → Settings → Secrets and variables → Actions → New repository secret. The workflow needs `SITEGROUND_HOST`, `SITEGROUND_USER`, `SITEGROUND_SSH_KEY` and `SITEGROUND_PATH` (plus `SITEGROUND_KEY_PASSWORD` if the key has a password). Where to find each value is described at the top of `deploy-marz.yml`. Never put the values themselves in any file.
2. **Render.** In the Render dashboard: New → Blueprint, pick this repo; it creates `another-rts-server` and `another-rts-client` from `render.yaml`, both deploying from `main`.
3. **Server address.** The client finds the server through one setting, `VITE_SERVER_URL`. If the server ever moves, change that one value (in the workflow and `render.yaml`).

## Moving the server to the droplet

Marz, 2026-12-30: "let's first just assume we will put it on the droplet and then determine later on if it will need it's dedicated space." Everything on our side is ready; players stay on Render until step 5. The game page stays at marz.gg/games/rts.

1. **Marz: web address.** SiteGround → Site Tools → Domain → DNS Zone Editor → add an `A` record named `another-rts`, pointing at the droplet (the address is in the private hosting notes).
2. **Marz: two secrets.** GitHub → this repo → Settings → Secrets and variables → Actions → New repository secret: `DROPLET_HOST` and `DROPLET_SSH_KEY`, the same values as the other droplet games. Until both exist, "Deploy server" skips with a notice.
3. **Studio Head: server.** Check headroom, then run `deploy/hub/add-to-hub.sh` once on the droplet. It adds one service and one address, checks both, and puts everything back if a check fails.
4. **Start it:** Actions → Deploy server → Run workflow. `https://another-rts.marz.gg/healthz` should then answer with the build.
5. **Move the players:** a small PR changes `VITE_SERVER_URL` in `deploy-marz.yml` to `wss://another-rts.marz.gg`. Render stays as it is, as a fallback.

After that, every merge to `main` updates the droplet too (`.github/workflows/deploy-server.yml`). **A deploy ends any match in progress**, because matches live in memory; both players see that the connection was lost and can start a new room. A build that never becomes healthy is swapped back for the one before.

**Roll back:** Actions → Deploy server → Run workflow, and give it an older commit from `main`. The page must be on the same build, or players are asked to refresh, so roll the page back too (revert the merge) if the rollback has to last.

**Settings** (on the droplet, in the service's block): `PORT`, `ALLOWED_ORIGINS` (pages allowed to connect; empty means any) and `MAX_ROOMS` (2 for now: a lobby counts as a room, even with one player waiting).

## Does it need its own server?

`/healthz` counts, since the last restart and only while a match is on:

| Number | Meaning |
| --- | --- |
| `steps` | Game steps run (20 a second) |
| `lateSteps` | Steps that started more than 25 ms late |
| `worstStepMs` | The longest single step |

Read it after a few real matches. Under about 2 late steps in 1,000 is fine. Around 10 in 1,000 or more means the game needs changes, or a server of its own.
