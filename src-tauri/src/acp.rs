// Dexter through the user's own AI subscription: an ACP (Agent Client Protocol)
// agent such as Claude Code, Codex or Gemini CLI runs as a child process and
// speaks JSON-RPC over stdio. This module only moves lines between the agent
// and the WebView; the protocol itself lives in src/services/acpClient.js.
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, State};

const MESSAGE_EVENT: &str = "acp-message";
const EXIT_EVENT: &str = "acp-exit";
const STDERR_TAIL_LINES: usize = 40;
const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;

struct AgentProcess {
    child: Child,
    stdin: Option<ChildStdin>,
}

#[derive(Default)]
pub struct AcpState {
    next_id: AtomicU32,
    processes: Mutex<HashMap<u32, AgentProcess>>,
}

impl AcpState {
    pub fn shutdown(&self) {
        let drained: Vec<AgentProcess> = match self.processes.lock() {
            Ok(mut guard) => guard.drain().map(|(_, process)| process).collect(),
            Err(_) => return,
        };
        for process in drained {
            stop_process(process);
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MessagePayload {
    id: u32,
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitPayload {
    id: u32,
    code: Option<i32>,
    stderr: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandLookup {
    found: bool,
    path: Option<String>,
}

fn stop_process(mut process: AgentProcess) {
    // Closing stdin is the polite way: ACP agents exit at end of input.
    drop(process.stdin.take());
    if matches!(process.child.try_wait(), Ok(Some(_))) {
        return;
    }
    let pid = process.child.id();
    #[cfg(unix)]
    {
        // The agent runs in its own process group (npx → node → CLI): end them all.
        let _ = Command::new("kill")
            .args(["-TERM", &format!("-{pid}")])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = process.child.kill();
    let _ = process.child.wait();
}

/// The PATH the user's terminal would have. Apps started from a desktop
/// launcher (Finder, Dock, .desktop file) get a minimal PATH that misses
/// Homebrew, nvm, Volta, npm global bins…, where `npx`, `claude` or `codex` live.
fn user_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut entries: Vec<String> = Vec::new();
        let mut push = |value: &str| {
            for entry in std::env::split_paths(value) {
                let entry = entry.to_string_lossy().into_owned();
                if !entry.is_empty() && !entries.contains(&entry) {
                    entries.push(entry);
                }
            }
        };
        #[cfg(unix)]
        {
            if let Some(path) = login_shell_path() {
                push(&path);
            }
        }
        if let Ok(path) = std::env::var("PATH") {
            push(&path);
        }
        if let Some(home) = home_dir() {
            let home = home.to_string_lossy().into_owned();
            #[cfg(unix)]
            for dir in [
                ".local/bin",
                ".npm-global/bin",
                ".volta/bin",
                ".bun/bin",
                ".cargo/bin",
                ".claude/local",
            ] {
                push(&format!("{home}/{dir}"));
            }
            #[cfg(windows)]
            for dir in ["AppData\\Roaming\\npm", ".local\\bin", ".bun\\bin", ".volta\\bin"] {
                push(&format!("{home}\\{dir}"));
            }
        }
        #[cfg(unix)]
        for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
            push(dir);
        }
        std::env::join_paths(entries)
            .map(|joined| joined.to_string_lossy().into_owned())
            .unwrap_or_default()
    })
}

#[cfg(unix)]
fn login_shell_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string());
    let output = Command::new(shell)
        .args(["-l", "-c", "printf '__CALTEMP_PATH__%s' \"$PATH\""])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let path = text.rsplit("__CALTEMP_PATH__").next()?.trim();
    (!path.is_empty()).then(|| path.to_string())
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Finds `program` like a shell would (PATHEXT included on Windows).
fn resolve_program(program: &str) -> Option<PathBuf> {
    let candidate = Path::new(program);
    if candidate.components().count() > 1 || candidate.is_absolute() {
        return candidate.is_file().then(|| candidate.to_path_buf());
    }
    let extensions: Vec<String> = if cfg!(windows) {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
        let mut list = vec![String::new()];
        list.extend(pathext.split(';').filter(|ext| !ext.is_empty()).map(|ext| ext.to_lowercase()));
        list
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(user_path()) {
        for ext in &extensions {
            let full = dir.join(format!("{program}{ext}"));
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

fn workspace_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // An empty folder: the agent works "in" it, so its own file tools see nothing.
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("agent-workspace");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn acp_workspace(app: AppHandle) -> Result<String, String> {
    Ok(workspace_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn acp_find_command(command: String) -> CommandLookup {
    let path = resolve_program(command.trim());
    CommandLookup {
        found: path.is_some(),
        path: path.map(|path| path.to_string_lossy().into_owned()),
    }
}

/// Starts an agent. Its stdout lines arrive as `acp-message` events and its
/// end as one `acp-exit` event (with the end of stderr, for error messages).
#[tauri::command]
pub fn acp_spawn(
    app: AppHandle,
    state: State<'_, AcpState>,
    command: String,
    args: Vec<String>,
    env: Option<HashMap<String, String>>,
) -> Result<u32, String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("Aucune commande d'agent n'est configurée.".to_string());
    }
    let program = resolve_program(command).ok_or_else(|| {
        format!("« {command} » est introuvable. Installez-le ou indiquez son chemin complet.")
    })?;
    let cwd = workspace_dir(&app)?;

    let mut process = Command::new(&program);
    process
        .args(&args)
        .current_dir(&cwd)
        .env("PATH", user_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in env.unwrap_or_default() {
        if !key.trim().is_empty() {
            process.env(key.trim(), value);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        process.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        process.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = process
        .spawn()
        .map_err(|error| format!("Impossible de lancer « {command} » : {error}"))?;
    let stdout = child.stdout.take().ok_or("stdout indisponible")?;
    let stderr = child.stderr.take().ok_or("stderr indisponible")?;
    let stdin = child.stdin.take();
    let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;

    let tail = Arc::new(Mutex::new(Vec::<String>::new()));
    let stderr_tail = Arc::clone(&tail);
    let stderr_thread = std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Ok(mut lines) = stderr_tail.lock() {
                lines.push(line.chars().take(500).collect());
                let overflow = lines.len().saturating_sub(STDERR_TAIL_LINES);
                lines.drain(..overflow);
            }
        }
    });

    let reader_app = app.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut buffer = Vec::new();
        loop {
            buffer.clear();
            match reader.read_until(b'\n', &mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if buffer.len() > MAX_LINE_BYTES {
                        continue;
                    }
                    let line = String::from_utf8_lossy(&buffer).trim().to_string();
                    if !line.is_empty() {
                        let _ = reader_app.emit(MESSAGE_EVENT, MessagePayload { id, line });
                    }
                }
            }
        }
        let _ = stderr_thread.join();
        let state = reader_app.state::<AcpState>();
        let process = state.processes.lock().ok().and_then(|mut guard| guard.remove(&id));
        let code = process.and_then(|mut process| {
            drop(process.stdin.take());
            process.child.wait().ok().and_then(|status| status.code())
        });
        let stderr = tail.lock().map(|lines| lines.join("\n")).unwrap_or_default();
        let _ = reader_app.emit(EXIT_EVENT, ExitPayload { id, code, stderr });
    });

    state
        .processes
        .lock()
        .map_err(|error| error.to_string())?
        .insert(id, AgentProcess { child, stdin });
    Ok(id)
}

#[tauri::command]
pub fn acp_send(state: State<'_, AcpState>, id: u32, line: String) -> Result<(), String> {
    let mut guard = state.processes.lock().map_err(|error| error.to_string())?;
    let process = guard.get_mut(&id).ok_or("L'agent n'est plus lancé.")?;
    let stdin = process.stdin.as_mut().ok_or("L'agent n'accepte plus de messages.")?;
    let mut payload = line.replace('\n', " ");
    payload.push('\n');
    stdin
        .write_all(payload.as_bytes())
        .and_then(|_| stdin.flush())
        .map_err(|error| format!("Impossible d'écrire à l'agent : {error}"))
}

#[tauri::command]
pub fn acp_kill(state: State<'_, AcpState>, id: u32) {
    let process = state.processes.lock().ok().and_then(|mut guard| guard.remove(&id));
    if let Some(process) = process {
        // Waiting for the process tree can take a moment: never block the UI.
        std::thread::spawn(move || stop_process(process));
    }
}
