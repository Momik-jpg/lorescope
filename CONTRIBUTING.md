# Contributing to Lorescope

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Report a problem

Open an [issue](https://github.com/Momik-jpg/lorescope/issues/new/choose) and include:

- what you did and what you expected,
- your Lorescope version (bottom of every page) and `lore --version`,
- for an asset that looks wrong: the engine version it was saved with. If you can share the `.uasset`, attach it; if not, the output of `curl "http://localhost:3000/api/repos/<repo>/uasset?rev=<rev>&path=<path>"` helps a lot.

## Set up a development copy

You need Node.js 22.13 or newer.

```bash
git clone https://github.com/Momik-jpg/lorescope.git
cd lorescope
npm install
npm run dev        # API with the built-in demo repository on :3000
npm run dev:web    # in a second terminal: the UI with hot reload on :5173
```

To work against a real server, start `loreserver`, seed it with `npx tsx scripts/seed-lore.ts lore://127.0.0.1:41337/arena-shooter`, and set `LORESCOPE_REPOS`. To try a real project, see `scripts/git2lore.py`.

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

- Keep pull requests focused on one change and describe what a user will notice.
- Add a test for parser changes (`test/uasset.test.ts`). The synthetic package builder in `server/src/demo/synth.ts` can write most header layouts.
- Do not commit assets you do not have the right to share. Epic's sample content is not redistributable.
- Add a line under "Unreleased" in `CHANGELOG.md`.

## Code layout

| Folder | What lives there |
| --- | --- |
| `server/src` | Fastify API, Lore CLI backend, `.uasset` reader, review store |
| `server/src/demo` | Built-in demo repository and synthetic asset builders |
| `web/src` | React UI |
| `shared` | Types and helpers used by both |
| `scripts` | Seeding and importing data into a Lore server |
| `test` | Vitest tests |

By contributing you agree that your work is released under the project license, [project license](LICENSE).
