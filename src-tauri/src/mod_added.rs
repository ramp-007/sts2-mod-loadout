use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::mods::ModInfo;

const FILE_NAME: &str = "mod_added_at.json";

fn library_key(m: &ModInfo) -> &str {
    m.folder_name.as_deref().unwrap_or(&m.name)
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn stamp_added_at(mods: &mut [ModInfo], config_path: &Path) {
    stamp_added_at_with_clock(mods, config_path, now_unix());
}

fn stamp_added_at_with_clock(mods: &mut [ModInfo], config_path: &Path, now: i64) {
    let path = config_path.join(FILE_NAME);
    let stored: Option<BTreeMap<String, i64>> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());
    let backfill = stored.is_none();
    let mut db = stored.unwrap_or_default();
    let mut dirty = false;
    for m in mods.iter_mut() {
        let at = *db.entry(library_key(m).to_string()).or_insert_with(|| {
            dirty = true;
            if backfill {
                m.added_at.unwrap_or(now).min(now)
            } else {
                now
            }
        });
        m.added_at = Some(at);
    }
    if dirty {
        let write = serde_json::to_vec_pretty(&db)
            .map_err(std::io::Error::other)
            .and_then(|json| crate::fs_safety::atomic_write(&path, &json));
        if let Err(e) = write {
            log::warn!("Failed to save {}: {}", path.display(), e);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mod_named(folder: &str, disk_time: Option<i64>) -> ModInfo {
        ModInfo {
            name: folder.to_string(),
            folder_name: Some(folder.to_string()),
            added_at: disk_time,
            ..ModInfo::default()
        }
    }

    #[test]
    fn first_run_backfills_from_disk_time_then_new_mods_get_now() {
        let dir = tempfile::tempdir().unwrap();
        let mut first = vec![mod_named("Old", Some(100)), mod_named("NoTime", None)];
        stamp_added_at_with_clock(&mut first, dir.path(), 1_000);
        assert_eq!(first[0].added_at, Some(100));
        assert_eq!(first[1].added_at, Some(1_000));

        let mut second = vec![mod_named("Old", Some(900)), mod_named("Fresh", Some(50))];
        stamp_added_at_with_clock(&mut second, dir.path(), 2_000);
        assert_eq!(second[0].added_at, Some(100), "known mods keep their first-seen time");
        assert_eq!(second[1].added_at, Some(2_000), "copied files with old mtimes still count as new");
    }

    #[test]
    fn toggling_or_updating_a_mod_keeps_its_added_time() {
        let dir = tempfile::tempdir().unwrap();
        let mut seen = vec![mod_named("Skin", Some(10))];
        stamp_added_at_with_clock(&mut seen, dir.path(), 20);
        let mut rescanned = vec![ModInfo {
            enabled: false,
            version: "2.0".into(),
            ..mod_named("Skin", Some(500))
        }];
        stamp_added_at_with_clock(&mut rescanned, dir.path(), 600);
        assert_eq!(rescanned[0].added_at, Some(10));
    }

    #[test]
    fn future_disk_time_is_clamped_to_now() {
        let dir = tempfile::tempdir().unwrap();
        let mut mods = vec![mod_named("Clock", Some(9_999))];
        stamp_added_at_with_clock(&mut mods, dir.path(), 5);
        assert_eq!(mods[0].added_at, Some(5));
    }
}
