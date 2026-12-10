use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use tempfile::NamedTempFile;
use zip::write::SimpleFileOptions;

use crate::error::{AppError, Result};
use crate::mods::install_mod_from_zip;
use crate::profiles::{load_profile, new_profile_id, save_profile, unique_profile_name, Profile};
use crate::sharing::{refresh_profile_mods_from_installed_files, zip_profile_mod_files};

const PROFILE_ENTRY: &str = "profile.json";

fn safe_archive_segment(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        "mod".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn export_profile_to_sts2pack_from_paths(
    name: &str,
    output_path: &Path,
    profiles_path: &Path,
    mods_path: &Path,
    disabled_path: &Path,
) -> Result<()> {
    let mut profile = load_profile(name, profiles_path)?;
    // The saved pack can point at paths that no longer exist: a reinstall
    // under a version-suffixed folder, a mod updated to a different manifest
    // layout, or a mod enabled/disabled since the pack was saved. Refresh the
    // on-disk fields from the current install before bundling (the same repair
    // the publish path does), or the export aborts with "missing declared
    // file" before writing anything.
    let not_installed =
        refresh_profile_mods_from_installed_files(&mut profile, mods_path, disabled_path);
    if !not_installed.is_empty() {
        return Err(AppError::Other(format!(
            "These mods are not installed, so they can't be exported: {}. Reinstall them or remove them from the modpack.",
            not_installed.join(", ")
        )));
    }
    let parent = output_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let file = fs::File::create(output_path)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    zip.start_file(PROFILE_ENTRY, options)?;
    zip.write_all(serde_json::to_string_pretty(&profile)?.as_bytes())?;

    for (index, pm) in profile.mods.iter().enumerate() {
        let bytes = zip_profile_mod_files(pm, mods_path, disabled_path)?;
        let entry = format!(
            "mods/{:04}-{}.zip",
            index + 1,
            safe_archive_segment(pm.folder_name.as_deref().unwrap_or(&pm.name))
        );
        zip.start_file(entry, options)?;
        zip.write_all(&bytes)?;
    }

    zip.finish()?;
    Ok(())
}

pub fn import_sts2pack_from_paths(
    input_path: &Path,
    profiles_path: &Path,
    mods_path: &Path,
) -> Result<Profile> {
    fs::create_dir_all(profiles_path)?;
    fs::create_dir_all(mods_path)?;

    let file = fs::File::open(input_path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    let mut profile_json = String::new();
    archive
        .by_name(PROFILE_ENTRY)
        .map_err(|_| AppError::InvalidProfile("Missing profile.json in .sts2loadout".to_string()))?
        .read_to_string(&mut profile_json)?;
    let mut profile: Profile = serde_json::from_str(&profile_json)
        .map_err(|e| AppError::InvalidProfile(format!("Invalid profile.json: {}", e)))?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name().replace('\\', "/");
        if !name.starts_with("mods/") || !name.ends_with(".zip") || name.contains("..") {
            continue;
        }
        let mut tmp = NamedTempFile::new()?;
        std::io::copy(&mut entry, &mut tmp)?;
        tmp.as_file_mut().flush()?;
        install_mod_from_zip(tmp.path(), mods_path)?;
    }

    profile.id = new_profile_id();
    profile.name = unique_profile_name(&profile.name, profiles_path);
    save_profile(&profile, profiles_path)?;
    Ok(profile)
}

#[tauri::command]
pub fn export_profile_to_file(
    name: String,
    path: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> std::result::Result<(), String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    let mods_path = s.mods_path.as_ref().ok_or("Game path not set")?.clone();
    let disabled_path = s
        .disabled_mods_path
        .as_ref()
        .ok_or("Game path not set")?
        .clone();
    let profiles_path = s.profiles_path.clone();
    drop(s);
    export_profile_to_sts2pack_from_paths(
        &name,
        &PathBuf::from(path),
        &profiles_path,
        &mods_path,
        &disabled_path,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_sts2pack(
    path: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> std::result::Result<Profile, String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    let mods_path = s.mods_path.as_ref().ok_or("Game path not set")?.clone();
    let profiles_path = s.profiles_path.clone();
    drop(s);
    import_sts2pack_from_paths(&PathBuf::from(path), &profiles_path, &mods_path)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::Read;
    use std::path::Path;

    use chrono::Utc;
    use tempfile::TempDir;

    use crate::export_import::{export_profile_to_sts2pack_from_paths, import_sts2pack_from_paths};
    use crate::profiles::{load_profile, save_profile, Profile, ProfileMod};

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    fn profile(name: &str) -> Profile {
        Profile {
            id: crate::profiles::new_profile_id(),
            name: name.to_string(),
            game_version: Some("0.105.0".to_string()),
            created_by: Some("tester".to_string()),
            mods: vec![ProfileMod {
                mod_version_id: None,
                name: "BaseMod".to_string(),
                version: "1.0.0".to_string(),
                source: None,
                hash: None,
                files: vec![
                    "BaseMod/manifest.json".to_string(),
                    "BaseMod/BaseMod.dll".to_string(),
                ],
                folder_name: Some("BaseMod".to_string()),
                mod_id: Some("base_mod".to_string()),
                enabled: true,
                bundle_url: None,
                bundle_sha256: None,
                bundle_members: Vec::new(),
                bundle_member_ids: Vec::new(),
            }],
            created_at: Utc::now(),
            updated_at: Utc::now(),
            public: None,
            mod_extras: Default::default(),
        }
    }

    fn profile_with_id(name: &str, id: &str) -> Profile {
        let mut profile = profile(name);
        profile.id = id.to_string();
        profile
    }

    fn seed_mod(mods_path: &Path) {
        write(
            &mods_path.join("BaseMod/manifest.json"),
            r#"{ "name": "BaseMod", "version": "1.0.0", "id": "base_mod" }"#,
        );
        write(&mods_path.join("BaseMod/BaseMod.dll"), "fake dll");
    }

    #[test]
    fn export_writes_profile_json_and_mod_bundles() {
        let tmp = TempDir::new().unwrap();
        let profiles_path = tmp.path().join("profiles");
        let mods_path = tmp.path().join("mods");
        let disabled_path = tmp.path().join("mods_disabled");
        fs::create_dir_all(&disabled_path).unwrap();
        seed_mod(&mods_path);
        save_profile(&profile("Daily Pack"), &profiles_path).unwrap();

        let out = tmp.path().join("Daily Pack.sts2loadout");
        export_profile_to_sts2pack_from_paths(
            "Daily Pack",
            &out,
            &profiles_path,
            &mods_path,
            &disabled_path,
        )
        .unwrap();

        let file = fs::File::open(out).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        archive.by_name("profile.json").unwrap();
        let mut mod_zip = archive.by_name("mods/0001-BaseMod.zip").unwrap();
        let mut bytes = Vec::new();
        mod_zip.read_to_end(&mut bytes).unwrap();
        drop(mod_zip);

        let mut bundled = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        bundled.by_name("BaseMod/manifest.json").unwrap();
        bundled.by_name("BaseMod/BaseMod.dll").unwrap();
    }

    #[test]
    fn import_installs_mods_suffixes_profile_collisions_and_skips_share_state() {
        let source = TempDir::new().unwrap();
        let source_profiles = source.path().join("profiles");
        let source_mods = source.path().join("mods");
        let source_disabled = source.path().join("mods_disabled");
        fs::create_dir_all(&source_disabled).unwrap();
        seed_mod(&source_mods);
        save_profile(&profile("Daily Pack"), &source_profiles).unwrap();
        let pack = source.path().join("Daily Pack.sts2loadout");
        export_profile_to_sts2pack_from_paths(
            "Daily Pack",
            &pack,
            &source_profiles,
            &source_mods,
            &source_disabled,
        )
        .unwrap();

        let dest = TempDir::new().unwrap();
        let dest_profiles = dest.path().join("profiles");
        let dest_mods = dest.path().join("mods");
        save_profile(&profile("Daily Pack"), &dest_profiles).unwrap();
        fs::write(dest_profiles.join("Daily Pack.share"), "{}").unwrap();

        let imported = import_sts2pack_from_paths(&pack, &dest_profiles, &dest_mods).unwrap();

        assert_eq!(imported.name, "Daily Pack (2)");
        assert!(dest_mods.join("BaseMod/manifest.json").exists());
        assert!(dest_mods.join("BaseMod/BaseMod.dll").exists());
        let saved = load_profile("Daily Pack (2)", &dest_profiles).unwrap();
        assert_eq!(saved.mods.len(), 1);
        assert_eq!(saved.mods[0].name, "BaseMod");
        assert!(!dest_profiles.join("Daily Pack (2).share").exists());
        assert!(!dest.path().join("subscriptions.json").exists());
    }

    #[test]
    fn import_assigns_local_id_instead_of_reusing_exported_id() {
        let profile_id = "profile-sharedtester";
        let source = TempDir::new().unwrap();
        let source_profiles = source.path().join("profiles");
        let source_mods = source.path().join("mods");
        let source_disabled = source.path().join("mods_disabled");
        fs::create_dir_all(&source_disabled).unwrap();
        seed_mod(&source_mods);
        let mut remote_profile = profile_with_id("SharedTester", profile_id);
        remote_profile.created_by = Some("remote-author".to_string());
        save_profile(&remote_profile, &source_profiles).unwrap();
        let pack = source.path().join("SharedTester.sts2loadout");
        export_profile_to_sts2pack_from_paths(
            "SharedTester",
            &pack,
            &source_profiles,
            &source_mods,
            &source_disabled,
        )
        .unwrap();

        let dest = TempDir::new().unwrap();
        let dest_profiles = dest.path().join("profiles");
        let dest_mods = dest.path().join("mods");
        let mut local_profile = profile_with_id("TesterW", profile_id);
        local_profile.created_by = Some("local-user".to_string());
        save_profile(&local_profile, &dest_profiles).unwrap();

        let imported = import_sts2pack_from_paths(&pack, &dest_profiles, &dest_mods).unwrap();

        assert_ne!(imported.id, profile_id);
        assert_eq!(imported.name, "SharedTester");
        assert_eq!(imported.created_by.as_deref(), Some("remote-author"));
        assert!(dest_mods.join("BaseMod/manifest.json").exists());
        let existing = load_profile(profile_id, &dest_profiles).unwrap();
        assert_eq!(existing.name, "TesterW");
        let saved_import = load_profile(&imported.id, &dest_profiles).unwrap();
        assert_eq!(saved_import.name, "SharedTester");
    }
}

#[cfg(test)]
mod export_refresh_tests {
    use std::fs;
    use std::io::Read;
    use std::path::Path;

    use chrono::Utc;
    use tempfile::TempDir;

    use crate::export_import::export_profile_to_sts2pack_from_paths;
    use crate::profiles::{save_profile, Profile, ProfileMod};

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    fn pack_mod(name: &str, files: &[&str], folder: Option<&str>) -> ProfileMod {
        ProfileMod {
            mod_version_id: None,
            name: name.to_string(),
            version: "1.0.0".to_string(),
            source: None,
            hash: None,
            files: files.iter().map(|f| f.to_string()).collect(),
            folder_name: folder.map(|f| f.to_string()),
            mod_id: None,
            enabled: true,
            bundle_url: None,
            bundle_sha256: None,
            bundle_members: Vec::new(),
            bundle_member_ids: Vec::new(),
        }
    }

    fn profile(name: &str, mods: Vec<ProfileMod>) -> Profile {
        Profile {
            id: crate::profiles::new_profile_id(),
            name: name.to_string(),
            game_version: None,
            created_by: None,
            mods,
            created_at: Utc::now(),
            updated_at: Utc::now(),
            public: None,
            mod_extras: Default::default(),
        }
    }

    fn seed_mod(mods_path: &Path, folder: &str, display: &str) {
        write(
            &mods_path.join(folder).join(format!("{folder}.json")),
            &format!(r#"{{ "name": "{display}", "version": "2.0.0", "id": "{folder}" }}"#),
        );
        write(
            &mods_path.join(folder).join(format!("{folder}.dll")),
            "fake dll",
        );
    }

    #[test]
    fn export_refreshes_stale_file_list_from_current_install() {
        // Issue #174 through the .sts2loadout path: the pack remembers the old
        // folder/files, the mod is now installed under a different folder.
        let tmp = TempDir::new().unwrap();
        let profiles_path = tmp.path().join("profiles");
        let mods_path = tmp.path().join("mods");
        let disabled_path = tmp.path().join("mods_disabled");
        fs::create_dir_all(&disabled_path).unwrap();
        seed_mod(&mods_path, "EndRunGraphV2", "End Run Graph");

        let stale = pack_mod(
            "End Run Graph",
            &[
                "EndRunGraph/EndRunGraph.json",
                "EndRunGraph/EndRunGraph.dll",
            ],
            None,
        );
        save_profile(&profile("Stable Pack", vec![stale]), &profiles_path).unwrap();

        let out = tmp.path().join("Stable Pack.sts2loadout");
        export_profile_to_sts2pack_from_paths(
            "Stable Pack",
            &out,
            &profiles_path,
            &mods_path,
            &disabled_path,
        )
        .unwrap();

        let mut archive = zip::ZipArchive::new(fs::File::open(&out).unwrap()).unwrap();
        archive.by_name("profile.json").unwrap();
        let mut mod_zip = archive.by_name("mods/0001-EndRunGraphV2.zip").unwrap();
        let mut bytes = Vec::new();
        mod_zip.read_to_end(&mut bytes).unwrap();
        drop(mod_zip);

        let mut bundled = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        assert!(bundled.by_name("EndRunGraphV2/EndRunGraphV2.json").is_ok());
        assert!(bundled.by_name("EndRunGraphV2/EndRunGraphV2.dll").is_ok());
    }

    #[test]
    fn export_names_every_mod_that_is_not_installed() {
        let tmp = TempDir::new().unwrap();
        let profiles_path = tmp.path().join("profiles");
        let mods_path = tmp.path().join("mods");
        let disabled_path = tmp.path().join("mods_disabled");
        fs::create_dir_all(&mods_path).unwrap();
        fs::create_dir_all(&disabled_path).unwrap();

        let mods = vec![
            pack_mod("First Gone", &["FirstGone/FirstGone.dll"], None),
            pack_mod("Second Gone", &["SecondGone/SecondGone.dll"], None),
        ];
        save_profile(&profile("Gone Pack", mods), &profiles_path).unwrap();

        let out = tmp.path().join("Gone Pack.sts2loadout");
        let err = export_profile_to_sts2pack_from_paths(
            "Gone Pack",
            &out,
            &profiles_path,
            &mods_path,
            &disabled_path,
        )
        .unwrap_err()
        .to_string();

        assert!(
            err.contains("First Gone"),
            "error should name the first mod: {err}"
        );
        assert!(
            err.contains("Second Gone"),
            "error should name every missing mod: {err}"
        );
        assert!(
            !out.exists(),
            "a failed export must not leave a partial file"
        );
    }

    #[test]
    fn export_reads_a_mod_that_unpacked_into_a_nested_folder() {
        // A zip that contains "<Mod>/<Mod>/..." makes the manager see the mod
        // one level deeper than the pack recorded, which is the layout several
        // Nexus uploads shipped in. Refresh must follow the files where they
        // actually are instead of reporting the recorded path as missing.
        let tmp = TempDir::new().unwrap();
        let profiles_path = tmp.path().join("profiles");
        let mods_path = tmp.path().join("mods");
        let disabled_path = tmp.path().join("mods_disabled");
        fs::create_dir_all(&disabled_path).unwrap();
        seed_mod(&mods_path.join("ArisMod2"), "ArisMod2", "ArisMod2");

        let stale = pack_mod(
            "ArisMod2",
            &["ArisMod2/ArisMod2.dll", "ArisMod2/ArisMod2.json"],
            Some("ArisMod2"),
        );
        save_profile(&profile("Nested Pack", vec![stale]), &profiles_path).unwrap();

        let out = tmp.path().join("Nested Pack.sts2loadout");
        export_profile_to_sts2pack_from_paths(
            "Nested Pack",
            &out,
            &profiles_path,
            &mods_path,
            &disabled_path,
        )
        .unwrap();

        let mut archive = zip::ZipArchive::new(fs::File::open(&out).unwrap()).unwrap();
        let mut mod_zip = archive.by_name("mods/0001-ArisMod2.zip").unwrap();
        let mut bytes = Vec::new();
        mod_zip.read_to_end(&mut bytes).unwrap();
        drop(mod_zip);
        let mut bundled = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        assert!(
            bundled.by_name("ArisMod2/ArisMod2/ArisMod2.dll").is_ok(),
            "nested install must be bundled from where the files really are"
        );
    }
}

#[cfg(test)]
mod real_export_probe {
    use std::path::PathBuf;

    #[test]
    #[ignore]
    fn export_real_profile_to_file() {
        let profiles_dir = PathBuf::from(std::env::var("STS2MM_REAL_PROFILES").expect("profiles"));
        let game = PathBuf::from(std::env::var("STS2MM_REAL_GAME").expect("game"));
        let out = PathBuf::from(std::env::var("STS2MM_REAL_PACK").expect("pack"));
        let stem = std::env::var("STS2MM_REAL_STEM").expect("stem");
        let started = std::time::Instant::now();
        match crate::export_import::export_profile_to_sts2pack_from_paths(
            &stem,
            &out,
            &profiles_dir,
            &game.join("mods"),
            &game.join("mods_disabled"),
        ) {
            Ok(()) => println!(
                "EXPORT OK elapsed={:?} bytes={}",
                started.elapsed(),
                std::fs::metadata(&out).unwrap().len()
            ),
            Err(e) => println!("EXPORT ERR elapsed={:?}: {}", started.elapsed(), e),
        }
    }
}

#[cfg(test)]
mod small_stack_export_tests {
    use std::fs;
    use std::path::Path;

    use chrono::Utc;
    use tempfile::TempDir;

    use crate::export_import::export_profile_to_sts2pack_from_paths;
    use crate::profiles::{save_profile, Profile, ProfileMod};

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    // On Windows the Tauri main thread has a 1 MB stack, and a synchronous
    // command runs on it. The bundler used to keep its copy buffer on the
    // stack, so exporting any mods crashed the whole app with a stack
    // overflow (0xc00000fd) at the first file. Run the export on a 1 MB
    // stack to keep that from coming back.
    #[test]
    fn export_survives_a_one_megabyte_stack() {
        std::thread::Builder::new()
            .name("small-stack-export".into())
            .stack_size(1024 * 1024)
            .spawn(|| {
                let tmp = TempDir::new().unwrap();
                let profiles_path = tmp.path().join("profiles");
                let mods_path = tmp.path().join("mods");
                let disabled_path = tmp.path().join("mods_disabled");
                fs::create_dir_all(&disabled_path).unwrap();
                write(
                    &mods_path.join("PocketMod/PocketMod.json"),
                    r#"{ "name": "PocketMod", "version": "1.0.0", "id": "pocket" }"#,
                );
                write(&mods_path.join("PocketMod/PocketMod.dll"), "fake dll");

                let profile = Profile {
                    id: crate::profiles::new_profile_id(),
                    name: "Pocket Pack".to_string(),
                    game_version: None,
                    created_by: None,
                    mods: vec![ProfileMod {
                        mod_version_id: None,
                        name: "PocketMod".to_string(),
                        version: "1.0.0".to_string(),
                        source: None,
                        hash: None,
                        files: vec!["PocketMod/PocketMod.dll".to_string()],
                        folder_name: Some("PocketMod".to_string()),
                        mod_id: Some("pocket".to_string()),
                        enabled: true,
                        bundle_url: None,
                        bundle_sha256: None,
                        bundle_members: Vec::new(),
                        bundle_member_ids: Vec::new(),
                    }],
                    created_at: Utc::now(),
                    updated_at: Utc::now(),
                    public: None,
                    mod_extras: Default::default(),
                };
                save_profile(&profile, &profiles_path).unwrap();

                let out = tmp.path().join("Pocket Pack.sts2loadout");
                export_profile_to_sts2pack_from_paths(
                    "Pocket Pack",
                    &out,
                    &profiles_path,
                    &mods_path,
                    &disabled_path,
                )
                .unwrap();
                assert!(fs::metadata(&out).unwrap().len() > 0);
            })
            .unwrap()
            .join()
            .unwrap();
    }
}
