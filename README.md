<div align="center">

<img src="web/public/favicon.svg" width="72" alt="" />

# Lorescope

**A self-hosted web UI for [Lore](https://github.com/EpicGames/lore), Epic's open source version control.**
Browse repositories, review branches and see what actually changed in your game assets: Blueprints, textures and meshes, right in the browser.

[![CI](https://github.com/Momik-jpg/lorescope/actions/workflows/ci.yml/badge.svg)](https://github.com/Momik-jpg/lorescope/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Momik-jpg/lorescope?color=f5b942)](https://github.com/Momik-jpg/lorescope/releases)
[![License: Project license](https://img.shields.io/badge/License-Project-lightgrey.svg)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-%E2%89%A522-3c873a)
![Lore 0.15](https://img.shields.io/badge/Lore-0.15-f5b942)
![Unreal Engine 4.8 to 5.7](https://img.shields.io/badge/Unreal_Engine-4.8_to_5.7-313131)

<p>
  <a href="#try-it-in-one-minute"><b>Try the demo</b></a> ·
  <a href="#connect-your-lore-server"><b>Connect your server</b></a> ·
  <a href="docs/media/lorescope-demo.mp4"><b>Watch the video (MP4)</b></a> ·
  <a href="#faq"><b>FAQ</b></a>
</p>

<img src="docs/media/lorescope-demo.gif" alt="Walkthrough: browsing files, opening a Blueprint, reviewing a branch with mesh, texture and code diffs, pinning comments and approving" width="860" />

<sub>80 seconds, no sound: browse, open a Blueprint, review a branch, compare a mesh and a texture, comment and approve.</sub>

</div>

## Why

Lore handles huge binary projects well, but reviewing a change in one still means syncing it and opening every file in the editor. A pull request on GitHub shows you `Binary file changed`. That is useless for a team where most changes are art.

Lorescope sits next to your Lore server and gives the team one place to look at changes before they land:

- **Blueprint diffs without opening Unreal.** Lorescope reads `.uasset` and `.umap` headers directly. It shows the parent class, graphs and node counts, functions and components, and what changed between two versions.
- **See every asset, not just its name.** The editor saves a rendered thumbnail inside most `.uasset` files. Lorescope shows it for meshes, materials, textures, Blueprints and animations, and compares old and new thumbnails in reviews with the same tools as images.
- **Texture review.** Compare images side by side, with a swipe slider, as onion skin or as a pixel difference. Pin comments to a spot on the image.
- **Mesh review.** Two synced 3D viewports for glTF, GLB, FBX, OBJ and STL, with vertex, triangle and bounds deltas.
- **Code review.** Syntax-highlighted diffs with line comments.
- **Review conversation like you know it.** Markdown comments that can be edited, deleted and resolved, a timeline of approvals and status changes, **Viewed** checkboxes per file, and a clear note when an approval was given for an older revision of the branch.
- **Notifications.** Review events go to Slack, Discord or any webhook.
- **Fast to get around.** Press <kbd>t</kbd> to jump to any file by typing part of its name, switch folders to a thumbnail view like the Content Browser, and use the light or dark theme.
- **Reviews for branches.** Open a review from one branch into another, discuss it, approve or request changes.
- **Self-hosted, small.** One Node process plus the `lore` CLI. Review data lives in a single SQLite file.

| Blueprint diff | Texture difference | Mesh compare |
| --- | --- | --- |
| <img src="docs/screenshots/blueprint-diff.png" alt="Blueprint diff" /> | <img src="docs/screenshots/texture-difference.png" alt="Texture difference view" /> | <img src="docs/screenshots/mesh-compare.png" alt="Mesh comparison" /> |

| Blueprint file view | Texture swipe with a pinned comment | Line comments on code |
| --- | --- | --- |
| <img src="docs/screenshots/blueprint-file.png" alt="Blueprint file" /> | <img src="docs/screenshots/texture-swipe.png" alt="Texture swipe" /> | <img src="docs/screenshots/code-comment.png" alt="Code comment" /> |

| Go to file (<kbd>t</kbd>) | Light theme with the editor thumbnail | Review overview |
| --- | --- | --- |
| <img src="docs/screenshots/go-to-file.png" alt="Go to file dialog" /> | <img src="docs/screenshots/light-theme.png" alt="Light theme" /> | <img src="docs/screenshots/review.png" alt="Review page" /> |

| Review timeline with Markdown comments | Viewed files and keyboard navigation |
| --- | --- |
| <img src="docs/screenshots/review-conversation.png" alt="Review conversation with timeline events and an edited Markdown comment" /> | <img src="docs/screenshots/viewed-files.png" alt="Review files with Viewed checkboxes and progress bar" /> |

## Try it in one minute

### Docker

Start Docker and run the public Lorescope image with the built-in sample game project:

```sh
docker run --rm --platform linux/amd64 -p 127.0.0.1:3000:3000 -e LORESCOPE_DEMO=1 ghcr.io/momik-jpg/lorescope:0.3.0
```

The image targets `linux/amd64`. On ARM hosts, Docker needs amd64 emulation. Press Ctrl+C to stop the container. If port 3000 is busy, use `127.0.0.1:3001:3000` in the command and open http://127.0.0.1:3001 instead.

### From source

You need [Node.js](https://nodejs.org) 22.13 or newer. The demo serves a built-in sample game project on Windows, macOS and Linux.

```bash
git clone https://github.com/Momik-jpg/lorescope.git
cd lorescope
npm install
npm run demo
```

### Explore the demo

Open **http://127.0.0.1:3000** and:

1. Click **Open the sample review**. It's a branch called `hero-dash` with a changed Blueprint, mesh, texture and C++ file.
2. Type any name in the yellow bar so your comments carry it.
3. Scroll through the files: switch the texture to **Swipe** or **Difference**, drag a 3D view, click a code line number to comment, click on the texture to pin a comment.
4. Press **Approve** at the top.

## How to use it

| I want to... | Do this |
| --- | --- |
| Find a file | Press <kbd>t</kbd> (or **Go to file**) and type part of the name, for example `hero bp` |
| See all assets in a folder as pictures | Open the folder and switch to **Thumbnails** |
| Switch between light and dark | The screen icon in the top bar: system, light, dark |
| Look at a file at an older revision | **History** → pick a revision → **Browse files**, or open the file and use **File history** on the right |
| See what a commit changed | **History** → click its message. Every changed file shows before and after |
| Ask for a review of my branch | **Reviews** → **New review** → pick your branch and the branch it should go into |
| Comment on a line of code | In a review, click the line number in the diff |
| Comment on a spot in a texture | In a review, click on the new image, type, **Pin comment** |
| Edit, delete or resolve a comment | The links on the comment. Only the author can edit or delete; anyone can resolve a file comment |
| Keep track of what I already checked | Tick **Viewed** on a file (or press <kbd>v</kbd>). Lorescope folds it away and counts your progress |
| Move through a long review by keyboard | <kbd>j</kbd> and <kbd>k</kbd> jump between files. Press <kbd>?</kbd> for all shortcuts |
| Tell the team in chat | Set up [notifications](#notifications) |
| Approve | **Approve** at the top of the review. One **Request changes** from anyone marks it as needing work |
| Merge | Run the commands under **Merge from the command line**, then **Mark as merged** |

## Connect your Lore server

1. Install the Lore CLI on the machine that runs Lorescope ([Epic's install guide](https://epicgames.github.io/lore/how-to/install-lore-cli/)). Lorescope calls `lore` for every read.
2. Copy `lorescope.example.json` to `lorescope.json` and fill in your repositories:

   ```json
   {
     "host": "0.0.0.0",
     "port": 3000,
     "repos": [
       { "name": "my-game", "url": "lore://lore.example.com:41337/my-game" }
     ]
   }
   ```

3. Build and start:

   ```bash
   npm run build
   npm start
   ```

On first start, Lorescope makes a bare instance of each repository under `data/instances` (no working files are written). It reads branches, history, trees and files from the server on demand and caches immutable revisions.

### Settings

Every setting can come from `lorescope.json` or from the environment.

| `lorescope.json` | Environment | Default | Meaning |
| --- | --- | --- | --- |
| `host` | `HOST` | `127.0.0.1` | Address to listen on |
| `port` | `PORT` | `3000` | Port to listen on |
| `dataDir` | `LORESCOPE_DATA` | `./data` | Instances and the review database |
| `repos` | `LORESCOPE_REPOS` | none | Repositories, as a list or `name=url,name=url` |
| `loreBin` | `LORE_BIN` | `lore` | Path to the Lore CLI |
| `authHeader` | `LORESCOPE_AUTH_HEADER` | none | Header with the user name, set by your auth proxy |
| `demo` | `LORESCOPE_DEMO` | on when no repos are set | Serve the built-in sample project |
| `webhooks` | `LORESCOPE_WEBHOOKS` | none | URLs that get review events, see [Notifications](#notifications) |
| `publicUrl` | `LORESCOPE_PUBLIC_URL` | none | Address people open Lorescope at, for links in notifications. Its host name is also allowed, see below |
| `allowedHosts` | `LORESCOPE_ALLOWED_HOSTS` | none | Other host names people open Lorescope at, as a list or `name,name` |

Lorescope only answers requests addressed to `localhost`, an IP address, the host of `publicUrl` or a name in `allowedHosts`. This keeps web pages from reaching it through DNS rebinding. If your team opens it as `http://buildbox:3000` or `https://lorescope.example.com`, add `buildbox` or set `publicUrl`; other names get "host not allowed".

Lorescope checks the settings at start and says what is wrong, for example a repository name with spaces or a URL that is not a `lore://` address. `GET /healthz` answers `{"ok":true}` for load balancers and container health checks; the Docker image uses it.

For a Lore server that needs authentication, sign the CLI in once on that machine (`lore login`) or pass `LORE_ACCESS_TOKEN` to the process, as the Lore docs describe.

### Sign-in

Lorescope has no accounts of its own. Without `authHeader`, people type their name in the top bar, which is fine on a trusted LAN or behind a VPN. For anything else, put Lorescope behind an authenticating reverse proxy (oauth2-proxy, Authelia, Cloudflare Access, Tailscale...) and set `authHeader` to the header it passes, such as `remote-user`. Lorescope then takes the name only from that header, so make sure nothing but the proxy can reach Lorescope's port (listen on `127.0.0.1` or a private network the proxy alone is on): anyone who can connect directly can send that header themselves.

### Notifications

Lorescope can post review events to Slack, Discord, Mattermost, Teams workflows or your own service. Each event is a JSON `POST` with a ready-made one-line `text` (Slack, Mattermost) and `content` (Discord), plus the details:

```json
{
  "publicUrl": "https://lorescope.example.com",
  "webhooks": [
    "https://hooks.slack.com/services/T000/B000/XXXX",
    { "url": "https://ci.example.com/lorescope", "events": ["review.approved", "review.merged"] }
  ]
}
```

Events: `review.opened`, `review.comment`, `review.approved`, `review.changes_requested`, `review.merged`, `review.closed`, `review.reopened`. A webhook that is slow or down never slows Lorescope down; failures are logged.

```json
{
  "event": "review.approved",
  "actor": "maya",
  "review": { "id": 4, "repo": "my-game", "title": "Hero dash", "sourceBranch": "hero-dash", "targetBranch": "main", "status": "approved", "author": "lena" },
  "url": "https://lorescope.example.com/#/my-game/reviews/4",
  "text": "maya approved review #4 \"Hero dash\" (hero-dash → main) in my-game https://lorescope.example.com/#/my-game/reviews/4"
}
```

## Run it end to end against a real Lore server

```bash
# 1. Start a throwaway Lore server (see Epic's quickstart for installing it)
loreserver &

# 2. Push the sample project into it, with a feature branch
npx tsx scripts/seed-lore.ts lore://127.0.0.1:41337/arena-shooter

# 3. Point Lorescope at it
LORESCOPE_REPOS="arena-shooter=lore://127.0.0.1:41337/arena-shooter" npm start
```

The same setup runs the integration test: `LORESCOPE_TEST_LORE_URL=lore://127.0.0.1:41337/arena-shooter npm test`.

To try it on your own project, replay its git history into Lore:

```bash
mkdir my-game-lore && cd my-game-lore
lore repository create lore://127.0.0.1:41337/my-game
python3 ../lorescope/scripts/git2lore.py ../my-game . range ROOT HEAD
```

### Docker Compose with a Lore server

`Dockerfile` builds Lorescope and installs the Lore CLI from Epic's releases. `docker-compose.yml` adds a Lore server built from Epic's repository. Both are new; please open an issue if they don't work for you.

```bash
docker compose up
```

## What it can preview

| Kind | Formats | Single file | Change view |
| --- | --- | --- | --- |
| Unreal packages | `.uasset`, `.umap` | Editor thumbnail, type, engine version, Blueprint graphs, functions, components, node types, dependencies | Thumbnail compare (side by side, swipe, onion, difference, pins); added and removed functions, components and graphs; node count changes per graph and per node type |
| Images | PNG, JPEG, GIF, WebP, BMP, SVG, AVIF, **TGA** | Zoomed pixel view | Side by side, swipe, onion skin, difference, pinned comments |
| 3D models | glTF, GLB, FBX, OBJ, STL | Orbit viewer, wireframe | Two synced viewers, mesh statistics |
| Text and code | C++, C#, shaders, config, JSON, Markdown and more | Highlighted source | Unified diff with line comments |
| Audio and video | WAV, MP3, OGG, FLAC, MP4, WebM | Player | Before and after players |

The `.uasset` reader is written from scratch in TypeScript and needs no engine. It reads the package summary, name, import, export and thumbnail tables of editor assets saved with UE 4.8 through 5.7. It does not read property values, and cooked or unversioned packages only show their name table.

### Tested on a real project

Lorescope is tested against [GASDocumentation](https://github.com/tranek/GASDocumentation), an open-source Unreal sample with 339 files and 259 assets saved with engines from UE 4.8 to 5.3. Its git history was replayed into a Lore server with `scripts/git2lore.py`: 41 revisions on three branches, including renamed folders. Every asset in it parses without errors, and 206 of them show their editor thumbnail. A review of the 222 files between two branches opens in under a second, because previews only load when you expand a file.

## How it works

```
browser ──► Lorescope (Fastify) ──► lore --json  ──► Lore server
               │                      (bare instance per repo)
               ├──► SQLite: reviews, comments, verdicts, timeline
               └──► webhooks (Slack, Discord, ...)
```

- **Lore access.** Every read is a `lore --json` call in a bare instance: `branch list --remote`, `revision history`, `revision info --delta`, `repository dump`, `file write`, `branch diff`. Results for full revision signatures are cached, since Lore revisions are immutable.
- **Reviews.** Lore stores revisions; Lorescope stores the conversation around them. A review compares the source branch head with the point where it forked from the target branch, using Lore's own branch diff.
- **Outdated comments and approvals.** Comments and verdicts remember the branch head they were written for. When the branch moves on, Lorescope marks them as outdated instead of silently carrying them over.
- **Merging** is still done with the Lore CLI (the review page shows the commands), and the review is then marked as merged.

## Relation to Epic's plans

Lorescope is a community project and is not affiliated with Epic Games. Epic's [Lore roadmap](https://github.com/EpicGames/lore/blob/main/docs/roadmap.md) lists an official "Lore Web" for 2027. Lorescope is usable today and focuses on asset review, which should stay useful next to an official client. If Lore Web ships with an extension point, the asset viewers are meant to move there.

## Roadmap

- Merge from the browser for reviews without conflicts
- File locks view (who holds which asset)
- Full-resolution texture data from inside packages
- Material graph summary and DataTable diffs
- Image diff for DDS and EXR

Ideas and pull requests are welcome.

## Development

```bash
npm install
npm run dev        # API on :3000 with the demo backend, restarts on change
npm run dev:web    # Vite dev server on :5173, proxies /api
npm test           # unit and API tests
npm run typecheck
```

Code layout: `server/src` (API, Lore CLI backend, `.uasset` reader, demo backend), `web/src` (React UI), `shared` (types used by both), `scripts` (seeding a real Lore server, importing a git history).

## FAQ

**Does Lorescope change anything in my Lore repositories?**
No. It only reads. Reviews, comments and approvals are stored in Lorescope's own SQLite file (`data/lorescope.db`). Merging stays in the Lore CLI.

**Do I need Unreal Engine on the server?**
No. The `.uasset` reader is plain TypeScript and needs no engine.

**How much disk does it use?**
The repository instances are bare, so no working files are written. File contents are fetched on demand and a small in-memory cache keeps recently viewed files.

**Can several people use it at once?**
Yes. Put it on a machine your team can reach and use an authenticating proxy for sign-in (see [Sign-in](#sign-in)).

**Does it work with UEFN projects?**
Not yet. Epic says UEFN's hosted Lore uses a different compression format that open source Lore tools can't read; they are moving it to the open format.

**Is this made by Epic?**
No, see [Relation to Epic's plans](#relation-to-epics-plans).

## Community

- [Changelog](CHANGELOG.md): what changed in each version
- [Contributing](CONTRIBUTING.md): set up a development copy and send a pull request
- [Report a problem](https://github.com/Momik-jpg/lorescope/issues/new/choose) or suggest a feature
- [Security policy](SECURITY.md): how to report a vulnerability privately
- [Code of conduct](CODE_OF_CONDUCT.md)

If Lorescope is useful to you, a star helps other Lore users find it.

## License

The [project license](LICENSE) covers the original project material. You may use, modify, redistribute and sell the software, including commercially. The first CHF 10,000 of revenue from the software per provider, project and calendar year is royalty-free. A 5% royalty is due on the portion above that amount. CHF 12,000 in revenue therefore results in a CHF 100 royalty. When redistributing, retain credit to Andrin Maag (Momik-jpg), other copyright notices and the license text. Use must comply with applicable law. The material is provided without warranty or liability to the extent permitted by law.

Lore, Unreal and Unreal Engine are trademarks of Epic Games, Inc.
