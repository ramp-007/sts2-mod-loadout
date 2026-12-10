# Turning Steam Workshop mods off from a modpack

Status: implemented in `fix/disable-workshop-mods` (fork of v1.8.7).

## The problem players reported

Removing a Workshop mod from a modpack (or disabling it) looked like it worked
in the manager but the mod still loaded in game.

## Why it happened

```
Steam Workshop content        manager's mods/ + mods_disabled/
steamapps/workshop/           the manager moves folders here
  content/<appid>/<item>/     to switch a mod on or off
        │                            │
        │ Steam owns these files:    │
        │ the manager never moves    │
        │ or deletes them            │
        ▼                            ▼
   "off" can only be expressed as `is_enabled: false` in the game's
   settings.save  →  mod_settings.mod_list[]
```

The manager wrote `settings.save` on profile apply / load-order change only,
and only for mods that were still in the pack. A Workshop mod that had been
removed therefore had no entry at all, and STS2 re-adds every mod it discovers
as enabled on the next launch (observed: the manager wrote a 6-entry list, the
game rewrote 72 entries, all `is_enabled: true`).

## What the fix does

1. `workshop_mods_outside_profile()` (profiles/membership.rs) returns every
   subscribed Workshop mod the pack does not cover with `enabled = false`, and
   the settings writer keeps those entries. Pinned Workshop mods are left to
   the pinned block, so a freeze still wins.
2. `set_profile_mod_membership` syncs `settings.save` right away when the
   edited pack is the active one (and the game is not running), so removing a
   Workshop mod takes effect immediately instead of at the next apply.
3. `parse_manifest` ignores JSON files that carry neither `name` nor `id`, and
   the scan tries `mod_manifest.json` / `<folder>.json` before other JSON
   files. A voice-pack config or animation table inside a mod folder used to
   win the scan, which left the mod without its manifest id, so its settings
   entry could never match the game's.

## Evidence

Verified on macOS with STS2 0.114.0 and 76 installed mods:

- After the manager wrote `intentgraph2: is_enabled -> false`, the game logged
  `Skipping loading mod intentgraph2, it is set to disabled in settings`.
- The flag survived the session (`settings.save` still had it `false` after the
  game exited), so the in-game mod list and the manager now agree.

## Test isolation note

`sync_profile_load_order_to_settings` refuses to touch a real `settings.save`
in test builds unless `STS2_SETTINGS_SAVE` points at a fixture. Before this,
`profiles::apply` tests rewrote the developer's own game settings, which is how
the "manager writes settings.save" behaviour was noticed in the first place.

## Known gaps

- A Workshop mod whose manifest id cannot be resolved still cannot be matched;
  the scan fix above covers the voice-pack style folders, but a mod shipped with
  no manifest at all falls back to its Workshop item id and is ignored by the game.
- If the player launches the game from Steam instead of the manager, the game's
  own rewrite decides the mod list; the manager only wins for launches it starts.
