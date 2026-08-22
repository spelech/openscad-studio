use serde::{Serialize, Deserialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::process::Command;
use tokio::time::timeout;

// ============================================================================
// Types
// ============================================================================

#[derive(Debug, Serialize)]
pub struct RenderNativeResult {
    pub output: Vec<u8>,
    pub stderr: String,
    pub exit_code: i32,
    pub duration_ms: u64,
}

/// Managed state holding the resolved path to the OpenSCAD binary.
pub struct OpenScadBinaryState {
    pub path: Mutex<Option<PathBuf>>,
    pub version: Mutex<Option<String>>,
}

impl Default for OpenScadBinaryState {
    fn default() -> Self {
        Self {
            path: Mutex::new(None),
            version: Mutex::new(None),
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct RenderNativeRequest {
    pub code: String,
    pub args: Vec<String>,
    pub auxiliary_files: Option<HashMap<String, String>>,
    pub input_path: Option<String>,
    pub working_dir: Option<String>,
    pub library_paths: Option<Vec<String>>,
}

// ============================================================================
// Binary discovery
// ============================================================================

/// Resolve the path to the OpenSCAD binary.
/// In the containerized server environment, we assume `openscad` is in the PATH.
fn resolve_binary_path() -> Option<PathBuf> {
    if let Ok(output) = std::process::Command::new("which").arg("openscad").output() {
        if output.status.success() {
            let path_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !path_str.is_empty() {
                let path = PathBuf::from(&path_str);
                if path.exists() {
                    eprintln!("[render] Found system OpenSCAD at {:?}", path);
                    return Some(path);
                }
            }
        }
    }

    // Try hardcoded typical linux paths if which fails
    let common_paths = ["/usr/bin/openscad", "/usr/local/bin/openscad", "/app/binaries/openscad"];
    for path in common_paths {
        let pb = PathBuf::from(path);
        if pb.exists() {
            eprintln!("[render] Found OpenSCAD at {:?}", pb);
            return Some(pb);
        }
    }

    None
}

/// Get the version string by running `openscad --version`
fn get_binary_version(binary_path: &Path) -> Option<String> {
    // OpenSCAD prints its version to stderr
    std::process::Command::new(binary_path)
        .arg("--version")
        .output()
        .ok()
        .map(|output| {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            combined.trim().to_string()
        })
        .filter(|s| !s.is_empty())
}

// ============================================================================
// Workspace setup
// ============================================================================

struct RenderWorkspace {
    temp_dir: PathBuf,
    input_path: PathBuf,
    output_path: PathBuf,
    project_temp_files: Vec<PathBuf>,
}

fn normalize_relative_project_path(rel_path: &str) -> Result<PathBuf, String> {
    let mut normalized = PathBuf::new();
    for component in Path::new(rel_path).components() {
        match component {
            Component::Normal(c) => normalized.push(c),
            Component::ParentDir => {
                if !normalized.pop() {
                    return Err(format!(
                        "Path {} escapes the workspace root",
                        rel_path
                    ));
                }
            }
            Component::CurDir => {}
            Component::RootDir | Component::Prefix(_) => {
                return Err(format!(
                    "Absolute paths are not allowed: {}",
                    rel_path
                ));
            }
        }
    }
    Ok(normalized)
}

fn resolve_project_relative_path(
    project_root: &Path,
    rel_path_str: &str,
) -> Result<PathBuf, String> {
    let rel_path = normalize_relative_project_path(rel_path_str)?;
    let absolute_target = project_root.join(&rel_path);

    if absolute_target.exists() {
        return Ok(rel_path);
    }

    let root_name = project_root
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid project root".to_string())?;

    let mut components = rel_path.components();
    if let Some(Component::Normal(first)) = components.next() {
        if first.to_str() == Some(root_name) {
            let stripped_rel: PathBuf = components.collect();
            let stripped_absolute = project_root.join(&stripped_rel);
            if stripped_absolute.exists() {
                return Ok(stripped_rel);
            }
        }
    }

    Ok(rel_path)
}

fn create_render_workspace(
    code: &str,
    output_filename: &str,
    auxiliary_files: &Option<HashMap<String, String>>,
    input_path: &Option<String>,
    working_dir: &Option<String>,
    _library_paths: &Option<Vec<String>>,
) -> Result<RenderWorkspace, String> {
    let temp_dir = std::env::temp_dir().join(format!("openscad-studio-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp dir: {}", e))?;

    let mut project_temp_files = Vec::new();
    let output_file_path = temp_dir.join(output_filename);

    let input_file = match (input_path, working_dir) {
        (Some(ip), Some(wd)) => {
            let project_root = PathBuf::from(wd);

            let rel_path = resolve_project_relative_path(&project_root, ip)?;
            let parent_dir = rel_path.parent().unwrap_or(Path::new(""));

            let input_filename = rel_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("input.scad");

            let temp_input_filename = format!(".openscad-studio-{}-{}", input_filename, uuid::Uuid::new_v4());
            let absolute_temp_input_path = project_root.join(parent_dir).join(&temp_input_filename);

            if let Some(parent) = absolute_temp_input_path.parent() {
                fs::create_dir_all(parent).ok();
            }

            let mut f = fs::File::create(&absolute_temp_input_path)
                .map_err(|e| format!("Failed to create temp input file: {}", e))?;
            f.write_all(code.as_bytes())
                .map_err(|e| format!("Failed to write temp input file: {}", e))?;

            project_temp_files.push(absolute_temp_input_path.clone());

            if let Some(aux) = auxiliary_files {
                for (path_str, content) in aux {
                    if path_str == ip {
                        continue;
                    }
                    let aux_rel = normalize_relative_project_path(path_str)?;
                    let aux_absolute = project_root.join(&aux_rel);

                    if aux_absolute.exists() {
                        continue;
                    }

                    if let Some(parent) = aux_absolute.parent() {
                        fs::create_dir_all(parent).ok();
                    }

                    let mut f = fs::File::create(&aux_absolute)
                        .map_err(|e| format!("Failed to create aux file {}: {}", path_str, e))?;
                    f.write_all(content.as_bytes())
                        .map_err(|e| format!("Failed to write aux file {}: {}", path_str, e))?;

                    project_temp_files.push(aux_absolute);
                }
            }

            absolute_temp_input_path
        }
        _ => {
            let input_file_path = temp_dir.join("input.scad");
            let mut f = fs::File::create(&input_file_path)
                .map_err(|e| format!("Failed to create input.scad: {}", e))?;
            f.write_all(code.as_bytes())
                .map_err(|e| format!("Failed to write input.scad: {}", e))?;

            if let Some(aux) = auxiliary_files {
                for (rel_path, content) in aux {
                    let normalized = normalize_relative_project_path(rel_path)?;
                    let aux_path = temp_dir.join(normalized);
                    if let Some(parent) = aux_path.parent() {
                        fs::create_dir_all(parent).ok();
                    }
                    let mut f = fs::File::create(&aux_path)
                        .map_err(|e| format!("Failed to create aux file {}: {}", rel_path, e))?;
                    f.write_all(content.as_bytes())
                        .map_err(|e| format!("Failed to write aux file {}: {}", rel_path, e))?;
                }
            }

            input_file_path
        }
    };

    Ok(RenderWorkspace {
        temp_dir,
        input_path: input_file,
        output_path: output_file_path,
        project_temp_files,
    })
}

// ============================================================================
// Command handlers
// ============================================================================

const RENDER_TIMEOUT_SECS: u64 = 120;
const MAX_STDERR_BYTES: usize = 100 * 1024; // 100KB

/// Discover available bundled/system libraries (such as BOSL2, MCAD) on the server.
pub fn discover_available_libraries() -> Vec<String> {
    let mut libs = Vec::new();
    let candidate_dirs = [
        PathBuf::from("/opt/openscad/libraries"),
        PathBuf::from("/usr/share/openscad/libraries"),
        PathBuf::from("/app/libraries"),
    ];

    for dir in &candidate_dirs {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                if let Ok(file_type) = entry.file_type() {
                    if file_type.is_dir() {
                        if let Some(name) = entry.file_name().to_str() {
                            if !name.starts_with('.') && !libs.contains(&name.to_string()) {
                                libs.push(name.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    libs.sort();
    libs
}

/// Initialize the native render backend: find the binary and cache its path.
pub async fn render_init(
    state: Arc<OpenScadBinaryState>,
) -> Result<String, String> {
    let binary_path =
        resolve_binary_path().ok_or("OpenSCAD binary not found. Install OpenSCAD or place the binary in the app's binaries/ directory.")?;

    let version = get_binary_version(&binary_path).unwrap_or_else(|| "unknown".to_string());
    eprintln!(
        "[render] OpenSCAD initialized: {:?} ({})",
        binary_path, version
    );

    *state.path.lock().await = Some(binary_path);
    *state.version.lock().await = Some(version.clone());

    Ok(version)
}

/// Render OpenSCAD code using the native binary.
pub async fn render_native(
    req: RenderNativeRequest,
    state: Arc<OpenScadBinaryState>,
) -> Result<RenderNativeResult, String> {
    let binary_path = state
        .path
        .lock()
        .await
        .clone()
        .ok_or("OpenSCAD binary not initialized. Call render_init first.")?;

    // Determine output filename from args (find -o flag)
    let output_filename = req.args
        .windows(2)
        .find(|w| w[0] == "-o")
        .map(|w| w[1].trim_start_matches('/').to_string())
        .unwrap_or_else(|| "output.off".to_string());

    let workspace = create_render_workspace(
        &req.code,
        &output_filename,
        &req.auxiliary_files,
        &req.input_path,
        &req.working_dir,
        &req.library_paths,
    )?;

    // Build the command using tokio::process::Command
    let mut cmd = Command::new(&binary_path);

    // Add default system library paths if they exist and aren't already specified
    let system_lib_dirs = [
        "/opt/openscad/libraries",
        "/usr/share/openscad/libraries",
        "/app/libraries",
    ];
    for lib_dir in system_lib_dirs {
        let p = Path::new(lib_dir);
        if p.exists() {
            cmd.arg(format!("-L{}", lib_dir));
        }
    }

    // Add user-requested library paths
    if let Some(ref lib_paths) = req.library_paths {
        for lp in lib_paths {
            cmd.arg(format!("-L{}", lp));
        }
    }

    // Replace placeholder paths in args with actual workspace paths
    for arg in &req.args {
        if arg == "/input.scad" || arg.starts_with("/input_dir/") {
            cmd.arg(workspace.input_path.to_str().unwrap());
        } else if arg.starts_with("/output.") {
            cmd.arg(workspace.output_path.to_str().unwrap());
        } else if arg == "-o" {
            cmd.arg("-o");
        } else {
            cmd.arg(arg);
        }
    }

    eprintln!(
        "[render] Executing: {:?} (working_dir: {:?})",
        cmd, req.working_dir
    );

    let start = Instant::now();

    let child = cmd
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| {
            format!(
                "Failed to spawn OpenSCAD: {} (binary: {:?})",
                e, binary_path
            )
        })?;

    // Wait with timeout
    let output_result = timeout(Duration::from_secs(RENDER_TIMEOUT_SECS), child.wait_with_output()).await;

    let output = match output_result {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => return Err(format!("OpenSCAD process error: {}", e)),
        Err(_) => {
            // Process timed out - kill it

            return Err(format!(
                "OpenSCAD render timed out after {}s",
                RENDER_TIMEOUT_SECS
            ));
        }
    };

    let duration_ms = start.elapsed().as_millis() as u64;

    let stderr_raw = String::from_utf8_lossy(&output.stderr);
    let stderr = if stderr_raw.len() > MAX_STDERR_BYTES {
        let truncated = &stderr_raw.as_bytes()[..MAX_STDERR_BYTES];
        let mut s = String::from_utf8_lossy(truncated).to_string();
        s.push_str("\n... (stderr truncated)");
        s
    } else {
        stderr_raw.to_string()
    };

    let exit_code = output.status.code().unwrap_or(-1);

    eprintln!(
        "[render] Completed in {}ms, exit_code={}, stderr_len={}",
        duration_ms,
        exit_code,
        stderr.len()
    );

    let output_bytes = if workspace.output_path.exists() {
        fs::read(&workspace.output_path)
            .map_err(|e| format!("Failed to read output file: {}", e))?
    } else {
        Vec::new()
    };

    for temp_file in &workspace.project_temp_files {
        if let Err(e) = fs::remove_file(temp_file) {
            eprintln!(
                "[render] Failed to clean up project temp file {:?}: {}",
                temp_file, e
            );
        }
    }

    if let Err(e) = fs::remove_dir_all(&workspace.temp_dir) {
        eprintln!(
            "[render] Failed to clean up temp dir {:?}: {}",
            workspace.temp_dir, e
        );
    }

    Ok(RenderNativeResult {
        output: output_bytes,
        stderr,
        exit_code,
        duration_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_relative_project_path() {
        assert_eq!(
            normalize_relative_project_path("foo/bar/baz.scad").unwrap(),
            PathBuf::from("foo/bar/baz.scad")
        );
        assert_eq!(
            normalize_relative_project_path("foo/../bar.scad").unwrap(),
            PathBuf::from("bar.scad")
        );
        assert!(normalize_relative_project_path("../escaping.scad").is_err());
        assert!(normalize_relative_project_path("/absolute/path.scad").is_err());
    }

    #[test]
    fn test_create_render_workspace_isolated() {
        let mut aux = HashMap::new();
        aux.insert("dep.scad".to_string(), "size = 10;".to_string());

        let ws = create_render_workspace(
            "cube(10);",
            "output.off",
            &Some(aux),
            &None,
            &None,
            &None,
        )
        .unwrap();

        assert!(ws.temp_dir.exists());
        assert!(ws.input_path.exists());
        assert!(ws.temp_dir.join("dep.scad").exists());

        // Cleanup
        fs::remove_dir_all(&ws.temp_dir).ok();
    }
}

