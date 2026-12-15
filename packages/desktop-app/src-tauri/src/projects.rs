//! Native project-shell helpers for the project registry: path checks, a
//! deterministic file fingerprint used for stale detection, and a debounced
//! recursive file watcher for the open project.
//!
//! No analysis logic lives here: the fingerprint only answers "did files
//! change since the last scan?" and the watcher only emits a single
//! `project-fs-changed` event after a quiet period.

use std::path::{Component, Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

/// Directories that are generated or not part of the shipped source. Kept in
/// sync with the analyzer's exclusion list (`src/analysis/listProjectFiles.ts`)
/// plus `.xrea`, which holds this app's own build output.
const IGNORED_DIRECTORIES: &[&str] = &[
    ".git",
    ".turbo",
    ".next",
    ".cache",
    ".xrea",
    "build",
    "coverage",
    "dist",
    "node_modules",
    "out",
    "target",
    "vendor",
];

/// Upper bound for one fingerprint walk so a pathological tree cannot hang
/// the command forever.
const MAX_WALK_ENTRIES: usize = 50_000;

/// Quiet period after the last filesystem event before the frontend is told.
const DEBOUNCE: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFingerprint {
    pub exists: bool,
    pub is_directory: bool,
    pub file_count: u64,
    pub total_bytes: u64,
    pub newest_mtime_ms: u64,
    /// FNV-1a over each file's relative path, size, and mtime.
    pub digest: String,
    /// True when the walk stopped at `MAX_WALK_ENTRIES`: the digest then
    /// covers only part of the tree and must never be treated as a
    /// complete snapshot of the project.
    pub truncated: bool,
}

impl ProjectFingerprint {
    fn missing() -> Self {
        Self {
            exists: false,
            is_directory: false,
            file_count: 0,
            total_bytes: 0,
            newest_mtime_ms: 0,
            digest: String::new(),
            truncated: false,
        }
    }
}

fn is_ignored(relative: &Path) -> bool {
    relative.components().any(|component| match component {
        Component::Normal(name) => IGNORED_DIRECTORIES
            .iter()
            .any(|ignored| name.eq_ignore_ascii_case(ignored)),
        _ => false,
    })
}

fn mtime_nanos(metadata: &std::fs::Metadata) -> u128 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0)
}

const FNV_OFFSET: u64 = 0xcbf29ce484222325;
const FNV_PRIME: u64 = 0x100000001b3;

fn fnv1a_update(state: &mut u64, bytes: &[u8]) {
    for byte in bytes {
        *state ^= u64::from(*byte);
        *state = state.wrapping_mul(FNV_PRIME);
    }
}

fn fingerprint_blocking(root: &Path) -> Result<ProjectFingerprint, String> {
    let metadata = match std::fs::metadata(root) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(ProjectFingerprint::missing()),
    };
    if !metadata.is_dir() {
        return Ok(ProjectFingerprint {
            exists: true,
            is_directory: false,
            ..ProjectFingerprint::missing()
        });
    }

    let mut stack = vec![root.to_path_buf()];
    let mut file_count: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut newest_mtime_ms: u64 = 0;
    let mut digest: u64 = FNV_OFFSET;
    let mut visited: usize = 0;
    let mut truncated = false;

    while let Some(directory) = stack.pop() {
        if visited >= MAX_WALK_ENTRIES {
            truncated = true;
            break;
        }
        // Unlike a deleted subdirectory, a read error here means the digest
        // would silently omit files: fail the walk instead so the caller
        // treats the result as unknown rather than current.
        let entries = std::fs::read_dir(&directory)
            .map_err(|error| format!("Could not read {}: {error}", directory.display()))?;
        let mut entries: Vec<_> = entries
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("Could not list {}: {error}", directory.display()))?;
        entries.sort_by_key(|entry| entry.file_name());

        for entry in entries {
            visited += 1;
            if visited >= MAX_WALK_ENTRIES {
                truncated = true;
                break;
            }
            let path = entry.path();
            let relative = path.strip_prefix(root).unwrap_or(&path);
            if is_ignored(relative) {
                continue;
            }
            let file_type = entry
                .file_type()
                .map_err(|error| format!("Could not inspect {}: {error}", path.display()))?;
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                stack.push(path);
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let file_metadata = entry.metadata().map_err(|error| {
                format!("Could not read metadata for {}: {error}", path.display())
            })?;
            let size = file_metadata.len();
            let modified_nanos = mtime_nanos(&file_metadata);
            file_count += 1;
            total_bytes = total_bytes.saturating_add(size);
            newest_mtime_ms = newest_mtime_ms.max((modified_nanos / 1_000_000) as u64);

            let relative_text = relative.to_string_lossy().replace('\\', "/");
            fnv1a_update(&mut digest, relative_text.as_bytes());
            fnv1a_update(&mut digest, &size.to_le_bytes());
            // Nanosecond precision: a same-size edit within the same
            // millisecond must still move the fingerprint.
            fnv1a_update(&mut digest, &modified_nanos.to_le_bytes());
        }
    }

    Ok(ProjectFingerprint {
        exists: true,
        is_directory: true,
        file_count,
        total_bytes,
        newest_mtime_ms,
        digest: format!("{digest:016x}"),
        truncated,
    })
}

/// Returns whether `path` currently resolves to a readable directory.
#[tauri::command]
pub fn path_is_directory(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Opens a registered project folder in the OS file manager. Only existing
/// directories are revealed, so a stale registry row cannot launch an
/// arbitrary path. The child is spawned, not waited on: the Windows
/// `explorer` process returns a nonzero exit code even when it succeeds.
#[tauri::command]
pub async fn reveal_project(path: String) -> Result<(), String> {
    let candidate = PathBuf::from(&path);
    if !candidate.is_dir() {
        return Err("The project folder no longer exists.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let mut child = std::process::Command::new("explorer")
            .arg(&candidate)
            .spawn()
            .map_err(|error| format!("Could not open the project folder: {error}"))?;
        // Explorer reports failure even when it opened the folder, so its
        // status is meaningless; reap it off-thread and keep the command
        // responsive without leaking an unreaped process handle.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        #[cfg(target_os = "macos")]
        let launcher = "open";
        #[cfg(all(unix, not(target_os = "macos")))]
        let launcher = "xdg-open";

        // Unlike Explorer, these launchers return a meaningful status, so a
        // failure is reported through the command result instead of dropped.
        // `status()` blocks until the launcher exits, so it runs off Tauri's
        // main thread.
        tauri::async_runtime::spawn_blocking(move || {
            let status = std::process::Command::new(launcher)
                .arg(&candidate)
                .status()
                .map_err(|error| format!("Could not open the project folder: {error}"))?;
            if !status.success() {
                return Err(format!(
                    "Could not open the project folder: {launcher} exited with {status}."
                ));
            }
            Ok(())
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

/// Fingerprints the project tree without following symlinks or walking
/// generated directories. Async so a large project does not block the UI.
#[tauri::command]
pub async fn project_fingerprint(root: String) -> Result<ProjectFingerprint, String> {
    tauri::async_runtime::spawn_blocking(move || fingerprint_blocking(Path::new(&root)))
        .await
        .map_err(|error| error.to_string())?
}

struct ActiveWatch {
    // Held only to keep the OS watch alive; dropping it stops the events.
    _watcher: RecommendedWatcher,
}

fn watch_slot() -> &'static Mutex<Option<ActiveWatch>> {
    static SLOT: OnceLock<Mutex<Option<ActiveWatch>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

/// Watches `root` recursively, replacing any previous watch. Filesystem
/// events are coalesced for `DEBOUNCE` and then emitted once as
/// `project-fs-changed` with the watched root. Generated directories are
/// ignored so a build or protect pass does not flag the project stale.
#[tauri::command]
pub fn watch_project(app: AppHandle, root: String) -> Result<(), String> {
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err("The project folder no longer exists.".to_string());
    }

    let mut slot = watch_slot()
        .lock()
        .map_err(|_| "Project watch state is unavailable.".to_string())?;
    // Drop the previous watcher first: its callback sender disconnects and
    // its debounce thread exits after at most one quiet period.
    *slot = None;

    let (sender, receiver) = mpsc::channel::<PathBuf>();
    let filter_root = root_path.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event {
            for path in event.paths {
                // Filter before enqueueing: generated trees such as dist or
                // node_modules must not restart the debounce timer.
                let relevant = path
                    .strip_prefix(&filter_root)
                    .map(|relative| !is_ignored(relative))
                    .unwrap_or(false);
                if relevant {
                    let _ = sender.send(path);
                }
            }
        }
    })
    .map_err(|error| format!("Could not watch the project: {error}"))?;

    watcher
        .watch(&root_path, RecursiveMode::Recursive)
        .map_err(|error| format!("Could not watch the project: {error}"))?;

    let debounce_root = root_path.clone();
    thread::spawn(move || {
        // Coalesce bursts: wait for the first relevant event, then keep
        // draining until the channel is quiet for DEBOUNCE. Paths are already
        // filtered, so nothing needs to be retained beyond the timer. A
        // disconnected channel means the watcher was replaced and this
        // thread is done.
        while receiver.recv().is_ok() {
            loop {
                match receiver.recv_timeout(DEBOUNCE) {
                    Ok(_) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            let _ = app.emit(
                "project-fs-changed",
                serde_json::json!({ "root": debounce_root.to_string_lossy() }),
            );
        }
    });

    *slot = Some(ActiveWatch { _watcher: watcher });
    Ok(())
}

/// Saves a risk score and the denormalized project summary that mirrors it
/// in one transaction on a single pooled connection, returning the new score
/// id. The frontend registry owns the computed values; this only keeps the
/// two writes atomic (a failed update rolls the insert back).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn record_project_score(
    db_instances: tauri::State<'_, tauri_plugin_sql::DbInstances>,
    project_id: i64,
    score: i64,
    score_before: Option<i64>,
    trigger: String,
    recorded_at: String,
    findings_critical: i64,
    findings_high: i64,
    findings_medium: i64,
    findings_low: i64,
    sensitive_files: i64,
    unprotected_sensitive_files: i64,
    shield_active: bool,
    protection_status: String,
) -> Result<i64, String> {
    let instances = db_instances.0.read().await;
    let pool = match instances.get("sqlite:xrea.db") {
        Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => pool,
        None => return Err("The project database is not open.".to_string()),
    };

    let mut transaction = pool.begin().await.map_err(|error| error.to_string())?;
    let inserted = sqlx::query(
        r#"INSERT INTO risk_scores (
             project_id, score, score_before, trigger, recorded_at,
             findings_critical, findings_high, findings_medium, findings_low,
             sensitive_files, unprotected_sensitive_files, shield_active
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
    )
    .bind(project_id)
    .bind(score)
    .bind(score_before)
    .bind(trigger.as_str())
    .bind(recorded_at.as_str())
    .bind(findings_critical)
    .bind(findings_high)
    .bind(findings_medium)
    .bind(findings_low)
    .bind(sensitive_files)
    .bind(unprotected_sensitive_files)
    .bind(shield_active)
    .execute(&mut *transaction)
    .await
    .map_err(|error| error.to_string())?;

    let updated = sqlx::query(
        r#"UPDATE projects SET
             last_risk_score = ?,
             last_scan_at = CASE WHEN ? = 'scan' THEN ? ELSE last_scan_at END,
             protection_status = ?,
             shield_active = ?
           WHERE id = ?"#,
    )
    .bind(score)
    .bind(trigger.as_str())
    .bind(recorded_at.as_str())
    .bind(protection_status.as_str())
    .bind(shield_active)
    .bind(project_id)
    .execute(&mut *transaction)
    .await
    .map_err(|error| error.to_string())?;

    if updated.rows_affected() == 0 {
        // Dropping the transaction rolls the score insert back.
        return Err("The project is no longer registered.".to_string());
    }
    transaction
        .commit()
        .await
        .map_err(|error| error.to_string())?;
    Ok(inserted.last_insert_rowid())
}

/// One project's sidebar placement: group membership and explicit order.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPlacement {
    id: i64,
    group_id: Option<i64>,
    sort_order: i64,
}

/// Persists a whole drag-and-drop arrangement in one transaction on one
/// pooled connection: any failed update rolls every membership/order change
/// back, success commits them together.
#[tauri::command]
pub async fn arrange_projects(
    db_instances: tauri::State<'_, tauri_plugin_sql::DbInstances>,
    arrangement: Vec<ProjectPlacement>,
) -> Result<(), String> {
    let instances = db_instances.0.read().await;
    let pool = match instances.get("sqlite:xrea.db") {
        Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => pool,
        None => return Err("The project database is not open.".to_string()),
    };

    let mut transaction = pool.begin().await.map_err(|error| error.to_string())?;
    for placement in arrangement {
        sqlx::query("UPDATE projects SET group_id = ?, sort_order = ? WHERE id = ?")
            .bind(placement.group_id)
            .bind(placement.sort_order)
            .bind(placement.id)
            .execute(&mut *transaction)
            .await
            .map_err(|error| error.to_string())?;
    }
    transaction.commit().await.map_err(|error| error.to_string())
}

/// Deletes a group and ungroups its projects atomically. The explicit
/// UPDATE keeps connections that do not enforce foreign keys correct.
#[tauri::command]
pub async fn delete_project_group(
    db_instances: tauri::State<'_, tauri_plugin_sql::DbInstances>,
    group_id: i64,
) -> Result<(), String> {
    let instances = db_instances.0.read().await;
    let pool = match instances.get("sqlite:xrea.db") {
        Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => pool,
        None => return Err("The project database is not open.".to_string()),
    };

    let mut transaction = pool.begin().await.map_err(|error| error.to_string())?;
    sqlx::query("UPDATE projects SET group_id = NULL WHERE group_id = ?")
        .bind(group_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| error.to_string())?;
    sqlx::query("DELETE FROM project_groups WHERE id = ?")
        .bind(group_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| error.to_string())?;
    transaction.commit().await.map_err(|error| error.to_string())
}

/// Stops watching the open project, if any.
#[tauri::command]
pub fn unwatch_project() -> Result<(), String> {
    let mut slot = watch_slot()
        .lock()
        .map_err(|_| "Project watch state is unavailable.".to_string())?;
    *slot = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "xrea-projects-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn fingerprint_is_stable_and_ignores_generated_directories() {
        let root = temp_dir("fingerprint");
        std::fs::write(root.join("main.ts"), "export const x = 1;\n").unwrap();
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        std::fs::write(root.join("node_modules").join("dep.js"), "ignore me").unwrap();
        std::fs::create_dir_all(root.join(".xrea")).unwrap();
        std::fs::write(root.join(".xrea").join("build.json"), "ignore me too").unwrap();

        let first = fingerprint_blocking(&root).unwrap();
        let second = fingerprint_blocking(&root).unwrap();
        assert!(first.exists && first.is_directory);
        assert!(!first.truncated);
        assert_eq!(first.file_count, 1);
        assert_eq!(first, second);

        // Same length, different content: the timestamp must still move.
        std::thread::sleep(Duration::from_millis(5));
        std::fs::write(root.join("main.ts"), "export const x = 2;\n").unwrap();
        let third = fingerprint_blocking(&root).unwrap();
        assert_ne!(first.digest, third.digest);

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn missing_root_is_reported_not_panicked() {
        let result = fingerprint_blocking(Path::new("definitely-not-a-real-xrea-path")).unwrap();
        assert!(!result.exists);
        assert!(!result.is_directory);
        assert!(!result.truncated);
        assert_eq!(result.digest, "");
    }

    #[test]
    fn ignored_components_match_case_insensitively() {
        assert!(is_ignored(Path::new("node_modules/pkg/index.js")));
        assert!(is_ignored(Path::new(".XREA/build.json")));
        assert!(!is_ignored(Path::new("src/index.ts")));
    }

    #[test]
    fn reveal_refuses_a_missing_folder() {
        let missing = std::env::temp_dir()
            .join(format!("xrea-missing-{}", std::process::id()))
            .join("definitely-absent");
        let error = tauri::async_runtime::block_on(reveal_project(
            missing.to_string_lossy().into_owned(),
        ))
        .unwrap_err();
        assert!(error.contains("no longer exists"));
    }
}
