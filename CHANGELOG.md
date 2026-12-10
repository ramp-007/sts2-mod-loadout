# Changelog

What changed in each release, written for players — not developers.

## Writing rules (read before adding a changelog entry)

**New changes go in `changelog.d/`, not here.** Add a fragment file
`changelog.d/<category>-<slug>.md` (category = added/changed/fixed/security) with
one player-facing sentence — see [`changelog.d/README.md`](changelog.d/README.md).
`scripts/release.sh` assembles the fragments into a new version section here at
release time. Per-file fragments mean
two PRs never conflict on the changelog.

These notes show up in two places, both seen by players:

1. The **"What's new" card** on the Home view (in-app, fires once per version).
2. The **GitHub release page** (auto-posted by `scripts/release.sh`).

Players don't care about our codebase. Rules (apply to every fragment):

- **Describe the change, not the implementation.** "The Mods view now shows which mods have updates" — yes. "Refactored audit state into a shared context provider" — no.
- **Skip internal-only changes.** New tests, new directories, refactors that don't change behavior — those belong in commit messages, not here.
- **Don't reference file paths, function names, or class names.** If you find yourself typing `src/...`, ``` `parse_manifest` ```, or "AppContext", stop and rewrite for what the player sees.
- **One short sentence per bullet.** If a second sentence is needed, it should explain why the player cares.
- **Active voice, present tense.** "Disabling a mod now moves it to..." not "Mods are now moved to..."

The release script lints fragments (and the legacy `[Unreleased]` body) for common dev-speak (file paths, words like "refactor"/"WebDriver"/"AppContext", etc.) and refuses to ship until it passes. Run `node scripts/changelog-fragments.mjs lint` to check your fragments.

## Releases follow [Semantic Versioning](https://semver.org/); entries follow [Keep a Changelog](https://keepachangelog.com/).

Pending changes accumulate as fragments in `changelog.d/`; the release script assembles them into a new version section on bump.

## [Unreleased]

_Changes are tracked as fragments in [`changelog.d/`](changelog.d/) and assembled here at release._

---

## [1.0.0] - 2026-12-10

STS2 Mod Loadout 1.0.0 is based on STS2 Mod Manager v1.8.7 by Mohamed Serhan (MIT). For earlier history, see the [original changelog](https://github.com/MohamedSerhan/sts2-mod-manager/blob/main/CHANGELOG.md).

### Added

- You can now pick your own picture for any mod's thumbnail from its row menu, and switch back to the automatic picture whenever you like.
- Added one-click stored dependency enabling before launch, an interactive dependency graph view with cycle detection, and toggle prompts when disabling shared libraries or enabling mods with stored dependencies.
- The Mod Library can now sort by recently added, and the mod editor suggests tags you can add with one click, including tags you already use.
- Modpacks have an Auto-sort button that puts mods asking to load first or last where they belong and keeps dependencies ahead of the mods that need them, leaving the rest of your order alone.
- Each mod in your Library and modpacks now shows a small picture, taken from the mod's own folder, its Steam Workshop page, or its Nexus Mods page, with the first letter of its name when no picture is available.
- You can now add or remove a mod's tags straight from its row in the library without opening its details, and tags you already use are suggested as you type.
- The on/off switch in a modpack now works for Steam Workshop mods too, so you can leave the mod installed and still keep it out of the game.

### Changed

- The app is now called STS2 Mod Loadout, with its own app name and data folder.
- Shared modpacks now use the `.sts2loadout` format, which is not compatible with the original STS2 Mod Manager.
- Arabic and Russian are no longer offered as interface languages; if you had picked one, the app now follows your system language when it is English or Simplified Chinese and uses English otherwise.
- You can now switch Steam Workshop mods on or off and sort a modpack while the game is running; the change reaches the game at the next launch.
- This build does not check for updates on its own, so a future upstream release cannot replace the local modpack fixes by accident.

### Fixed

- A mod switched off in a modpack now shows as off in the Mod Library, so its switch can turn it back on instead of switching it off again.
- The pre-launch check no longer blames a mod just because it wrote to the log right before another mod crashed; it names the mod in the crash's stack trace.
- Mods you switched off are no longer listed as "failed last launch" or as missing dependencies, and storing a blocked mod now really keeps it off.
- Launch now actually starts the game when Steam is already running, instead of only bringing the Steam window forward.
- Switching a local mod off now also records it in the modpack, so it no longer comes back on the next launch.
- A local mod (such as one from Nexus) that you switched off in a modpack now stays off in the game, instead of loading anyway.
- Exporting a modpack to a .sts2loadout file no longer closes the app on Windows.
- Exporting a modpack to a .sts2loadout file now uses the mod files that are actually installed, so it no longer fails after a mod was reinstalled or updated.
- Switching the active modpack now applies its mod on/off state straight away, so the library stops showing the previous pack's switches.
- Removing a Steam Workshop mod from a modpack now actually turns it off in game, and the change is written the moment you edit the pack instead of waiting for the next launch.
- Switching modpacks no longer lists every Steam Workshop mod as failed to restore: Steam owns those files, so the switch leaves them alone instead of logging "No download source" for each one.
- Steam Workshop mods switched off in the active pack stay off after launching from Steam directly: the pack is re-applied when the app starts and when you press Launch.
- Removing a Steam Workshop mod from a modpack now stays removed; the modpack no longer reports unsaved changes and Save no longer puts the mod back.
- A mod that shares a Steam Workshop item with another (BaseLib and its compatibility helper) now turns off together with it, instead of the game loading it as on.
- The on/off switch for Steam Workshop mods now also works in the Mod Library view, not just inside a modpack.

---

[Unreleased]: https://github.com/ramp-007/sts2-mod-loadout/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/ramp-007/sts2-mod-loadout/releases/tag/v1.0.0
