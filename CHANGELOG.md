# Changelog

All notable changes to Lorescope are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[0.2.0]: https://github.com/Momik-jpg/lorescope/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Momik-jpg/lorescope/releases/tag/v0.1.0
