//! Launches the Arca CLI by running the packaged Electron binary as Node.
//!
//! Why a native binary rather than the `.cmd` alone: `cmd.exe` reparses `%*` and
//! executes or truncates embedded newlines, so orchestration message bodies
//! cannot survive it (#8374). `orca.cmd` refuses those subcommands and defers
//! here.
//!
//! Why not a managed assembly: a small freshly-compiled MSIL image in a
//! user-writable directory that mutates environment variables and proxies a
//! child process is the shape antivirus MSIL heuristics are trained on, and it
//! was flagged as exactly that across several vendors (#23383).
//!
//! On a Windows server host, orcad copies this binary into its profile and
//! writes `orca-launcher.cfg` beside it; that file selects the server mode.

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{exit, Command};

const SERVER_CONFIG_FILENAME: &str = "orca-launcher.cfg";

#[cfg(windows)]
mod administrator_status;

fn main() {
    #[cfg(windows)]
    administrator_status::run_if_requested();
    let launcher = match env::current_exe() {
        Ok(path) => path,
        Err(error) => fail(&format!("Unable to start the Arca CLI: {error}")),
    };
    if let Some(config) = launcher
        .parent()
        .map(|directory| directory.join(SERVER_CONFIG_FILENAME))
        .filter(|config| config.is_file())
    {
        run_server_cli(&config);
    }

    let Some(resources_directory) = launcher.parent().and_then(Path::parent) else {
        fail(&format!(
            "Unable to locate Arca.exe next to \"{}\"",
            launcher.display()
        ))
    };
    let Some(app_directory) = resources_directory.parent() else {
        fail(&format!(
            "Unable to locate Arca.exe next to \"{}\"",
            resources_directory.display()
        ))
    };

    let Some(electron_path) = find_electron_executable(app_directory) else {
        fail(&format!(
            "Unable to locate Arca.exe next to \"{}\"",
            resources_directory.display()
        ));
    };

    let cli_path: PathBuf = resources_directory
        .join("app.asar.unpacked")
        .join("out")
        .join("cli")
        .join("index.js");
    if !cli_path.is_file() {
        fail(&format!(
            "Unable to locate the Arca CLI entrypoint at \"{}\"",
            cli_path.display()
        ));
    }

    // Preserve duplicate PATH/Path entries by inheriting this process’s environment verbatim; an explicit map broke #12046.
    move_environment_variable("NODE_OPTIONS", "ORCA_NODE_OPTIONS");
    move_environment_variable(
        "NODE_REPL_EXTERNAL_MODULE",
        "ORCA_NODE_REPL_EXTERNAL_MODULE",
    );
    env::set_var("ORCA_WINDOWS_PACKAGED_CLI_LAUNCHER", "1");
    let requested_command = env::var("ORCA_CLI_COMMAND").unwrap_or_default();
    env::set_var(
        "ORCA_CLI_COMMAND",
        if requested_command == "orca-ide" {
            "orca-ide"
        } else {
            "orca"
        },
    );

    if let Some(bun_aot_path) =
        resolve_desktop_bun_aot_runtime(&electron_path, resources_directory)
    {
        for name in ["ELECTRON_RUN_AS_NODE", "BUN_BE_BUN", "BUN_OPTIONS"] {
            env::remove_var(name);
        }
        // The runtime lives in the profile, so it cannot find the app's resources by itself.
        env::set_var("ORCA_CLI_ELECTRON_EXECUTABLE", &electron_path);
        env::set_var(
            "ORCA_CLI_APP_ROOT",
            resources_directory.join("app.asar.unpacked"),
        );
        env::set_var("ORCA_APP_RESOURCES_PATH", resources_directory);
        run_cli_with_prefix(
            &bun_aot_path,
            &[OsString::from("--orca-internal-child")],
            Path::new("cli"),
        );
    }

    env::set_var("ELECTRON_RUN_AS_NODE", "1");
    run_cli(&electron_path, &cli_path)
}

/// Packaged desktop executable name. New builds ship Arca.exe; older installs
/// still carry Orca.exe, so the launcher accepts either while preferring Arca.
const ELECTRON_EXECUTABLE_NAMES: [&str; 2] = ["Arca.exe", "Orca.exe"];

fn find_electron_executable(app_directory: &Path) -> Option<PathBuf> {
    ELECTRON_EXECUTABLE_NAMES.iter().find_map(|name| {
        let candidate = app_directory.join(name);
        candidate.is_file().then_some(candidate)
    })
}

fn should_use_electron_only_cli() -> bool {
    let mut args = env::args_os().skip(1);
    let Some(first) = args.next() else {
        return false;
    };
    let Some(first_str) = first.to_str() else {
        return false;
    };
    let electron_only_head =
        matches!(first_str, "open" | "serve" | "profile") || first_str.starts_with('-');
    if !electron_only_head {
        return false;
    }
    args.next().is_some() || !matches!(first_str, "--version" | "-v" | "--help")
}

fn read_packaged_version(package_json_path: &Path) -> Option<String> {
    let contents = fs::read_to_string(package_json_path).ok()?;
    for line in contents.lines() {
        let Some((_, after_key)) = line.split_once("\"version\"") else {
            continue;
        };
        let after_colon = after_key.trim_start().strip_prefix(':')?.trim_start();
        let rest = after_colon.strip_prefix('"')?;
        let end = rest.find('"')?;
        let version = &rest[..end];
        if !version.is_empty()
            && !version.contains("..")
            && version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'-'))
        {
            return Some(version.to_string());
        }
        return None;
    }
    None
}

/// Map the selected packaged desktop executable to its own product user-data directory.
/// Never let an Arca.exe installation read legacy Orca.exe user data (or vice versa).
fn desktop_product_user_data_dir_name(electron_executable: &Path) -> Option<&'static str> {
    let file_name = electron_executable.file_name()?.to_str()?;
    if file_name.eq_ignore_ascii_case("Arca.exe") {
        Some("Arca")
    } else if file_name.eq_ignore_ascii_case("Orca.exe") {
        Some("Orca")
    } else {
        None
    }
}

/// Normalize a Windows path into a case-insensitive component list for identity checks.
/// Pure string work so it never depends on the path existing on disk, and works identically
/// in unit tests on non-Windows hosts.
///
/// Win32 extended-length and device prefixes (`\\?\` and `\\.\`, slash or backslash forms)
/// are unified with the plain namespace before segment splitting, so a verbatim path such as
/// `\\?\C:\...` or `\\?\UNC\server\share\...` compares equal to its plain form.
fn normalize_windows_path_identity(path: &Path) -> Option<Vec<String>> {
    let raw = path.to_str()?.replace('\\', "/");
    let mut rest: &str = raw.as_str();
    let mut has_device_prefix = false;
    if let Some(after) = rest
        .strip_prefix("//?/")
        .or_else(|| rest.strip_prefix("//./"))
    {
        rest = after;
        has_device_prefix = true;
    }

    if has_device_prefix {
        if let Some(unc_rest) = strip_unc_keyword_prefix(rest) {
            if let Some((server, share, tail)) = split_unc_root(unc_rest) {
                return Some(build_unc_identity(server, share, tail));
            }
        }
    }

    if let Some((drive, tail)) = split_drive_root(rest) {
        let mut parts = vec![drive];
        push_identity_segments(&mut parts, tail, 1);
        return Some(parts);
    }

    if let Some(unc_body) = rest.strip_prefix("//") {
        if let Some((server, share, tail)) = split_unc_root(unc_body) {
            return Some(build_unc_identity(server, share, tail));
        }
    }

    let mut parts: Vec<String> = Vec::new();
    push_identity_segments(&mut parts, rest, 0);
    Some(parts)
}

fn build_unc_identity(server: &str, share: &str, tail: &str) -> Vec<String> {
    let mut parts = vec![
        String::from("//"),
        server.to_ascii_lowercase(),
        share.to_ascii_lowercase(),
    ];
    push_identity_segments(&mut parts, tail, 3);
    parts
}

fn push_identity_segments(parts: &mut Vec<String>, tail: &str, root_len: usize) {
    for segment in tail.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                let can_pop =
                    parts.len() > root_len && parts.last().map(String::as_str) != Some("..");
                if can_pop {
                    parts.pop();
                } else if root_len == 0 {
                    parts.push(String::from(".."));
                }
            }
            other => parts.push(other.to_ascii_lowercase()),
        }
    }
}

fn strip_unc_keyword_prefix(rest: &str) -> Option<&str> {
    let bytes = rest.as_bytes();
    if bytes.len() >= 4
        && bytes[0].eq_ignore_ascii_case(&b'u')
        && bytes[1].eq_ignore_ascii_case(&b'n')
        && bytes[2].eq_ignore_ascii_case(&b'c')
        && bytes[3] == b'/'
    {
        Some(&rest[4..])
    } else {
        None
    }
}

fn split_drive_root(rest: &str) -> Option<(String, &str)> {
    let bytes = rest.as_bytes();
    if bytes.len() < 2 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' {
        return None;
    }
    if bytes.len() > 2 && bytes[2] != b'/' {
        return None;
    }
    let drive = format!("{}:", (bytes[0] as char).to_ascii_lowercase());
    let tail = if bytes.len() > 2 { &rest[3..] } else { "" };
    Some((drive, tail))
}

fn split_unc_root(body: &str) -> Option<(&str, &str, &str)> {
    let mut segments = body.splitn(3, '/');
    let server = segments.next()?;
    let share = segments.next()?;
    let tail = segments.next().unwrap_or("");
    if server.is_empty() || share.is_empty() {
        return None;
    }
    Some((server, share, tail))
}

fn path_identity_is_same_or_descendant(candidate: &[String], base: &[String]) -> bool {
    !base.is_empty() && candidate.starts_with(base)
}

fn desktop_bun_aot_user_data_candidates(
    electron_executable: &Path,
    custom_user_data_path: Option<&OsStr>,
    appdata: Option<&OsStr>,
) -> Vec<PathBuf> {
    let Some(product_user_data_dir) = desktop_product_user_data_dir_name(electron_executable) else {
        return Vec::new();
    };
    let other_product_user_data_dir = match product_user_data_dir {
        "Arca" => "Orca",
        "Orca" => "Arca",
        _ => return Vec::new(),
    };
    let mut forbidden_user_data_dirs: Vec<Vec<String>> = Vec::new();
    if let Some(base) = appdata.filter(|value| !value.is_empty()) {
        let other_product_dir = Path::new(base).join(other_product_user_data_dir);
        if let Some(normalized) = normalize_windows_path_identity(&other_product_dir) {
            forbidden_user_data_dirs.push(normalized);
        }
    }
    let mut candidates = Vec::new();
    if let Some(custom) = custom_user_data_path.filter(|value| !value.is_empty()) {
        let custom_path = Path::new(custom);
        let is_other_product_dir = normalize_windows_path_identity(custom_path)
            .map(|normalized| {
                forbidden_user_data_dirs
                    .iter()
                    .any(|forbidden| path_identity_is_same_or_descendant(&normalized, forbidden))
            })
            .unwrap_or(false);
        if !is_other_product_dir {
            candidates.push(custom_path.to_path_buf());
        }
    }
    if let Some(base) = appdata.filter(|value| !value.is_empty()) {
        candidates.push(Path::new(base).join(product_user_data_dir));
    }
    candidates
}

fn resolve_desktop_bun_aot_runtime(
    electron_executable: &Path,
    resources_directory: &Path,
) -> Option<PathBuf> {
    if env::var_os("ORCA_DISABLE_BUN_AOT_RUNTIME").as_deref() == Some(OsStr::new("1"))
        || should_use_electron_only_cli()
    {
        return None;
    }
    let custom_user_data_path = env::var_os("ORCA_USER_DATA_PATH");
    let appdata = env::var_os("APPDATA");
    resolve_desktop_bun_aot_runtime_from_context(
        electron_executable,
        resources_directory,
        custom_user_data_path.as_deref(),
        appdata.as_deref(),
    )
}

fn resolve_desktop_bun_aot_runtime_from_context(
    electron_executable: &Path,
    resources_directory: &Path,
    custom_user_data_path: Option<&OsStr>,
    appdata: Option<&OsStr>,
) -> Option<PathBuf> {
    let roots: Vec<PathBuf> = desktop_bun_aot_user_data_candidates(
        electron_executable,
        custom_user_data_path,
        appdata,
    )
    .into_iter()
    .map(|path| path.join("runtime").join("bun-aot"))
    .filter(|root| root.is_dir())
    .collect();
    if roots.is_empty() {
        return None;
    }
    let version = read_packaged_version(
        &resources_directory
            .join("app.asar.unpacked")
            .join("out")
            .join("package.json"),
    )?;
    let bundled_runtime = resources_directory
        .join("runtime")
        .join("bun-aot")
        .join("orca-runtime.exe");
    let has_bundled = bundled_runtime.is_file();
    for root in roots {
        let aot_dir = root.join(&version);
        if !aot_dir.join(".cli-enabled").is_file() {
            continue;
        }
        if has_bundled {
            return Some(bundled_runtime);
        }
        let runtime = aot_dir.join("orca-runtime.exe");
        if runtime.is_file() {
            return Some(runtime);
        }
    }
    None
}

/// The server mode: the pinned Node runs the active slot's CLI under the
/// server's profile, as the POSIX launcher does.
fn run_server_cli(config_path: &Path) -> ! {
    let config = fs::read_to_string(config_path).unwrap_or_else(|error| {
        fail(&format!(
            "Unable to read the Arca CLI configuration at \"{}\": {error}",
            config_path.display()
        ))
    });
    let node_path = PathBuf::from(config_value(&config, "node", config_path));
    let cli_path = PathBuf::from(config_value(&config, "cli", config_path));
    let user_data_path = config_value(&config, "user-data", config_path);
    let runtime_kind = optional_config_value(&config, "runtime");
    if !node_path.is_file() {
        fail(&format!(
            "Unable to locate \"{}\"; reconnect to the Arca server to refresh the CLI",
            node_path.display()
        ));
    }
    if runtime_kind != Some("bun-aot") && !cli_path.is_file() {
        fail(&format!(
            "Unable to locate \"{}\"; reconnect to the Arca server to refresh the CLI",
            cli_path.display()
        ));
    }
    env::set_var("ORCA_USER_DATA_PATH", user_data_path);
    for name in [
        "BUN_OPTIONS",
        "NODE_OPTIONS",
        "NODE_REPL_EXTERNAL_MODULE",
        "ELECTRON_RUN_AS_NODE",
        // A server started by the desktop's `orca serve` inherits this marker, which would make
        // orchestration demand a bare `orca` resume command.
        "ORCA_WINDOWS_PACKAGED_CLI_LAUNCHER",
    ] {
        env::remove_var(name);
    }
    if runtime_kind == Some("bun-aot") {
        env::remove_var("BUN_BE_BUN");
        run_cli_with_prefix(
            &node_path,
            &[OsString::from("--orca-internal-child")],
            Path::new("cli"),
        )
    } else if runtime_kind == Some("bun-compiled") {
        env::set_var("BUN_BE_BUN", "1");
        // Block BUN_BE_BUN interpreter mode from autoloading cwd bunfig.toml preloads or .env files.
        // Use create_new so concurrent first-run invocations never race with ERROR_SHARING_VIOLATION.
        let empty_config = config_path.with_file_name("bunfig.empty.toml");
        if let Err(error) = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&empty_config)
        {
            if error.kind() != std::io::ErrorKind::AlreadyExists {
                fail(&format!(
                    "Unable to initialize empty Bun config at \"{}\": {error}",
                    empty_config.display()
                ));
            }
        }
        let mut config_flag = OsString::from("--config=");
        config_flag.push(empty_config.as_os_str());
        run_cli_with_prefix(
            &node_path,
            &[config_flag, OsString::from("--no-env-file")],
            &cli_path,
        )
    } else {
        env::remove_var("BUN_BE_BUN");
        run_cli(&node_path, &cli_path)
    }
}

fn optional_config_value<'a>(config: &'a str, key: &str) -> Option<&'a str> {
    config.lines().find_map(|line| {
        line.split_once('=')
            .filter(|(name, value)| *name == key && !value.is_empty())
            .map(|(_, value)| value)
    })
}

fn config_value<'a>(config: &'a str, key: &str, config_path: &Path) -> &'a str {
    optional_config_value(config, key).unwrap_or_else(|| {
        fail(&format!(
            "The Arca CLI configuration at \"{}\" has no {key}",
            config_path.display()
        ))
    })
}

fn run_cli(program: &Path, cli_path: &Path) -> ! {
    run_cli_with_prefix(program, &[], cli_path)
}

fn run_cli_with_prefix(program: &Path, prefix_args: &[OsString], cli_path: &Path) -> ! {
    // Each argument stays its own argv entry, so a body holding newlines reaches
    // the CLI intact.
    let mut command = Command::new(program);
    command
        .args(prefix_args)
        .arg(cli_path)
        .args(env::args_os().skip(1));

    match command.status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(error) => fail(&format!("Unable to start the Arca CLI: {error}")),
    }
}

fn move_environment_variable(source_name: &str, target_name: &str) {
    match env::var_os(source_name) {
        // A missing source clears the target, so a stale value cannot leak in.
        None => env::remove_var(target_name),
        Some(value) => {
            env::remove_var(source_name);
            env::set_var(target_name, value);
        }
    }
}

fn fail(message: &str) -> ! {
    eprintln!("{message}");
    exit(1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn scratch_dir(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = env::temp_dir().join(format!("arca-cli-launcher-{label}-{unique}"));
        fs::create_dir_all(&dir).expect("create scratch dir");
        dir
    }

    fn write_packaged_version(resources: &Path, version: &str) {
        let out = resources.join("app.asar.unpacked").join("out");
        fs::create_dir_all(&out).expect("create packaged out dir");
        fs::write(
            out.join("package.json"),
            format!("{{\n  \"version\": \"{version}\"\n}}\n"),
        )
        .expect("write packaged version");
    }

    fn write_bun_aot_runtime(user_data: &Path, version: &str) -> PathBuf {
        let aot_dir = user_data.join("runtime").join("bun-aot").join(version);
        fs::create_dir_all(&aot_dir).expect("create bun-aot dir");
        let runtime = aot_dir.join("orca-runtime.exe");
        fs::write(&runtime, b"runtime").expect("write runtime");
        fs::write(aot_dir.join(".cli-enabled"), b"1\n").expect("write cli-enabled marker");
        runtime
    }

    #[test]
    fn prefers_arca_executable_when_both_exist() {
        let dir = scratch_dir("both");
        fs::write(dir.join("Arca.exe"), b"new").expect("write arca");
        fs::write(dir.join("Orca.exe"), b"old").expect("write orca");
        assert_eq!(find_electron_executable(&dir), Some(dir.join("Arca.exe")));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn falls_back_to_legacy_orca_executable() {
        let dir = scratch_dir("legacy");
        fs::write(dir.join("Orca.exe"), b"old").expect("write orca");
        assert_eq!(find_electron_executable(&dir), Some(dir.join("Orca.exe")));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn returns_none_when_no_executable_is_present() {
        let dir = scratch_dir("missing");
        assert_eq!(find_electron_executable(&dir), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn arca_executable_ignores_legacy_orca_bun_aot_when_its_own_is_disabled() {
        let root = scratch_dir("side-by-side-disabled");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        let custom = root.join("custom-user-data");
        write_packaged_version(&resources, "1.4.311");
        fs::create_dir_all(&custom).expect("create custom user data dir");
        // Orca has a ready same-version runtime; Arca has the runtime binary but no .cli-enabled marker.
        write_bun_aot_runtime(&appdata.join("Orca"), "1.4.311");
        let arca_aot_dir = appdata
            .join("Arca")
            .join("runtime")
            .join("bun-aot")
            .join("1.4.311");
        fs::create_dir_all(&arca_aot_dir).expect("create arca aot dir");
        fs::write(arca_aot_dir.join("orca-runtime.exe"), b"runtime").expect("write arca runtime");

        let arca_exe = root.join("Arca.exe");
        assert_eq!(
            resolve_desktop_bun_aot_runtime_from_context(
                &arca_exe,
                &resources,
                None,
                Some(appdata.as_os_str()),
            ),
            None
        );
        assert_eq!(
            resolve_desktop_bun_aot_runtime_from_context(
                &arca_exe,
                &resources,
                Some(custom.as_os_str()),
                Some(appdata.as_os_str()),
            ),
            None
        );
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn arca_executable_uses_its_own_bun_aot_when_enabled() {
        let root = scratch_dir("side-by-side-arca");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        let arca_runtime = write_bun_aot_runtime(&appdata.join("Arca"), "1.4.311");
        write_bun_aot_runtime(&appdata.join("Orca"), "1.4.311");

        let resolved = resolve_desktop_bun_aot_runtime_from_context(
            &root.join("Arca.exe"),
            &resources,
            None,
            Some(appdata.as_os_str()),
        );
        assert_eq!(resolved, Some(arca_runtime));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn legacy_orca_executable_reads_only_the_orca_user_data_dir() {
        let root = scratch_dir("legacy-orca-aot");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        let orca_runtime = write_bun_aot_runtime(&appdata.join("Orca"), "1.4.311");
        write_bun_aot_runtime(&appdata.join("Arca"), "1.4.311");

        let resolved = resolve_desktop_bun_aot_runtime_from_context(
            &root.join("Orca.exe"),
            &resources,
            None,
            Some(appdata.as_os_str()),
        );
        assert_eq!(resolved, Some(orca_runtime));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn normalizes_windows_paths_case_insensitively() {
        let exact = normalize_windows_path_identity(Path::new(r"C:\Users\Test\AppData\Orca"));
        let slash = normalize_windows_path_identity(Path::new("c:/users/test/appdata/orca/"));
        let dot = normalize_windows_path_identity(Path::new(
            r"C:\Users\Test\AppData\.\Other\..\Orca",
        ));
        assert_eq!(exact, slash);
        assert_eq!(exact, dot);
        assert_ne!(
            exact,
            normalize_windows_path_identity(Path::new(r"C:\Users\Test\AppData\Arca"))
        );
        assert_ne!(
            exact,
            normalize_windows_path_identity(Path::new(r"C:\Users\Test\AppData\Orca2"))
        );
    }

    #[test]
    fn arca_executable_rejects_orca_appdata_user_data_path_even_with_bundled_runtime() {
        let root = scratch_dir("reject-orca-appdata");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        // Only Orca has an enabled runtime; Arca has the runtime binary but no marker.
        write_bun_aot_runtime(&appdata.join("Orca"), "1.4.311");
        let arca_aot_dir = appdata
            .join("Arca")
            .join("runtime")
            .join("bun-aot")
            .join("1.4.311");
        fs::create_dir_all(&arca_aot_dir).expect("create arca aot dir");
        fs::write(arca_aot_dir.join("orca-runtime.exe"), b"runtime").expect("write arca runtime");
        let bundled_dir = resources.join("runtime").join("bun-aot");
        fs::create_dir_all(&bundled_dir).expect("create bundled runtime dir");
        fs::write(bundled_dir.join("orca-runtime.exe"), b"bundled")
            .expect("write bundled runtime");

        let arca_exe = root.join("Arca.exe");
        let appdata_text = appdata.to_string_lossy().replace('\\', "/");
        let variants = vec![
            appdata.join("Orca").to_string_lossy().into_owned(),
            format!("{}/orca/", appdata_text.to_ascii_lowercase()),
            format!("{}/./Orca/.", appdata_text),
            format!("{}/Other/../Orca", appdata_text),
        ];
        for variant in variants {
            let resolved = resolve_desktop_bun_aot_runtime_from_context(
                &arca_exe,
                &resources,
                Some(OsStr::new(variant.as_str())),
                Some(appdata.as_os_str()),
            );
            assert_eq!(resolved, None, "variant should be rejected: {variant}");
        }
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn legacy_orca_executable_rejects_arca_appdata_user_data_path() {
        let root = scratch_dir("legacy-orca-reject-arca");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        write_bun_aot_runtime(&appdata.join("Arca"), "1.4.311");

        let resolved = resolve_desktop_bun_aot_runtime_from_context(
            &root.join("Orca.exe"),
            &resources,
            Some(appdata.join("Arca").as_os_str()),
            Some(appdata.as_os_str()),
        );
        assert_eq!(resolved, None);
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn genuine_custom_user_data_path_prefers_bundled_runtime() {
        let root = scratch_dir("custom-bundled");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        let custom = root.join("custom-user-data");
        write_packaged_version(&resources, "1.4.311");
        write_bun_aot_runtime(&custom, "1.4.311");
        let bundled_dir = resources.join("runtime").join("bun-aot");
        fs::create_dir_all(&bundled_dir).expect("create bundled runtime dir");
        let bundled_runtime = bundled_dir.join("orca-runtime.exe");
        fs::write(&bundled_runtime, b"bundled").expect("write bundled runtime");

        let resolved = resolve_desktop_bun_aot_runtime_from_context(
            &root.join("Arca.exe"),
            &resources,
            Some(custom.as_os_str()),
            Some(appdata.as_os_str()),
        );
        assert_eq!(resolved, Some(bundled_runtime));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn genuine_custom_user_data_path_uses_its_runtime_when_bundled_is_absent() {
        let root = scratch_dir("custom-user-data-runtime");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        let custom = root.join("custom-user-data");
        write_packaged_version(&resources, "1.4.311");
        let custom_runtime = write_bun_aot_runtime(&custom, "1.4.311");

        let resolved = resolve_desktop_bun_aot_runtime_from_context(
            &root.join("Arca.exe"),
            &resources,
            Some(custom.as_os_str()),
            Some(appdata.as_os_str()),
        );
        assert_eq!(resolved, Some(custom_runtime));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn normalizes_windows_extended_length_and_device_paths() {
        let plain_drive =
            normalize_windows_path_identity(Path::new(r"C:\Users\Test\AppData\Roaming\Orca"));
        let verbatim_drive = normalize_windows_path_identity(Path::new(
            r"\\?\C:\Users\Test\AppData\Roaming\Orca\",
        ));
        let verbatim_drive_slash = normalize_windows_path_identity(Path::new(
            "//?/C:/Users/Test/AppData/Roaming/Orca/",
        ));
        let device_drive =
            normalize_windows_path_identity(Path::new(r"\\.\C:\Users\Test\AppData\Roaming\Orca"));
        let device_drive_slash = normalize_windows_path_identity(Path::new(
            "//./c:/USERS/test/appdata/roaming/orca",
        ));
        assert_eq!(
            plain_drive,
            Some(vec![
                "c:".to_string(),
                "users".to_string(),
                "test".to_string(),
                "appdata".to_string(),
                "roaming".to_string(),
                "orca".to_string(),
            ])
        );
        assert_eq!(plain_drive, verbatim_drive);
        assert_eq!(plain_drive, verbatim_drive_slash);
        assert_eq!(plain_drive, device_drive);
        assert_eq!(plain_drive, device_drive_slash);

        let plain_unc = normalize_windows_path_identity(Path::new(r"\\server\share\appdata\orca"));
        let verbatim_unc = normalize_windows_path_identity(Path::new(
            r"\\?\UNC\Server\Share\AppData\Orca\",
        ));
        let verbatim_unc_slash =
            normalize_windows_path_identity(Path::new("//?/unc/server/share/appdata/orca"));
        let device_unc =
            normalize_windows_path_identity(Path::new(r"\\.\unc\Server\Share\AppData\Orca"));
        assert_eq!(
            plain_unc,
            Some(vec![
                "//".to_string(),
                "server".to_string(),
                "share".to_string(),
                "appdata".to_string(),
                "orca".to_string(),
            ])
        );
        assert_eq!(plain_unc, verbatim_unc);
        assert_eq!(plain_unc, verbatim_unc_slash);
        assert_eq!(plain_unc, device_unc);
    }

    #[test]
    fn normalizes_verbatim_paths_without_escaping_roots() {
        assert_eq!(
            normalize_windows_path_identity(Path::new(
                r"\\?\C:\Users\Test\Other\..\AppData\.\Roaming\Orca"
            )),
            normalize_windows_path_identity(Path::new(r"C:\Users\Test\AppData\Roaming\Orca"))
        );
        assert_eq!(
            normalize_windows_path_identity(Path::new(r"\\?\C:\..\..\Users\Test")),
            normalize_windows_path_identity(Path::new(r"C:\Users\Test"))
        );
        assert_eq!(
            normalize_windows_path_identity(Path::new(
                r"\\?\UNC\server\share\appdata\..\Orca"
            )),
            normalize_windows_path_identity(Path::new(r"\\server\share\Orca"))
        );
        assert_eq!(
            normalize_windows_path_identity(Path::new(
                r"\\?\UNC\server\share\..\..\orcas"
            )),
            normalize_windows_path_identity(Path::new(r"\\server\share\orcas"))
        );
    }

    #[test]
    fn path_identity_descendant_check_still_distinguishes_siblings() {
        let base = normalize_windows_path_identity(Path::new(
            r"C:\Users\Test\AppData\Roaming\Orca",
        ))
        .expect("base identity");
        let child = normalize_windows_path_identity(Path::new(
            r"\\?\C:\Users\Test\AppData\Roaming\Orca\runtime",
        ))
        .expect("child identity");
        let sibling = normalize_windows_path_identity(Path::new(
            r"\\?\C:\Users\Test\AppData\Roaming\OrcaCustom",
        ))
        .expect("sibling identity");
        assert!(path_identity_is_same_or_descendant(&child, &base));
        assert!(!path_identity_is_same_or_descendant(&sibling, &base));

        let unc_base =
            normalize_windows_path_identity(Path::new(r"\\server\share\roaming\Orca"))
                .expect("unc base identity");
        let unc_sibling = normalize_windows_path_identity(Path::new(
            r"\\?\UNC\server\share\roaming\OrcaCustom",
        ))
        .expect("unc sibling identity");
        assert!(!path_identity_is_same_or_descendant(&unc_sibling, &unc_base));
    }

    #[test]
    fn arca_executable_rejects_verbatim_orca_user_data_path_even_with_bundled_runtime() {
        let root = scratch_dir("reject-verbatim-appdata-orca");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        // Orca has an enabled runtime; Arca has only a bundled runtime binary.
        write_bun_aot_runtime(&appdata.join("Orca"), "1.4.311");
        let bundled_dir = resources.join("runtime").join("bun-aot");
        fs::create_dir_all(&bundled_dir).expect("create bundled runtime dir");
        fs::write(bundled_dir.join("orca-runtime.exe"), b"bundled")
            .expect("write bundled runtime");

        let arca_exe = root.join("Arca.exe");
        let orca_dir = appdata.join("Orca");
        let appdata_text = appdata.to_string_lossy().replace('\\', "/");
        let variants = vec![
            format!(r"\\?\{}", orca_dir.to_string_lossy().replace('/', "\\")),
            format!("//?/{}/orca/", appdata_text.to_ascii_lowercase()),
            format!(r"\\.\{}", orca_dir.to_string_lossy().replace('/', "\\")),
        ];
        for variant in variants {
            let candidates = desktop_bun_aot_user_data_candidates(
                &arca_exe,
                Some(OsStr::new(variant.as_str())),
                Some(appdata.as_os_str()),
            );
            assert_eq!(
                candidates,
                vec![appdata.join("Arca")],
                "variant should be rejected: {variant}"
            );
            let resolved = resolve_desktop_bun_aot_runtime_from_context(
                &arca_exe,
                &resources,
                Some(OsStr::new(variant.as_str())),
                Some(appdata.as_os_str()),
            );
            assert_eq!(resolved, None, "variant should be rejected: {variant}");
        }
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn arca_executable_rejects_verbatim_unc_orca_user_data_path_even_with_bundled_runtime() {
        let root = scratch_dir("reject-verbatim-unc-orca");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        let bundled_dir = resources.join("runtime").join("bun-aot");
        fs::create_dir_all(&bundled_dir).expect("create bundled runtime dir");
        fs::write(bundled_dir.join("orca-runtime.exe"), b"bundled")
            .expect("write bundled runtime");

        let arca_exe = root.join("Arca.exe");
        let unc_appdata = OsStr::new(r"\\server\share\roaming");
        let variants = [
            r"\\?\UNC\server\share\roaming\Orca",
            r"\\?\unc\SERVER\Share\Roaming\Orca",
            r"\\.\UNC\server\share\roaming\Orca",
            "//?/UNC/server/share/roaming/Orca/",
        ];
        let unc_root =
            normalize_windows_path_identity(&Path::new(unc_appdata).join("Orca"))
                .expect("unc root identity");
        for variant in variants {
            let candidates = desktop_bun_aot_user_data_candidates(
                &arca_exe,
                Some(OsStr::new(variant)),
                Some(unc_appdata),
            );
            assert_eq!(
                candidates,
                vec![Path::new(unc_appdata).join("Arca")],
                "variant should be rejected: {variant}"
            );
            let normalized = normalize_windows_path_identity(Path::new(variant))
                .expect("variant identity");
            assert!(
                path_identity_is_same_or_descendant(&normalized, &unc_root),
                "variant should match the forbidden UNC user-data root: {variant}"
            );
        }
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn legacy_orca_executable_rejects_verbatim_arca_user_data_paths() {
        let root = scratch_dir("legacy-orca-reject-verbatim-arca");
        let appdata = root.join("AppData");
        let resources = root.join("resources");
        write_packaged_version(&resources, "1.4.311");
        write_bun_aot_runtime(&appdata.join("Arca"), "1.4.311");
        let bundled_dir = resources.join("runtime").join("bun-aot");
        fs::create_dir_all(&bundled_dir).expect("create bundled runtime dir");
        fs::write(bundled_dir.join("orca-runtime.exe"), b"bundled")
            .expect("write bundled runtime");

        let orca_exe = root.join("Orca.exe");
        let arca_dir = appdata.join("Arca");
        let appdata_text = appdata.to_string_lossy().replace('\\', "/");
        let variants = vec![
            format!(r"\\?\{}", arca_dir.to_string_lossy().replace('/', "\\")),
            format!("//?/{}/arca/", appdata_text.to_ascii_lowercase()),
            format!(r"\\.\{}", arca_dir.to_string_lossy().replace('/', "\\")),
        ];
        for variant in variants {
            let candidates = desktop_bun_aot_user_data_candidates(
                &orca_exe,
                Some(OsStr::new(variant.as_str())),
                Some(appdata.as_os_str()),
            );
            assert_eq!(
                candidates,
                vec![appdata.join("Orca")],
                "variant should be rejected: {variant}"
            );
            let resolved = resolve_desktop_bun_aot_runtime_from_context(
                &orca_exe,
                &resources,
                Some(OsStr::new(variant.as_str())),
                Some(appdata.as_os_str()),
            );
            assert_eq!(resolved, None, "variant should be rejected: {variant}");
        }

        let unc_variants = [
            r"\\?\UNC\server\share\roaming\Arca",
            r"\\?\unc\SERVER\Share\Roaming\Arca",
            r"\\.\UNC\server\share\roaming\Arca",
        ];
        let unc_appdata = OsStr::new(r"\\server\share\roaming");
        let unc_root =
            normalize_windows_path_identity(&Path::new(unc_appdata).join("Arca"))
                .expect("unc root identity");
        for variant in unc_variants {
            let candidates = desktop_bun_aot_user_data_candidates(
                &orca_exe,
                Some(OsStr::new(variant)),
                Some(unc_appdata),
            );
            assert_eq!(
                candidates,
                vec![Path::new(unc_appdata).join("Orca")],
                "variant should be rejected: {variant}"
            );
            let normalized = normalize_windows_path_identity(Path::new(variant))
                .expect("variant identity");
            assert!(
                path_identity_is_same_or_descendant(&normalized, &unc_root),
                "variant should match the forbidden UNC user-data root: {variant}"
            );
        }
        fs::remove_dir_all(root).ok();
    }
}
