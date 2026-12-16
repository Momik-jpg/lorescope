# Changelog

All notable changes to Lorescope are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Security

- Requests are only answered for `localhost`, IP addresses, the host of `publicUrl` and the new `allowedHosts` setting (`LORESCOPE_ALLOWED_HOSTS`). This stops DNS rebinding attacks from web pages a team member visits. **If people open Lorescope by a host name, add that name to `allowedHosts` or `publicUrl`**, otherwise they get "host not allowed".
- Revisions, branch names and paths are checked before they are passed to the `lore` CLI; values that could be read as options (starting with `-`) are refused with 400.
- Files larger than 256 MiB are refused with 413 instead of being read into memory.
- Editor thumbnails whose PNG data would inflate beyond the image size are dropped instead of decompressed.
- Pages carry a Content Security Policy. The theme script moved from an inline `<script>` to `/theme.js` for it. 3D models can no longer load textures or buffers from other web sites.
- Internal errors (5xx) answer `internal error`; the details only go to the log.
- Only the author of a review can close or reopen it. Anyone can still mark a review as merged, since the merge is often run by someone else.
- `docker-compose.yml` publishes Lorescope and the Lore server ports on 127.0.0.1 only.
- At most 64 `lore` commands per repository may wait at once; further requests get 503 with `Retry-After` instead of stalling the repository for everyone.

## [0.3.0] - 2026-12-13

### Added

- Comments render Markdown and can be edited or deleted by their author. File comments can be resolved; resolved threads fold away.
- Review timeline: the conversation shows who opened, approved, requested changes, merged, closed or reopened a review, and when.
- Outdated markers: comments and approvals remember the revision they were written for. After new pushes to the branch, they show as outdated and the review page asks for another look.
- **Viewed** checkbox on every file in a review, with a progress bar and "hide viewed". Kept per review and branch head in the browser.
- Keyboard shortcuts: <kbd>j</kbd> / <kbd>k</kbd> move between files, <kbd>v</kbd> marks a file as viewed, <kbd>Ctrl</kbd>+<kbd>Enter</kbd> sends a comment, <kbd>?</kbd> lists all shortcuts.
- Review list: search by title, branch or author, "Opened by me", and counts per status.
- The author of a review can edit its title and description.
- Copy button for the merge commands.
- Webhooks for review events (Slack, Discord, Mattermost or any JSON endpoint), with `publicUrl` for links back to the review.
- `GET /healthz` for health checks; the Docker image has a `HEALTHCHECK` that uses it.
- Comments on code lines that are no longer part of the diff stay visible below it.

### Changed

- The 3D viewer loads only when a model is opened: the first page load is 60% smaller (440 KB instead of 1.15 MB of JavaScript).
- Settings are checked at start with clear messages (bad repository names or URLs, duplicate names, bad port, unknown keys, broken JSON).
- One `lore branch list` is shared between requests that arrive at the same time, so busy review pages call Lore less often.
- Built web assets are cached by the browser for good; file content at a full revision signature too.
- Lorescope shuts down cleanly on SIGTERM and SIGINT (Docker, systemd).
- Responses carry `X-Frame-Options`, `Referrer-Policy` and `X-Content-Type-Options` headers.

### Fixed

- Reopening a review forgot earlier approvals and showed it as open.
- Review ids that are not numbers returned a server error instead of 404.
- Comment and review sizes are limited, so a huge request can't bloat the database.

Databases from 0.2.0 are upgraded automatically on first start.

## [0.2.0] - 2026-12-11

Tested end to end against a real Unreal project: [GASDocumentation](https://github.com/tranek/GASDocumentation) (339 files, 259 assets saved with UE 4.8 to 5.3) replayed into a Lore server with 41 revisions on three branches.

### Added

- Editor thumbnails: Lorescope shows the preview image the Unreal editor stores inside `.uasset` files, and compares old and new thumbnails in reviews (side by side, swipe, onion skin, difference, pinned comments).
- Thumbnail view for folders, like the editor's Content Browser.
- Go to file: press <kbd>t</kbd> anywhere in a repository and type part of a name.
- Light theme. Lorescope follows the system setting; the button in the top bar switches between system, light and dark.
- Repository cards on the start page show branches, open reviews and the latest revision.
- Reviews with many files: a filter box and counts per change type. Previews only load when a file is opened.
- Review descriptions render Markdown.
- `scripts/git2lore.py` replays a git history into Lore, to try Lorescope on your own project.
- Footer with version and links; `/api/info` reports the version.

### Fixed

- Older packages were shown as `MetaData` instead of their real type (24 textures, meshes and physics assets in the test project).
- Older packages showed the name of a referenced package instead of their own.
- Maps are shown as `World` instead of their level script Blueprint.
- Packages saved with legacy versions -2 and -3 no longer show a warning.
- Switching between files could briefly show the previous file's details.
- Opening a file no longer causes a failed request in the browser console.
- Long Blueprint node names no longer overlap the bars.

## [0.1.0] - 2026-12-11

First public version.

- Browse Lore repositories: files at any revision, history, revision details.
- Reviews from one branch into another with comments, approvals and change requests, stored in SQLite.
- Previews and diffs for Unreal packages (Blueprint summary), images (including TGA), 3D models (glTF, GLB, FBX, OBJ, STL), code and text, audio and video.
- Built-in demo repository, Docker setup, sign-in through a reverse proxy header.

[0.3.0]: https://github.com/Momik-jpg/lorescope/releases/tag/v0.3.0
[0.2.0]: https://github.com/Momik-jpg/lorescope/releases/tag/v0.2.0
[0.1.0]: https://github.com/Momik-jpg/lorescope/tree/e54bd79
