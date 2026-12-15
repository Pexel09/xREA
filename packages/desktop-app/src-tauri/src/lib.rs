use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_sql::{Migration, MigrationKind};

mod projects;

/// Payload returned by the `app_version` command.
///
/// The frontend validates this shape with Zod at the bridge boundary
/// (see `src/bridge/appVersion.ts`); keep the fields in sync.
#[derive(Serialize)]
struct AppVersion {
    name: &'static str,
    version: &'static str,
}

/// Returns the application display name and version.
#[tauri::command]
fn app_version() -> AppVersion {
    AppVersion {
        name: "xREA",
        version: env!("CARGO_PKG_VERSION"),
    }
}

const SIDECAR_NAME: &str = "xrea-bridge-x86_64-pc-windows-msvc.exe";

/// The one running scan bridge process, if any, tagged with the ID of the
/// scan that spawned it so a finishing reader can only reap its own child.
/// The shell is a thin supervisor: it spawns the bridge, forwards its
/// NDJSON lines as `scan-event` Tauri events, and can kill it on cancel.
struct ScanChild {
    id: u64,
    child: Child,
}

static SCAN_CHILD: Mutex<Option<ScanChild>> = Mutex::new(None);
static NEXT_SCAN_ID: AtomicU64 = AtomicU64::new(1);
/// Scans the user cancelled; their reader threads must not report the
/// resulting exit as an unexpected `bridge_exited`.
static CANCELLED_SCANS: Mutex<Vec<u64>> = Mutex::new(Vec::new());

fn bridge_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    if let Ok(path) = std::env::var("XREA_BRIDGE_PATH") {
        if !path.trim().is_empty() {
            candidates.push(PathBuf::from(path));
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // Bundled layout: the sidecar sits next to the app executable.
            candidates.push(dir.join(SIDECAR_NAME));
            candidates.push(dir.join("xrea-bridge.exe"));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        // Development layout: `bun run build:bridge` output.
        candidates.push(cwd.join("src-tauri").join("binaries").join(SIDECAR_NAME));
        candidates.push(cwd.join("binaries").join(SIDECAR_NAME));
    }

    candidates
}

fn find_bridge() -> Option<PathBuf> {
    bridge_candidates().into_iter().find(|path| path.is_file())
}

fn resolve_root(root: Option<String>) -> PathBuf {
    if let Some(value) = root {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }

    if let Ok(value) = std::env::var("XREA_SCAN_ROOT") {
        if !value.trim().is_empty() {
            return PathBuf::from(value);
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let sample = cwd.join("fixtures").join("sample-project");
        if sample.is_dir() {
            return sample;
        }
        return cwd;
    }

    PathBuf::from(".")
}

/// Starts a scan: spawns the bridge sidecar for `root` (or the resolved
/// default) and forwards each of its NDJSON lines as a `scan-event`.
#[tauri::command]
fn start_scan(app: AppHandle, root: Option<String>) -> Result<u64, String> {
    // Hold the lock across the occupied check, the spawn, and the slot
    // assignment so concurrent calls cannot spawn competing bridges or
    // overwrite the tracked child.
    let mut guard = SCAN_CHILD
        .lock()
        .map_err(|_| "Scan state is unavailable.".to_string())?;
    if guard.is_some() {
        return Err("A scan is already running.".to_string());
    }

    let bridge = find_bridge().ok_or_else(|| {
        "Scan bridge not found. Run `bun run build:bridge` first.".to_string()
    })?;
    let resolved_root = resolve_root(root);

    let mut child = Command::new(bridge)
        .arg(&resolved_root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start the scan bridge: {error}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Scan bridge output is unavailable.".to_string())?;
    let stderr = child.stderr.take();

    // The native scan ID always comes from NEXT_SCAN_ID and tags every
    // forwarded event so the frontend can reject a cancelled scan's late
    // events delivered to a later scan's listener. It is returned to the
    // caller so buffered events can be matched to this scan.
    let scan_id = NEXT_SCAN_ID.fetch_add(1, Ordering::Relaxed);
    *guard = Some(ScanChild {
        id: scan_id,
        child,
    });
    drop(guard);

    if let Some(stderr) = stderr {
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines() {
                let Ok(line) = line else { break };
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    eprintln!("xrea-bridge: {trimmed}");
                }
            }
        });
    }

    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut saw_terminal = false;

        for line in reader.lines() {
            let Ok(line) = line else { break };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }

            match serde_json::from_str::<serde_json::Value>(trimmed) {
                Ok(mut value) => {
                    if let Some(kind) = value.get("type").and_then(|v| v.as_str()) {
                        if kind == "result" || kind == "error" {
                            saw_terminal = true;
                        }
                    }
                    if let Some(object) = value.as_object_mut() {
                        object.insert("scanId".to_string(), serde_json::json!(scan_id));
                        object.insert("scan_id".to_string(), serde_json::json!(scan_id));
                    }
                    let _ = app.emit("scan-event", value);
                }
                Err(_) => {
                    saw_terminal = true;
                    let _ = app.emit(
                        "scan-event",
                        serde_json::json!({
                            "type": "error",
                            "code": "bridge_output",
                            "message": "The scan bridge sent an unreadable message.",
                            "scanId": scan_id,
                            "scan_id": scan_id
                        }),
                    );
                }
            }
        }

        // Reap only this scan's own child, and wait outside the lock so
        // cancel/start are not blocked while it exits.
        let child_to_wait = match SCAN_CHILD.lock() {
            Ok(mut guard) => {
                if guard.as_ref().map(|scan| scan.id) == Some(scan_id) {
                    guard.take().map(|scan| scan.child)
                } else {
                    None
                }
            }
            Err(_) => None,
        };
        if let Some(mut child) = child_to_wait {
            let _ = child.wait();
        }

        let was_cancelled = match CANCELLED_SCANS.lock() {
            Ok(mut cancelled) => match cancelled.iter().position(|id| *id == scan_id) {
                Some(index) => {
                    cancelled.remove(index);
                    true
                }
                None => false,
            },
            Err(_) => false,
        };

        if !saw_terminal && !was_cancelled {
            let _ = app.emit(
                "scan-event",
                serde_json::json!({
                    "type": "error",
                    "code": "bridge_exited",
                    "message": "The scan bridge stopped before finishing.",
                    "scanId": scan_id,
                    "scan_id": scan_id
                }),
            );
        }
    });

    Ok(scan_id)
}

/// Cancels the running scan, if any, by killing the bridge process and
/// waiting for it to exit. The scan is marked cancelled first so its
/// reader thread does not report the exit as an unexpected failure.
#[tauri::command]
fn cancel_scan() -> Result<(), String> {
    let child_to_kill = {
        let mut guard = SCAN_CHILD
            .lock()
            .map_err(|_| "Scan state is unavailable.".to_string())?;
        match guard.take() {
            Some(scan) => {
                if let Ok(mut cancelled) = CANCELLED_SCANS.lock() {
                    if !cancelled.contains(&scan.id) {
                        cancelled.push(scan.id);
                    }
                }
                Some(scan.child)
            }
            None => None,
        }
    };

    if let Some(mut child) = child_to_kill {
        let kill_result = child.kill();
        let _ = child.wait();
        kill_result.map_err(|error| format!("Could not stop the scan: {error}"))?;
    }
    Ok(())
}

/// Upper bound for one bridge call. The protect build allows itself ten
/// minutes for the CLI build, so the shell allows a little longer before
/// killing a hung bridge instead of waiting forever.
const BRIDGE_TIMEOUT: Duration = Duration::from_secs(660);

/// Kills the bridge and, on Windows, its whole process tree, waiting for
/// the tree kill to complete. The bridge's protection build spawns its
/// own CLI child, so killing only the bridge PID could leave that writer
/// alive after this function returns and the protect lock is released.
fn kill_child_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let pid = child.id().to_string();
        let _ = Command::new("taskkill")
            .args(["/PID", &pid, "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

fn recv_by_deadline<T>(receiver: &mpsc::Receiver<T>, deadline: Instant) -> Option<T> {
    let remaining = deadline.checked_duration_since(Instant::now())?;
    if remaining.is_zero() {
        return receiver.try_recv().ok();
    }
    receiver.recv_timeout(remaining).ok()
}

/// Spawns the bridge with args, writes stdin_text, and parses the first
/// stdout line as JSON. Used by the one-shot preview/logic commands.
///
/// The deadline starts before the stdin transfer, and stdin, stdout, and
/// stderr are all supervised concurrently on worker threads reporting
/// through channels: a blocked stdin write or a pipe held open by a
/// worker that inherited the bridge's stdout/stderr (the protection CLI
/// build is spawned with explicit pipes, but its own workers are not
/// inspected here) therefore cannot bypass or outlive the timeout. On
/// timeout the bridge is killed and the workers are detached rather than
/// joined beyond the deadline.
fn run_bridge_json(args: &[String], stdin_text: &str) -> Result<serde_json::Value, String> {
    let bridge = find_bridge().ok_or_else(|| {
        "Scan bridge not found. Run `bun run build:bridge` first.".to_string()
    })?;

    let mut child = Command::new(bridge)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start the scan bridge: {error}"))?;

    let deadline = Instant::now() + BRIDGE_TIMEOUT;

    let (stdin_tx, stdin_rx) = mpsc::channel::<()>();
    if let Some(mut stdin) = child.stdin.take() {
        let stdin_text = stdin_text.to_owned();
        std::thread::spawn(move || {
            let _ = stdin.write_all(stdin_text.as_bytes());
            let _ = stdin.write_all(b"\n");
            drop(stdin);
            let _ = stdin_tx.send(());
        });
    } else {
        let _ = stdin_tx.send(());
    }

    let (stdout_tx, stdout_rx) = mpsc::channel::<Vec<u8>>();
    let mut stdout =
        child
            .stdout
            .take()
            .ok_or_else(|| "Scan bridge output is unavailable.".to_string())?;
    let stdout_thread = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stdout.read_to_end(&mut buffer);
        let _ = stdout_tx.send(buffer);
    });

    let (stderr_tx, stderr_rx) = mpsc::channel::<Vec<u8>>();
    let stderr_thread = child.stderr.take().map(|mut stderr| {
        std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stderr.read_to_end(&mut buffer);
            let _ = stderr_tx.send(buffer);
        })
    });

    loop {
        match child.try_wait() {
            Ok(Some(_status)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    kill_child_tree(&mut child);
                    let _ = child.wait();
                    // Workers are detached here (handles dropped), never
                    // joined past the deadline.
                    return Err("The scan bridge timed out.".to_string());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(error) => {
                kill_child_tree(&mut child);
                let _ = child.wait();
                return Err(format!("The scan bridge did not finish: {error}"));
            }
        }
    }

    // The bridge exited; collect its output only until the same deadline.
    // A worker inheriting the pipe could otherwise block this forever.
    let output = recv_by_deadline(&stdout_rx, deadline)
        .ok_or_else(|| "The scan bridge timed out.".to_string())?;
    let _ = stdout_thread.join();
    let _ = recv_by_deadline(&stdin_rx, deadline);
    if stderr_thread.is_some() {
        if let Some(bytes) = recv_by_deadline(&stderr_rx, deadline) {
            let text = String::from_utf8_lossy(&bytes);
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                eprintln!("xrea-bridge: {trimmed}");
            }
        }
    }
    let text = String::from_utf8_lossy(&output);
    let first_line = text
        .lines()
        .next()
        .ok_or_else(|| "The scan bridge sent no response.".to_string())?;
    serde_json::from_str(first_line)
        .map_err(|_| "The scan bridge sent an unreadable response.".to_string())
}

fn bridge_error_message(value: &serde_json::Value, fallback: &str) -> String {
    value
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or(fallback)
        .to_string()
}

/// Builds the exact-diff preview of what a model would receive: spawns the
/// bridge in `preview` mode, sends the finding items on stdin, and returns
/// the payload from its single stdout line. Reads local files only.
fn preview_snippets_blocking(
    root: String,
    items: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let resolved_root = resolve_root(Some(root));
    let body = serde_json::to_string(&items).map_err(|error| error.to_string())?;
    let value = run_bridge_json(
        &["preview".to_string(), resolved_root.to_string_lossy().into_owned()],
        &body,
    )?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("preview") => Ok(value
            .get("payload")
            .cloned()
            .unwrap_or(serde_json::Value::Null)),
        Some("error") => Err(bridge_error_message(&value, "The preview could not be built.")),
        _ => Err("The scan bridge sent an unreadable preview.".to_string()),
    }
}

/// Synchronous Tauri commands run on the main thread, so the long bridge
/// calls run on a blocking thread instead and leave the window responsive.
#[tauri::command]
async fn preview_snippets(
    root: String,
    items: serde_json::Value,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || preview_snippets_blocking(root, items))
        .await
        .map_err(|error| error.to_string())?
}

const KEYRING_SERVICE: &str = "xrea-desktop";

fn credential_entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, provider).map_err(|error| error.to_string())
}

#[tauri::command]
fn has_api_key(provider: String) -> Result<bool, String> {
    let entry = credential_entry(&provider)?;
    match entry.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn set_api_key(provider: String, value: String) -> Result<(), String> {
    let entry = credential_entry(&provider)?;
    entry.set_password(&value).map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_api_key(provider: String) -> Result<(), String> {
    let entry = credential_entry(&provider)?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn is_build_id(value: &str) -> bool {
    value.len() == 16
        && value
            .chars()
            .all(|character| character.is_ascii_digit() || ('a'..='f').contains(&character))
}

/// Real build manifests live at `<project>/.xrea/builds/<build-id>/manifest.json`
/// (see the CLI's manifest writer). Anything else is not a manifest this
/// app produced, so `read_manifest` refuses it instead of reading whatever
/// path the frontend (or edited local storage) supplies.
fn is_manifest_path(path: &Path) -> bool {
    let components: Vec<String> = path
        .components()
        .map(|component| match component {
            Component::Normal(value) => value.to_string_lossy().into_owned(),
            _ => String::new(),
        })
        .collect();
    if components.len() < 4 {
        return false;
    }
    let tail = &components[components.len() - 4..];
    tail[0] == ".xrea"
        && tail[1] == "builds"
        && is_build_id(&tail[2])
        && tail[3] == "manifest.json"
}

#[tauri::command]
fn read_manifest(path: String) -> Result<serde_json::Value, String> {
    let candidate = PathBuf::from(&path);
    if !is_manifest_path(&candidate) {
        return Err("The manifest path is not a recognised xREA build manifest.".to_string());
    }
    // Canonicalize so a symlinked manifest.json cannot smuggle the read
    // outside the expected `<project>/.xrea/builds/<id>/` layout.
    let canonical = std::fs::canonicalize(&candidate)
        .map_err(|_| "The manifest could not be read.".to_string())?;
    if !is_manifest_path(&canonical) {
        return Err("The manifest could not be read.".to_string());
    }
    let text = std::fs::read_to_string(&canonical)
        .map_err(|_| "The manifest could not be read.".to_string())?;
    // Generic message on purpose: serde errors must not echo file contents.
    serde_json::from_str(&text).map_err(|_| "The manifest could not be parsed.".to_string())
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    // The only caller is the Reports export, writing to the path the user
    // picked in the native save dialog. Constrain that contract here too:
    // an absolute `.json` file name inside an existing directory.
    let candidate = PathBuf::from(&path);
    let is_json = candidate
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"));
    if !candidate.is_absolute() || !is_json {
        return Err("Choose a .json file to save the report to.".to_string());
    }
    let file_name = candidate
        .file_name()
        .ok_or_else(|| "Choose a .json file to save the report to.".to_string())?;
    let parent = candidate
        .parent()
        .ok_or_else(|| "The report could not be saved.".to_string())?;
    let canonical_parent = std::fs::canonicalize(parent)
        .map_err(|_| "The report could not be saved.".to_string())?;
    if !canonical_parent.is_dir() {
        return Err("The report could not be saved.".to_string());
    }
    let target = canonical_parent.join(file_name);
    std::fs::write(&target, content).map_err(|_| "The report could not be saved.".to_string())
}

/// Runs the approved logic pass (on a blocking thread; see
/// `preview_snippets` for why the command itself is async): spawns the
/// bridge in `logic` mode with
/// the exact preview payload the user reviewed, and returns the validated
/// findings array from its single stdout line. For cloud providers the
/// API key is read here from Windows Credential Manager and handed to the
/// bridge over its stdin — it never enters the frontend.
fn run_logic_pass_blocking(
    provider_id: String,
    model: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let mut request = serde_json::json!({
        "providerId": provider_id,
        "model": model,
        "payload": payload,
    });
    if provider_id != "ollama" {
        let entry = credential_entry(&provider_id)?;
        let api_key = entry.get_password().map_err(|_| {
            format!("No API key configured for {provider_id}. Add one in Settings.")
        })?;
        request["apiKey"] = serde_json::Value::String(api_key);
    }
    let body = request.to_string();
    let value = run_bridge_json(&["logic".to_string()], &body)?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("logic-result") => Ok(value
            .get("findings")
            .cloned()
            .unwrap_or(serde_json::Value::Null)),
        Some("error") => Err(bridge_error_message(&value, "The logic pass could not finish.")),
        _ => Err("The scan bridge sent an unreadable response.".to_string()),
    }
}

#[tauri::command]
async fn run_logic_pass(
    provider_id: String,
    model: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_logic_pass_blocking(provider_id, model, payload)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Runs one specialist-agent model call: spawns the bridge in `agent`
/// mode with caller-built system/user text (already consent- and
/// preview-gated by the frontend) and returns the raw reply text. For
/// cloud providers the API key is read here from Credential Manager —
/// same contract as `run_logic_pass`. The reply is untrusted; the
/// frontend validates and grounds it before use.
fn run_agent_blocking(
    provider_id: String,
    model: String,
    system: String,
    user_text: String,
) -> Result<String, String> {
    let mut request = serde_json::json!({
        "providerId": provider_id,
        "model": model,
        "system": system,
        "userText": user_text,
    });
    if provider_id != "ollama" {
        let entry = credential_entry(&provider_id)?;
        let api_key = entry.get_password().map_err(|_| {
            format!("No API key configured for {provider_id}. Add one in Settings.")
        })?;
        request["apiKey"] = serde_json::Value::String(api_key);
    }
    let body = request.to_string();
    let value = run_bridge_json(&["agent".to_string()], &body)?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("agent-result") => value
            .get("text")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| "The agent bridge sent an unreadable response.".to_string()),
        Some("error") => Err(bridge_error_message(&value, "The agent run could not finish.")),
        _ => Err("The agent bridge sent an unreadable response.".to_string()),
    }
}

#[tauri::command]
async fn run_agent(
    provider_id: String,
    model: String,
    system: String,
    user_text: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_agent_blocking(provider_id, model, system, user_text)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Reads the project's CLAUDE.md/AGENTS.md invariants for the
/// agentic-quality agent: spawns the bridge in `context` mode (inside-root
/// reads only, capped) and returns both files' text (or nulls). Read-only.
fn read_agent_context_blocking(root: String) -> Result<serde_json::Value, String> {
    let resolved_root = resolve_root(Some(root));
    let value = run_bridge_json(
        &[
            "context".to_string(),
            resolved_root.to_string_lossy().into_owned(),
        ],
        "{}",
    )?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("context") => Ok(serde_json::json!({
            "claudeMd": value.get("claudeMd").cloned().unwrap_or(serde_json::Value::Null),
            "agentsMd": value.get("agentsMd").cloned().unwrap_or(serde_json::Value::Null),
        })),
        Some("error") => Err(bridge_error_message(
            &value,
            "The project context could not be read.",
        )),
        _ => Err("The agent bridge sent an unreadable response.".to_string()),
    }
}

#[tauri::command]
async fn read_agent_context(root: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || read_agent_context_blocking(root))
        .await
        .map_err(|error| error.to_string())?
}

/// Builds the proposed merged shield.config.ts for the selected findings
/// without writing anything. Returns the bridge preview payload.
fn preview_config_blocking(
    root: String,
    findings: serde_json::Value,
    preset: String,
) -> Result<serde_json::Value, String> {
    let resolved_root = resolve_root(Some(root));
    let body = serde_json::json!({ "findings": findings, "preset": preset }).to_string();
    let value = run_bridge_json(
        &["config-preview".to_string(), resolved_root.to_string_lossy().into_owned()],
        &body,
    )?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("config-preview") => Ok(value
            .get("preview")
            .cloned()
            .unwrap_or(serde_json::Value::Null)),
        Some("error") => Err(bridge_error_message(&value, "The config preview could not be built.")),
        _ => Err("The scan bridge sent an unreadable response.".to_string()),
    }
}

#[tauri::command]
async fn preview_config(
    root: String,
    findings: serde_json::Value,
    preset: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || preview_config_blocking(root, findings, preset))
        .await
        .map_err(|error| error.to_string())?
}

/// Roots with a protection build currently running in this app process.
/// ProtectScreen state alone cannot enforce this (it unmounts on
/// navigation), so the native command owns the per-project lock.
static PROTECT_ACTIVE_ROOTS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn protect_root_key(root: &str) -> String {
    let resolved = resolve_root(Some(root.to_string()));
    let canonical = std::fs::canonicalize(&resolved).unwrap_or(resolved);
    canonical.to_string_lossy().to_lowercase()
}

/// Writes the merged shield.config.ts (backing up any previous file) and
/// runs the shared CLI protection build. Returns the build outcome.
fn run_protect_blocking(
    root: String,
    findings: serde_json::Value,
    preset: String,
    preview_token: Option<String>,
) -> Result<serde_json::Value, String> {
    let resolved_root = resolve_root(Some(root));
    let mut request = serde_json::json!({ "findings": findings, "preset": preset });
    if let Some(token) = preview_token {
        request["previewToken"] = serde_json::Value::String(token);
    }
    let body = request.to_string();
    let value = run_bridge_json(
        &["protect".to_string(), resolved_root.to_string_lossy().into_owned()],
        &body,
    )?;

    match value.get("type").and_then(|v| v.as_str()) {
        Some("protect-result") => Ok(value
            .get("result")
            .cloned()
            .unwrap_or(serde_json::Value::Null)),
        Some("error") => Err(bridge_error_message(&value, "Protection failed unexpectedly.")),
        _ => Err("The scan bridge sent an unreadable response.".to_string()),
    }
}

#[tauri::command]
async fn run_protect(
    root: String,
    findings: serde_json::Value,
    preset: String,
    preview_token: Option<String>,
) -> Result<serde_json::Value, String> {
    let key = protect_root_key(&root);
    {
        let mut active = PROTECT_ACTIVE_ROOTS
            .lock()
            .map_err(|_| "Protection state is unavailable.".to_string())?;
        if active.contains(&key) {
            return Err(
                "A protection build is already running for this project.".to_string(),
            );
        }
        active.push(key.clone());
    }

    let outcome = tauri::async_runtime::spawn_blocking(move || {
        run_protect_blocking(root, findings, preset, preview_token)
    })
    .await;

    if let Ok(mut active) = PROTECT_ACTIVE_ROOTS.lock() {
        active.retain(|active_key| active_key != &key);
    }

    outcome.map_err(|error| error.to_string())?
}

/// Project registry schema. The frontend opens the same database URL
/// (`sqlite:xrea.db`); migrations run once when it first connects.
fn project_registry_migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "project registry and clone-risk history",
            sql: include_str!("../migrations/001_projects.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "project groups and sidebar ordering",
            sql: include_str!("../migrations/002_project_groups.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "fix prompt cache",
            sql: include_str!("../migrations/003_fix_prompts.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:xrea.db", project_registry_migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            app_version,
            start_scan,
            cancel_scan,
            preview_snippets,
            run_logic_pass,
            run_agent,
            read_agent_context,
            preview_config,
            run_protect,
            has_api_key,
            set_api_key,
            delete_api_key,
            read_manifest,
            write_text_file,
            projects::path_is_directory,
            projects::project_fingerprint,
            projects::record_project_score,
            projects::watch_project,
            projects::unwatch_project,
            projects::reveal_project,
            projects::arrange_projects,
            projects::delete_project_group
        ])
        .run(tauri::generate_context!())
        .expect("error while running xREA desktop app");
}
