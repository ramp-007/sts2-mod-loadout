use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::state::AppState;

const LOCAL_IMAGE_NAMES: &[&str] = &["mod_image", "preview", "thumbnail", "icon", "logo"];
const LOCAL_IMAGE_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
];
const LOCAL_IMAGE_MAX_BYTES: u64 = 512 * 1024;
const ALLOWED_IMAGE_HOSTS: &[&str] = &[
    "images.steamusercontent.com",
    "staticdelivery.nexusmods.com",
];
const WORKSHOP_DETAILS_URL: &str =
    "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/";
const WORKSHOP_BATCH: usize = 100;
const NEXUS_FETCHES_PER_CALL: usize = 20;
const CACHE_FILE: &str = "mod_thumbnails.json";
const CUSTOM_DIR: &str = "thumbnail_overrides";
const CUSTOM_MAX_BYTES: u64 = 2 * 1024 * 1024;
const CUSTOM_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("webp", "image/webp"),
];

#[derive(Debug, Clone, Deserialize)]
pub struct ThumbnailRequest {
    pub key: String,
    #[serde(default)]
    pub folder_name: Option<String>,
    #[serde(default)]
    pub workshop_item_id: Option<String>,
    #[serde(default)]
    pub workshop_time_updated: Option<i64>,
    #[serde(default)]
    pub nexus_url: Option<String>,
    #[serde(default)]
    pub custom_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Thumbnail {
    pub url: String,
    pub custom: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThumbnailSource {
    Custom,
    Local,
    Workshop,
    Nexus,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
struct ThumbnailCache {
    #[serde(default)]
    workshop: HashMap<String, WorkshopEntry>,
    #[serde(default)]
    nexus: HashMap<String, Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct WorkshopEntry {
    time_updated: Option<i64>,
    url: Option<String>,
}

fn single_segment(raw: Option<&str>) -> Option<&str> {
    let s = raw?.trim();
    if s.is_empty() || s == "." || s == ".." || s.contains('/') || s.contains('\\') {
        return None;
    }
    Some(s)
}

fn numeric_id(raw: Option<&str>) -> Option<&str> {
    let s = raw?.trim();
    (!s.is_empty() && s.chars().all(|c| c.is_ascii_digit())).then_some(s)
}

fn local_image_in(dir: &Path) -> Option<String> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut best: Option<(usize, PathBuf, &str)> = None;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(rank) = LOCAL_IMAGE_NAMES
            .iter()
            .position(|name| name.eq_ignore_ascii_case(stem))
        else {
            continue;
        };
        let Some((_, mime)) = LOCAL_IMAGE_TYPES
            .iter()
            .find(|(e, _)| e.eq_ignore_ascii_case(ext))
        else {
            continue;
        };
        let fits = entry
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0 && m.len() <= LOCAL_IMAGE_MAX_BYTES);
        if fits && best.as_ref().is_none_or(|(r, _, _)| rank < *r) {
            best = Some((rank, path, mime));
        }
    }
    let (_, path, mime) = best?;
    let bytes = std::fs::read(path).ok()?;
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

fn local_dirs(
    req: &ThumbnailRequest,
    mods_paths: &[PathBuf],
    workshop_dir: &(dyn Fn(&str) -> Option<PathBuf> + Sync),
) -> Vec<PathBuf> {
    let folder = single_segment(req.folder_name.as_deref());
    if let Some(id) = numeric_id(req.workshop_item_id.as_deref()) {
        let Some(root) = workshop_dir(id) else {
            return Vec::new();
        };
        let mut dirs = vec![root.clone()];
        if let Some(folder) = folder.filter(|f| *f != id) {
            dirs.push(root.join(folder));
        }
        return dirs;
    }
    folder
        .map(|f| mods_paths.iter().map(|base| base.join(f)).collect())
        .unwrap_or_default()
}

fn allowed_image_url(raw: &str) -> Option<url::Url> {
    let parsed = url::Url::parse(raw.trim()).ok()?;
    let host_ok = parsed
        .host_str()
        .is_some_and(|h| ALLOWED_IMAGE_HOSTS.contains(&h));
    (parsed.scheme() == "https" && host_ok).then_some(parsed)
}

fn sized_workshop_preview(raw: &str) -> Option<String> {
    let mut parsed = allowed_image_url(raw)?;
    parsed
        .query_pairs_mut()
        .clear()
        .append_pair("imw", "128")
        .append_pair("imh", "128")
        .append_pair("ima", "fit")
        .append_pair("impolicy", "Letterbox");
    Some(parsed.into())
}

fn workshop_form_body(ids: &[String]) -> String {
    let mut form = url::form_urlencoded::Serializer::new(String::new());
    form.append_pair("itemcount", &ids.len().to_string());
    for (i, id) in ids.iter().enumerate() {
        form.append_pair(&format!("publishedfileids[{i}]"), id);
    }
    form.finish()
}

fn parse_workshop_details(body: &[u8]) -> HashMap<String, Option<String>> {
    #[derive(Deserialize)]
    struct Envelope {
        response: Response,
    }
    #[derive(Deserialize)]
    struct Response {
        #[serde(default)]
        publishedfiledetails: Vec<Detail>,
    }
    #[derive(Deserialize)]
    struct Detail {
        publishedfileid: String,
        result: i64,
        #[serde(default)]
        preview_url: Option<String>,
    }
    let Ok(envelope) = serde_json::from_slice::<Envelope>(body) else {
        return HashMap::new();
    };
    envelope
        .response
        .publishedfiledetails
        .into_iter()
        .map(|d| {
            let url = (d.result == 1)
                .then_some(d.preview_url)
                .flatten()
                .and_then(|p| sized_workshop_preview(&p));
            (d.publishedfileid, url)
        })
        .collect()
}

fn nexus_cache_key(nexus_url: Option<&str>) -> Option<(String, String, u64)> {
    let (game, id) = crate::quick_add::resolve_nexus_url(nexus_url?.trim()).ok()?;
    Some((format!("{game}/{id}"), game, id))
}

fn custom_stem(key: &str) -> String {
    hex::encode(Sha256::digest(key.as_bytes()))
}

fn custom_image_in(dir: &Path, key: &str) -> Option<String> {
    let stem = custom_stem(key);
    CUSTOM_TYPES.iter().find_map(|(ext, mime)| {
        let bytes = std::fs::read(dir.join(format!("{stem}.{ext}"))).ok()?;
        Some(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
}

fn sniff_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

fn clear_custom_image(dir: &Path, key: &str) -> std::io::Result<()> {
    let stem = custom_stem(key);
    for (ext, _) in CUSTOM_TYPES {
        match std::fs::remove_file(dir.join(format!("{stem}.{ext}"))) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

fn store_custom_image(dir: &Path, key: &str, source: &Path) -> Result<(), String> {
    let size = std::fs::metadata(source)
        .map_err(|e| format!("read_failed: {e}"))?
        .len();
    if size > CUSTOM_MAX_BYTES {
        return Err("too_large".into());
    }
    let bytes = std::fs::read(source).map_err(|e| format!("read_failed: {e}"))?;
    let ext = sniff_image_ext(&bytes).ok_or_else(|| "not_an_image".to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| format!("write_failed: {e}"))?;
    let stem = custom_stem(key);
    let tmp = dir.join(format!("{stem}.tmp"));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("write_failed: {e}"))?;
    clear_custom_image(dir, key).map_err(|e| format!("write_failed: {e}"))?;
    std::fs::rename(&tmp, dir.join(format!("{stem}.{ext}")))
        .map_err(|e| format!("write_failed: {e}"))
}

fn load_cache(path: &Path) -> ThumbnailCache {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_cache(path: &Path, cache: &ThumbnailCache) {
    let Ok(json) = serde_json::to_vec(cache) else {
        return;
    };
    if let Err(e) = std::fs::write(path, json) {
        log::warn!(
            "Could not save mod thumbnail cache {}: {}",
            path.display(),
            e
        );
    }
}

struct Resolver<'a> {
    requests: &'a [ThumbnailRequest],
    cache: ThumbnailCache,
    found: HashMap<String, (String, ThumbnailSource)>,
}

impl<'a> Resolver<'a> {
    fn new(requests: &'a [ThumbnailRequest], cache: ThumbnailCache) -> Self {
        Self {
            requests,
            cache,
            found: HashMap::new(),
        }
    }

    fn pending(&self) -> impl Iterator<Item = &'a ThumbnailRequest> + '_ {
        self.requests
            .iter()
            .filter(|r| !self.found.contains_key(&r.key))
    }

    fn resolve_custom(&mut self, dir: &Path) {
        let hits: Vec<(String, String)> = self
            .pending()
            .filter_map(|req| {
                let key = req.custom_key.as_deref().filter(|k| !k.is_empty())?;
                Some((req.key.clone(), custom_image_in(dir, key)?))
            })
            .collect();
        for (key, url) in hits {
            self.found.insert(key, (url, ThumbnailSource::Custom));
        }
    }

    fn resolve_local(
        &mut self,
        mods_paths: &[PathBuf],
        workshop_dir: &(dyn Fn(&str) -> Option<PathBuf> + Sync),
    ) {
        let hits: Vec<(String, String)> = self
            .pending()
            .filter_map(|req| {
                let url = local_dirs(req, mods_paths, workshop_dir)
                    .iter()
                    .find_map(|dir| local_image_in(dir))?;
                Some((req.key.clone(), url))
            })
            .collect();
        for (key, url) in hits {
            self.found.insert(key, (url, ThumbnailSource::Local));
        }
    }

    fn workshop_ids_to_fetch(&self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .pending()
            .filter_map(|r| {
                let id = numeric_id(r.workshop_item_id.as_deref())?;
                let fresh = self
                    .cache
                    .workshop
                    .get(id)
                    .is_some_and(|e| e.time_updated == r.workshop_time_updated);
                (!fresh).then(|| id.to_string())
            })
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }

    fn record_workshop(&mut self, fetched: HashMap<String, Option<String>>) {
        for req in self.requests {
            let Some(id) = numeric_id(req.workshop_item_id.as_deref()) else {
                continue;
            };
            if let Some(url) = fetched.get(id) {
                self.cache.workshop.insert(
                    id.to_string(),
                    WorkshopEntry {
                        time_updated: req.workshop_time_updated,
                        url: url.clone(),
                    },
                );
            }
        }
    }

    fn apply_workshop(&mut self) {
        let hits: Vec<(String, String)> = self
            .pending()
            .filter_map(|r| {
                let id = numeric_id(r.workshop_item_id.as_deref())?;
                let url = self.cache.workshop.get(id)?.url.clone()?;
                Some((r.key.clone(), url))
            })
            .collect();
        for (key, url) in hits {
            self.found.insert(key, (url, ThumbnailSource::Workshop));
        }
    }

    fn nexus_to_fetch(&self) -> Vec<(String, String, u64)> {
        let mut seen = std::collections::HashSet::new();
        self.pending()
            .filter_map(|r| nexus_cache_key(r.nexus_url.as_deref()))
            .filter(|(key, _, _)| !self.cache.nexus.contains_key(key) && seen.insert(key.clone()))
            .take(NEXUS_FETCHES_PER_CALL)
            .collect()
    }

    fn apply_nexus(&mut self) {
        let hits: Vec<(String, String)> = self
            .pending()
            .filter_map(|r| {
                let (key, _, _) = nexus_cache_key(r.nexus_url.as_deref())?;
                let url = self.cache.nexus.get(&key)?.clone()?;
                Some((r.key.clone(), url))
            })
            .collect();
        for (key, url) in hits {
            self.found.insert(key, (url, ThumbnailSource::Nexus));
        }
    }
}

async fn fetch_workshop_details(ids: &[String]) -> HashMap<String, Option<String>> {
    let mut out = HashMap::new();
    if ids.is_empty() || crate::qa_cassette::is_active() {
        return out;
    }
    let Ok(client) = crate::http::https_client_builder()
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(5))
        .build()
    else {
        return out;
    };
    for chunk in ids.chunks(WORKSHOP_BATCH) {
        let sent = client
            .post(WORKSHOP_DETAILS_URL)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(workshop_form_body(chunk))
            .send()
            .await
            .and_then(|r| r.error_for_status());
        let body = match sent {
            Ok(resp) => resp.bytes().await,
            Err(e) => Err(e),
        };
        match body {
            Ok(bytes) => out.extend(parse_workshop_details(&bytes)),
            Err(e) => {
                log::debug!("Workshop thumbnail lookup failed: {}", e);
                break;
            }
        }
    }
    out
}

async fn resolve_thumbnails(
    requests: &[ThumbnailRequest],
    mods_paths: &[PathBuf],
    cache_file: &Path,
    custom_dir: &Path,
    nexus_api_key: Option<&str>,
    workshop_dir: &(dyn Fn(&str) -> Option<PathBuf> + Sync),
) -> HashMap<String, (String, ThumbnailSource)> {
    let initial = load_cache(cache_file);
    let mut resolver = Resolver::new(requests, initial.clone());
    resolver.resolve_custom(custom_dir);
    let fetched = fetch_workshop_details(&resolver.workshop_ids_to_fetch()).await;
    resolver.record_workshop(fetched);
    resolver.apply_workshop();
    resolver.resolve_local(mods_paths, workshop_dir);

    if let Some(key) = nexus_api_key.filter(|k| !k.trim().is_empty()) {
        let wanted = resolver.nexus_to_fetch();
        if !wanted.is_empty() {
            let client = crate::nexus::NexusClient::new(key);
            for (cache_key, game, id) in wanted {
                if let Ok(info) = client.get_mod_info(&game, id).await {
                    let url = info
                        .picture_url
                        .as_deref()
                        .and_then(allowed_image_url)
                        .map(String::from);
                    resolver.cache.nexus.insert(cache_key, url);
                }
            }
        }
    }
    resolver.apply_nexus();

    if resolver.cache != initial {
        save_cache(cache_file, &resolver.cache);
    }
    resolver.found
}

#[tauri::command]
pub async fn get_mod_thumbnails(
    requests: Vec<ThumbnailRequest>,
    state: tauri::State<'_, AppState>,
) -> std::result::Result<HashMap<String, Thumbnail>, String> {
    let (mods_paths, cache_file, custom_dir, nexus_api_key) = {
        let s = state.lock().map_err(|e| e.to_string())?;
        let mods_paths: Vec<PathBuf> = [s.mods_path.clone(), s.disabled_mods_path.clone()]
            .into_iter()
            .flatten()
            .collect();
        (
            mods_paths,
            s.cache_path.join(CACHE_FILE),
            s.config_path.join(CUSTOM_DIR),
            s.nexus_api_key.clone(),
        )
    };
    let found = resolve_thumbnails(
        &requests,
        &mods_paths,
        &cache_file,
        &custom_dir,
        nexus_api_key.as_deref(),
        &crate::mods::workshop::workshop_item_dir,
    )
    .await;
    Ok(found
        .into_iter()
        .map(|(k, (url, source))| {
            let custom = source == ThumbnailSource::Custom;
            (k, Thumbnail { url, custom })
        })
        .collect())
}

fn custom_dir(state: &tauri::State<'_, AppState>) -> std::result::Result<PathBuf, String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    Ok(s.config_path.join(CUSTOM_DIR))
}

#[tauri::command]
pub fn set_custom_mod_thumbnail(
    custom_key: String,
    source_path: String,
    state: tauri::State<'_, AppState>,
) -> std::result::Result<(), String> {
    if custom_key.is_empty() {
        return Err("missing_key".into());
    }
    store_custom_image(&custom_dir(&state)?, &custom_key, Path::new(&source_path))
}

#[tauri::command]
pub fn clear_custom_mod_thumbnail(
    custom_key: String,
    state: tauri::State<'_, AppState>,
) -> std::result::Result<(), String> {
    clear_custom_image(&custom_dir(&state)?, &custom_key).map_err(|e| format!("write_failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(key: &str) -> ThumbnailRequest {
        ThumbnailRequest {
            key: key.to_string(),
            folder_name: None,
            workshop_item_id: None,
            workshop_time_updated: None,
            nexus_url: None,
            custom_key: None,
        }
    }

    fn png(dir: &Path, name: &str, len: usize) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(name), vec![7u8; len]).unwrap();
    }

    fn no_workshop(_: &str) -> Option<PathBuf> {
        None
    }

    #[test]
    fn local_mod_folder_image_becomes_a_data_url() {
        let temp = tempfile::tempdir().unwrap();
        let mods = temp.path().join("mods");
        png(&mods.join("Cool"), "mod_image.png", 3);
        let r = ThumbnailRequest {
            folder_name: Some("Cool".into()),
            ..req("a")
        };
        let mut resolver = Resolver::new(std::slice::from_ref(&r), ThumbnailCache::default());
        resolver.resolve_local(&[mods], &no_workshop);
        let (url, source) = resolver.found.get("a").unwrap();
        assert_eq!(*source, ThumbnailSource::Local);
        assert_eq!(url, "data:image/png;base64,BwcH");
    }

    #[test]
    fn workshop_picture_wins_over_the_item_folder_image() {
        let temp = tempfile::tempdir().unwrap();
        let item = temp.path().join("123");
        png(&item, "mod_image.png", 3);
        let item_for_lookup = item.clone();
        let workshop_dir = move |_: &str| Some(item_for_lookup.clone());
        let with_id = |key: &str| ThumbnailRequest {
            workshop_item_id: Some("123".into()),
            ..req(key)
        };
        let requests = [with_id("a")];
        let mut cache = ThumbnailCache::default();
        cache.workshop.insert(
            "123".into(),
            WorkshopEntry {
                time_updated: None,
                url: Some("https://images.steamusercontent.com/ugc/1/".into()),
            },
        );
        let mut resolver = Resolver::new(&requests, cache);
        resolver.apply_workshop();
        resolver.resolve_local(&[], &workshop_dir);
        assert_eq!(resolver.found.get("a").unwrap().1, ThumbnailSource::Workshop);

        let mut offline = Resolver::new(&requests, ThumbnailCache::default());
        offline.apply_workshop();
        offline.resolve_local(&[], &workshop_dir);
        assert_eq!(offline.found.get("a").unwrap().1, ThumbnailSource::Local);
    }

    #[test]
    fn local_lookup_prefers_mod_image_and_skips_oversized_and_nested_art() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("mods").join("Cool");
        png(&dir, "Icon.PNG", 2);
        png(&dir, "mod_image.png", (LOCAL_IMAGE_MAX_BYTES + 1) as usize);
        png(&dir.join("art"), "mod_image.png", 1);
        assert_eq!(
            local_image_in(&dir).as_deref(),
            Some("data:image/png;base64,Bwc=")
        );
    }

    #[test]
    fn folder_names_that_escape_the_mods_folder_are_ignored() {
        let temp = tempfile::tempdir().unwrap();
        png(temp.path(), "mod_image.png", 1);
        let mods = temp.path().join("mods");
        for bad in ["..", "../", "a/..", "."] {
            let r = ThumbnailRequest {
                folder_name: Some(bad.into()),
                ..req("a")
            };
            assert!(
                local_dirs(&r, std::slice::from_ref(&mods), &no_workshop).is_empty(),
                "{bad}"
            );
        }
    }

    #[test]
    fn workshop_rows_look_in_the_item_folder_not_the_mods_folder() {
        let temp = tempfile::tempdir().unwrap();
        let mods = temp.path().join("mods");
        png(&mods.join("BaseLib"), "mod_image.png", 1);
        let item = temp.path().join("workshop").join("123");
        png(&item, "icon.png", 2);
        let r = ThumbnailRequest {
            folder_name: Some("BaseLib".into()),
            workshop_item_id: Some("123".into()),
            ..req("a")
        };
        let item_for = |id: &str| (id == "123").then(|| item.clone());
        let mut resolver = Resolver::new(std::slice::from_ref(&r), ThumbnailCache::default());
        resolver.resolve_local(&[mods], &item_for);
        assert_eq!(resolver.found["a"].0, "data:image/png;base64,Bwc=");
    }

    #[test]
    fn workshop_details_keep_only_live_items_on_the_steam_image_host() {
        let body = br#"{"response":{"result":1,"resultcount":3,"publishedfiledetails":[
            {"publishedfileid":"1","result":1,"preview_url":"https://images.steamusercontent.com/ugc/1/ABC/"},
            {"publishedfileid":"2","result":9},
            {"publishedfileid":"3","result":1,"preview_url":"https://evil.example/x.png"}
        ]}}"#;
        let parsed = parse_workshop_details(body);
        assert_eq!(
            parsed["1"].as_deref(),
            Some("https://images.steamusercontent.com/ugc/1/ABC/?imw=128&imh=128&ima=fit&impolicy=Letterbox")
        );
        assert_eq!(parsed["2"], None);
        assert_eq!(parsed["3"], None);
        assert!(parse_workshop_details(b"not json").is_empty());
    }

    #[test]
    fn workshop_form_names_every_id() {
        let body = workshop_form_body(&["11".into(), "22".into()]);
        assert_eq!(
            body,
            "itemcount=2&publishedfileids%5B0%5D=11&publishedfileids%5B1%5D=22"
        );
    }

    #[test]
    fn workshop_cache_is_reused_until_the_item_updates() {
        let mut cache = ThumbnailCache::default();
        cache.workshop.insert(
            "5".into(),
            WorkshopEntry {
                time_updated: Some(100),
                url: Some("https://images.steamusercontent.com/ugc/5/".into()),
            },
        );
        let same = ThumbnailRequest {
            workshop_item_id: Some("5".into()),
            workshop_time_updated: Some(100),
            ..req("same")
        };
        let mut resolver = Resolver::new(std::slice::from_ref(&same), cache.clone());
        assert!(resolver.workshop_ids_to_fetch().is_empty());
        resolver.apply_workshop();
        assert_eq!(resolver.found["same"].1, ThumbnailSource::Workshop);

        let newer = ThumbnailRequest {
            workshop_time_updated: Some(200),
            ..same
        };
        let resolver = Resolver::new(std::slice::from_ref(&newer), cache);
        assert_eq!(resolver.workshop_ids_to_fetch(), vec!["5".to_string()]);
    }

    #[test]
    fn local_image_wins_over_workshop_and_nexus() {
        let temp = tempfile::tempdir().unwrap();
        let item = temp.path().join("9");
        png(&item, "mod_image.png", 1);
        let mut cache = ThumbnailCache::default();
        cache.workshop.insert(
            "9".into(),
            WorkshopEntry {
                time_updated: None,
                url: Some("https://images.steamusercontent.com/ugc/9/".into()),
            },
        );
        let r = ThumbnailRequest {
            workshop_item_id: Some("9".into()),
            ..req("w")
        };
        let item_for = |_: &str| Some(item.clone());
        let mut resolver = Resolver::new(std::slice::from_ref(&r), cache);
        resolver.resolve_local(&[], &item_for);
        resolver.apply_workshop();
        assert_eq!(resolver.found["w"].1, ThumbnailSource::Local);
    }

    #[test]
    fn nexus_picture_is_used_from_cache_and_unknown_mods_are_queued_once() {
        let mut cache = ThumbnailCache::default();
        cache.nexus.insert(
            "slaythespire2/7".into(),
            Some("https://staticdelivery.nexusmods.com/mods/1/images/7.png".into()),
        );
        let known = ThumbnailRequest {
            nexus_url: Some("https://www.nexusmods.com/slaythespire2/mods/7".into()),
            ..req("known")
        };
        let unknown_a = ThumbnailRequest {
            nexus_url: Some("https://www.nexusmods.com/slaythespire2/mods/8".into()),
            ..req("u1")
        };
        let unknown_b = ThumbnailRequest {
            key: "u2".into(),
            ..unknown_a.clone()
        };
        let requests = [known, unknown_a, unknown_b];
        let mut resolver = Resolver::new(&requests, cache);
        assert_eq!(
            resolver.nexus_to_fetch(),
            vec![(
                "slaythespire2/8".to_string(),
                "slaythespire2".to_string(),
                8
            )]
        );
        resolver.apply_nexus();
        assert_eq!(resolver.found["known"].1, ThumbnailSource::Nexus);
        assert!(!resolver.found.contains_key("u1"));
    }

    #[test]
    fn nexus_pictures_on_other_hosts_are_dropped() {
        assert!(allowed_image_url("https://staticdelivery.nexusmods.com/a.png").is_some());
        assert!(allowed_image_url("http://staticdelivery.nexusmods.com/a.png").is_none());
        assert!(allowed_image_url("https://tracker.example/a.png").is_none());
    }

    #[test]
    fn cache_round_trips_through_disk_and_tolerates_garbage() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join(CACHE_FILE);
        assert_eq!(load_cache(&file), ThumbnailCache::default());
        let mut cache = ThumbnailCache::default();
        cache.nexus.insert("g/1".into(), None);
        save_cache(&file, &cache);
        assert_eq!(load_cache(&file), cache);
        std::fs::write(&file, b"{broken").unwrap();
        assert_eq!(load_cache(&file), ThumbnailCache::default());
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";
    const JPG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2];

    fn picked(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    async fn resolve_with_custom(
        requests: &[ThumbnailRequest],
        mods: &Path,
        custom: &Path,
    ) -> HashMap<String, (String, ThumbnailSource)> {
        resolve_thumbnails(
            requests,
            &[mods.to_path_buf()],
            &custom.with_file_name("cache.json"),
            custom,
            None,
            &no_workshop,
        )
        .await
    }

    #[tokio::test]
    async fn custom_picture_beats_the_mod_folder_and_outlives_the_picked_file() {
        let temp = tempfile::tempdir().unwrap();
        let mods = temp.path().join("mods");
        png(&mods.join("Cool"), "mod_image.png", 3);
        let custom = temp.path().join(CUSTOM_DIR);
        let source = picked(&temp.path().join("pictures"), "mine.png", PNG);
        store_custom_image(&custom, "mod_id:cool", &source).unwrap();
        std::fs::remove_file(&source).unwrap();

        let r = ThumbnailRequest {
            folder_name: Some("Cool".into()),
            custom_key: Some("mod_id:cool".into()),
            ..req("row-1")
        };
        let found = resolve_with_custom(&[r], &mods, &custom).await;
        let (url, source) = found.get("row-1").unwrap();
        assert_eq!(*source, ThumbnailSource::Custom);
        let expected = base64::engine::general_purpose::STANDARD.encode(PNG);
        assert_eq!(url, &format!("data:image/png;base64,{expected}"));
    }

    #[tokio::test]
    async fn clearing_the_custom_picture_falls_back_and_can_repeat() {
        let temp = tempfile::tempdir().unwrap();
        let mods = temp.path().join("mods");
        png(&mods.join("Cool"), "mod_image.png", 3);
        let custom = temp.path().join(CUSTOM_DIR);
        let source = picked(temp.path(), "mine.png", PNG);
        store_custom_image(&custom, "mod_id:cool", &source).unwrap();

        clear_custom_image(&custom, "mod_id:cool").unwrap();
        clear_custom_image(&custom, "mod_id:cool").unwrap();

        assert_eq!(std::fs::read_dir(&custom).unwrap().count(), 0);
        let r = ThumbnailRequest {
            folder_name: Some("Cool".into()),
            custom_key: Some("mod_id:cool".into()),
            ..req("row-1")
        };
        let found = resolve_with_custom(&[r], &mods, &custom).await;
        assert_eq!(found.get("row-1").unwrap().1, ThumbnailSource::Local);
    }

    #[test]
    fn a_new_custom_picture_replaces_the_old_one_of_another_type() {
        let temp = tempfile::tempdir().unwrap();
        let custom = temp.path().join(CUSTOM_DIR);
        store_custom_image(&custom, "k", &picked(temp.path(), "a.png", PNG)).unwrap();
        store_custom_image(&custom, "k", &picked(temp.path(), "b.jpeg", JPG)).unwrap();

        assert_eq!(std::fs::read_dir(&custom).unwrap().count(), 1);
        let url = custom_image_in(&custom, "k").unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,"), "{url}");
    }

    #[test]
    fn custom_pictures_are_checked_by_content_and_size() {
        let temp = tempfile::tempdir().unwrap();
        let custom = temp.path().join(CUSTOM_DIR);
        let fake = picked(temp.path(), "fake.png", b"not an image");
        assert_eq!(
            store_custom_image(&custom, "k", &fake).unwrap_err(),
            "not_an_image"
        );
        let mut big = PNG.to_vec();
        big.resize(CUSTOM_MAX_BYTES as usize + 1, 0);
        let big = picked(temp.path(), "big.png", &big);
        assert_eq!(
            store_custom_image(&custom, "k", &big).unwrap_err(),
            "too_large"
        );
        let webp = picked(temp.path(), "ok.webp", b"RIFF\0\0\0\0WEBPVP8 ");
        store_custom_image(&custom, "k", &webp).unwrap();
        assert!(custom_image_in(&custom, "k")
            .unwrap()
            .starts_with("data:image/webp;"));
    }

    #[test]
    fn custom_keys_cannot_write_outside_the_picture_folder() {
        let temp = tempfile::tempdir().unwrap();
        let custom = temp.path().join("store").join(CUSTOM_DIR);
        let source = picked(temp.path(), "mine.png", PNG);
        store_custom_image(&custom, "../../escape", &source).unwrap();
        let names: Vec<String> = std::fs::read_dir(&custom)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names.len(), 1);
        assert!(names[0].ends_with(".png") && !names[0].contains(".."));
        assert_eq!(
            std::fs::read_dir(temp.path().join("store"))
                .unwrap()
                .count(),
            1
        );
    }

    #[tokio::test]
    #[ignore = "reads the real Steam library and calls the Steam Web API"]
    async fn real_steam_library_thumbnail_sources() {
        let mods = crate::mods::workshop::scan_workshop_mods();
        let requests: Vec<ThumbnailRequest> = mods
            .iter()
            .enumerate()
            .map(|(i, m)| ThumbnailRequest {
                key: format!("{i}"),
                folder_name: m.folder_name.clone(),
                workshop_item_id: m.workshop_item_id.clone(),
                workshop_time_updated: m.workshop_time_updated,
                nexus_url: m.nexus_url.clone(),
                custom_key: None,
            })
            .collect();
        let temp = tempfile::tempdir().unwrap();
        let found = resolve_thumbnails(
            &requests,
            &[],
            &temp.path().join(CACHE_FILE),
            &temp.path().join(CUSTOM_DIR),
            None,
            &crate::mods::workshop::workshop_item_dir,
        )
        .await;
        let mut payload = 0usize;
        println!("| mod | folder_name | workshop_item_id | source | bytes |");
        println!("|---|---|---|---|---|");
        for (i, m) in mods.iter().enumerate() {
            let hit = found.get(&format!("{i}"));
            payload += hit.map_or(0, |(u, _)| u.len());
            println!(
                "| {} | {} | {} | {} | {} |",
                m.name,
                m.folder_name.as_deref().unwrap_or("-"),
                m.workshop_item_id.as_deref().unwrap_or("-"),
                hit.map_or("tile".to_string(), |(_, s)| format!("{s:?}")),
                hit.map_or(0, |(u, _)| u.len()),
            );
        }
        println!(
            "mods={} resolved={} payload_bytes={}",
            mods.len(),
            found.len(),
            payload
        );
    }
}
