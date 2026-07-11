use serde::Serialize;
use std::collections::HashMap;

#[derive(Clone)]
struct CpuSample {
    idle: f64,
    io_wait: f64,
    total: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerMetrics {
    connection_id: String,
    collected_at: u64,
    cpu: f64,
    io_wait: Option<f64>,
    sample_window_seconds: u64,
    memory: f64,
    disk: f64,
    load: f64,
    load_per_core: Option<f64>,
    uptime_days: f64,
    network: Option<ServerNetworkRate>,
    system: ServerSystemInfo,
    process: ServerProcessInfo,
    swap: ServerSwapInfo,
    disks: Vec<ServerDiskInfo>,
    networks: Vec<ServerNetworkInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerSystemInfo {
    os: String,
    kernel: String,
    arch: String,
    cpu_model: String,
    cpu_cores: Option<u64>,
    collector: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerProcessInfo {
    processes: Option<u64>,
    threads: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerSwapInfo {
    total_kb: Option<u64>,
    used_kb: Option<u64>,
    usage: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ServerDiskInfo {
    filesystem: String,
    fs_type: String,
    mount: String,
    size_kb: u64,
    used_kb: u64,
    usage: f64,
    inode_usage: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerNetworkInfo {
    name: String,
    rx_bytes_per_second: Option<u64>,
    tx_bytes_per_second: Option<u64>,
    rx_errors: u64,
    tx_errors: u64,
    rx_dropped: u64,
    tx_dropped: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerNetworkRate {
    rx_bytes_per_second: u64,
    tx_bytes_per_second: u64,
}

pub fn parse_server_metrics_snapshot(
    connection_id: String,
    collected_at: u64,
    raw: &str,
) -> Result<ServerMetrics, String> {
    let sections = split_monitor_sections(raw);
    let cpu1 = parse_cpu_sample(first_monitor_line(&sections, "CPU1")).unwrap_or_default();
    let cpu3 = parse_cpu_sample(
        first_monitor_line(&sections, "CPU3").or_else(|| first_monitor_line(&sections, "CPU2")),
    )
    .unwrap_or_default();
    let memory_info = parse_memory_info(section_monitor_text(&sections, "MEM"))
        .unwrap_or((0.0, empty_swap_info()));
    let disk = parse_disk_usage(section_monitor_text(&sections, "DISK")).unwrap_or(0.0);
    let load = parse_load(first_monitor_line(&sections, "LOAD")).unwrap_or(0.0);
    let uptime_days = parse_uptime_days(first_monitor_line(&sections, "UPTIME")).unwrap_or(0.0);
    let sample_window_seconds = 2;
    let networks = parse_network_interfaces(
        section_monitor_text(&sections, "NET2").or_else(|| section_monitor_text(&sections, "NET")),
        section_monitor_text(&sections, "NET1"),
        sample_window_seconds,
    );
    let (cpu, io_wait) = parse_cpu_usage(&cpu1, &cpu3);
    let system = parse_system_info(
        section_monitor_text(&sections, "OS"),
        first_monitor_line(&sections, "UNAME"),
        section_monitor_text(&sections, "CPUINFO"),
    );
    let network = summarize_network_rate(&networks);
    let load_per_core = system
        .cpu_cores
        .filter(|cores| *cores > 0)
        .map(|cores| round_to(load / cores as f64, 2));

    Ok(ServerMetrics {
        connection_id,
        collected_at,
        cpu,
        io_wait,
        sample_window_seconds,
        memory: memory_info.0,
        disk,
        load,
        load_per_core,
        uptime_days,
        network,
        system,
        process: parse_process_info(section_monitor_text(&sections, "PROC")),
        swap: memory_info.1,
        disks: parse_disk_details(
            section_monitor_text(&sections, "DISKALL"),
            section_monitor_text(&sections, "INODE"),
        ),
        networks,
    })
}

fn split_monitor_sections(raw: &str) -> HashMap<String, Vec<String>> {
    let mut sections = HashMap::new();
    let mut current_key = String::new();

    for line in raw.lines() {
        if let Some(marker) = line
            .strip_prefix("__NOCTERM_")
            .and_then(|value| value.strip_suffix("__"))
        {
            current_key = marker.to_string();
            sections.insert(current_key.clone(), Vec::new());
            continue;
        }

        if !current_key.is_empty() {
            sections
                .entry(current_key.clone())
                .or_insert_with(Vec::new)
                .push(line.to_string());
        }
    }

    sections
}

fn first_monitor_line<'a>(
    sections: &'a HashMap<String, Vec<String>>,
    key: &str,
) -> Option<&'a str> {
    sections
        .get(key)
        .and_then(|lines| lines.iter().find(|line| !line.trim().is_empty()))
        .map(String::as_str)
}

fn section_monitor_text<'a>(
    sections: &'a HashMap<String, Vec<String>>,
    key: &str,
) -> Option<&'a Vec<String>> {
    sections.get(key)
}

fn section_lines(lines: Option<&Vec<String>>) -> impl Iterator<Item = &str> {
    lines
        .into_iter()
        .flat_map(|items| items.iter().map(String::as_str))
}

fn parse_cpu_sample(line: Option<&str>) -> Option<CpuSample> {
    let values: Vec<f64> = line
        .unwrap_or_default()
        .split_whitespace()
        .skip(1)
        .filter_map(|value| value.parse::<f64>().ok())
        .collect();
    if values.len() < 4 {
        return None;
    }

    let idle = values[3] + values.get(4).copied().unwrap_or(0.0);
    let io_wait = values.get(4).copied().unwrap_or(0.0);
    let total = values.iter().sum();
    Some(CpuSample {
        idle,
        io_wait,
        total,
    })
}

impl Default for CpuSample {
    fn default() -> Self {
        Self {
            idle: 0.0,
            io_wait: 0.0,
            total: 0.0,
        }
    }
}

fn empty_swap_info() -> ServerSwapInfo {
    ServerSwapInfo {
        total_kb: None,
        used_kb: None,
        usage: None,
    }
}

fn parse_cpu_usage(previous: &CpuSample, current: &CpuSample) -> (f64, Option<f64>) {
    let idle_delta = current.idle - previous.idle;
    let total_delta = current.total - previous.total;
    let io_wait_delta = current.io_wait - previous.io_wait;
    if total_delta <= 0.0 {
        return (0.0, None);
    }

    (
        clamp_percent(((total_delta - idle_delta) / total_delta) * 100.0),
        Some(clamp_percent((io_wait_delta / total_delta) * 100.0)),
    )
}

fn parse_memory_info(lines: Option<&Vec<String>>) -> Result<(f64, ServerSwapInfo), String> {
    let mut values = HashMap::new();
    for line in section_lines(lines) {
        let mut parts = line.split_whitespace();
        let Some(key) = parts.next().map(|value| value.trim_end_matches(':')) else {
            continue;
        };
        let Some(value) = parts.next().and_then(|value| value.parse::<u64>().ok()) else {
            continue;
        };
        values.insert(key.to_string(), value);
    }

    let total = *values.get("MemTotal").unwrap_or(&0);
    let available = values
        .get("MemAvailable")
        .or_else(|| values.get("MemFree"))
        .copied()
        .unwrap_or(0);
    if total == 0 {
        return Err("内存指标格式不正确".to_string());
    }

    let swap_total = *values.get("SwapTotal").unwrap_or(&0);
    let swap_free = *values.get("SwapFree").unwrap_or(&0);
    let swap_used = swap_total.saturating_sub(swap_free);

    Ok((
        clamp_percent(((total - available) as f64 / total as f64) * 100.0),
        ServerSwapInfo {
            total_kb: (swap_total > 0).then_some(swap_total),
            used_kb: (swap_total > 0).then_some(swap_used),
            usage: (swap_total > 0)
                .then(|| clamp_percent((swap_used as f64 / swap_total as f64) * 100.0)),
        },
    ))
}

fn parse_disk_usage(lines: Option<&Vec<String>>) -> Result<f64, String> {
    let root_row = section_lines(lines).find(|line| line.trim_end().ends_with(" /"));
    let values: Vec<&str> = root_row.unwrap_or_default().split_whitespace().collect();
    let Some(percent) = values
        .get(4)
        .and_then(|value| value.trim_end_matches('%').parse::<f64>().ok())
    else {
        return Err("磁盘指标格式不正确".to_string());
    };
    Ok(clamp_percent(percent))
}

fn parse_load(line: Option<&str>) -> Result<f64, String> {
    line.unwrap_or_default()
        .split_whitespace()
        .next()
        .and_then(|value| value.parse::<f64>().ok())
        .ok_or_else(|| "负载指标格式不正确".to_string())
}

fn parse_uptime_days(line: Option<&str>) -> Result<f64, String> {
    let uptime_seconds = line
        .unwrap_or_default()
        .split_whitespace()
        .next()
        .and_then(|value| value.parse::<f64>().ok())
        .ok_or_else(|| "运行时长指标格式不正确".to_string())?;
    Ok((uptime_seconds / 86_400.0).max(0.0))
}

fn parse_system_info(
    os_lines: Option<&Vec<String>>,
    uname_line: Option<&str>,
    cpu_lines: Option<&Vec<String>>,
) -> ServerSystemInfo {
    let mut os_values = HashMap::new();
    for line in section_lines(os_lines) {
        if let Some((key, value)) = line.split_once('=') {
            os_values.insert(
                key.to_string(),
                value.trim_matches('"').trim_matches('\'').to_string(),
            );
        }
    }

    let uname = uname_line.unwrap_or_default();
    let uname_parts: Vec<&str> = uname.split_whitespace().collect();
    let cpu_model = section_lines(cpu_lines)
        .find(|line| line.trim_start().starts_with("model name"))
        .and_then(|line| {
            line.split_once(':')
                .map(|(_, value)| value.trim().to_string())
        })
        .unwrap_or_else(|| "--".to_string());
    let cpu_cores = section_lines(cpu_lines).find_map(|line| line.trim().parse::<u64>().ok());

    ServerSystemInfo {
        os: os_values
            .get("PRETTY_NAME")
            .or_else(|| os_values.get("NAME"))
            .cloned()
            .unwrap_or_else(|| "--".to_string()),
        kernel: if uname_parts.len() >= 2 {
            format!("{} {}", uname_parts[0], uname_parts[1])
        } else if uname.is_empty() {
            "--".to_string()
        } else {
            uname.to_string()
        },
        arch: uname_parts.last().copied().unwrap_or("--").to_string(),
        cpu_model,
        cpu_cores,
        collector: "Nocterm SSH Collector".to_string(),
    }
}

fn parse_process_info(lines: Option<&Vec<String>>) -> ServerProcessInfo {
    let mut processes = None;
    let mut threads = None;

    for line in section_lines(lines) {
        let mut parts = line.split_whitespace();
        let key = parts.next().unwrap_or_default();
        let count = parts.next().and_then(|value| value.parse::<u64>().ok());
        match key {
            "processes" => processes = count,
            "threads" => threads = count,
            _ => {}
        }
    }

    ServerProcessInfo { processes, threads }
}

fn parse_disk_details(
    disk_lines: Option<&Vec<String>>,
    inode_lines: Option<&Vec<String>>,
) -> Vec<ServerDiskInfo> {
    let inode_by_mount: HashMap<String, f64> = parse_df_rows(inode_lines)
        .into_iter()
        .map(|row| (row.mount.clone(), row.usage))
        .collect();

    parse_df_rows(disk_lines)
        .into_iter()
        .map(|mut row| {
            row.inode_usage = inode_by_mount.get(&row.mount).copied();
            row
        })
        .collect()
}

fn parse_df_rows(lines: Option<&Vec<String>>) -> Vec<ServerDiskInfo> {
    let pseudo_file_systems = [
        "tmpfs",
        "devtmpfs",
        "overlay",
        "squashfs",
        "proc",
        "sysfs",
        "cgroup",
        "cgroup2",
        "debugfs",
        "tracefs",
        "securityfs",
        "devpts",
        "fusectl",
        "mqueue",
        "pstore",
        "autofs",
        "binfmt_misc",
        "rpc_pipefs",
        "nsfs",
    ];

    section_lines(lines)
        .skip(1)
        .filter_map(|line| {
            let values: Vec<&str> = line.split_whitespace().collect();
            let filesystem = values.first().copied().unwrap_or_default();
            let has_type = values.len() >= 7;
            let fs_type = if has_type {
                values.get(1).copied().unwrap_or("--")
            } else {
                "--"
            };
            let size_index = if has_type { 2 } else { 1 };
            let mount_index = if has_type { 6 } else { 5 };
            let mount = values.get(mount_index).copied().unwrap_or_default();
            let size_kb = values.get(size_index)?.parse::<u64>().ok()?;
            let used_kb = values.get(size_index + 1)?.parse::<u64>().ok()?;
            let usage = values
                .get(size_index + 3)?
                .trim_end_matches('%')
                .parse::<f64>()
                .ok()?;

            if filesystem.is_empty() || mount.is_empty() || pseudo_file_systems.contains(&fs_type) {
                return None;
            }

            Some(ServerDiskInfo {
                filesystem: filesystem.to_string(),
                fs_type: fs_type.to_string(),
                mount: mount.to_string(),
                size_kb,
                used_kb,
                usage: clamp_percent(usage),
                inode_usage: None,
            })
        })
        .collect()
}

#[derive(Clone)]
struct NetworkSnapshot {
    name: String,
    rx_bytes: u64,
    tx_bytes: u64,
    rx_errors: u64,
    tx_errors: u64,
    rx_dropped: u64,
    tx_dropped: u64,
}

fn parse_network_interfaces(
    current_lines: Option<&Vec<String>>,
    previous_lines: Option<&Vec<String>>,
    sample_window_seconds: u64,
) -> Vec<ServerNetworkInfo> {
    let previous = parse_network_snapshot(previous_lines);
    let current = parse_network_snapshot(current_lines);

    current
        .values()
        .map(|item| {
            let previous_item = previous.get(&item.name);
            let rx_delta = previous_item
                .filter(|previous| item.rx_bytes >= previous.rx_bytes)
                .map(|previous| item.rx_bytes - previous.rx_bytes);
            let tx_delta = previous_item
                .filter(|previous| item.tx_bytes >= previous.tx_bytes)
                .map(|previous| item.tx_bytes - previous.tx_bytes);

            ServerNetworkInfo {
                name: item.name.clone(),
                rx_bytes_per_second: rx_delta.map(|value| value / sample_window_seconds),
                tx_bytes_per_second: tx_delta.map(|value| value / sample_window_seconds),
                rx_errors: item.rx_errors,
                rx_dropped: item.rx_dropped,
                tx_errors: item.tx_errors,
                tx_dropped: item.tx_dropped,
            }
        })
        .collect()
}

fn parse_network_snapshot(lines: Option<&Vec<String>>) -> HashMap<String, NetworkSnapshot> {
    let mut interfaces = HashMap::new();

    for line in section_lines(lines) {
        let Some((name, rest)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim();
        if name == "lo" {
            continue;
        }
        let values: Vec<u64> = rest
            .split_whitespace()
            .filter_map(|value| value.parse::<u64>().ok())
            .collect();
        if values.len() < 16 {
            continue;
        }
        interfaces.insert(
            name.to_string(),
            NetworkSnapshot {
                name: name.to_string(),
                rx_bytes: values[0],
                rx_errors: values[2],
                rx_dropped: values[3],
                tx_bytes: values[8],
                tx_errors: values[10],
                tx_dropped: values[11],
            },
        );
    }

    interfaces
}

fn summarize_network_rate(networks: &[ServerNetworkInfo]) -> Option<ServerNetworkRate> {
    let mut rx_bytes_per_second = 0;
    let mut tx_bytes_per_second = 0;
    let mut has_rate = false;

    for item in networks {
        if let Some(value) = item.rx_bytes_per_second {
            rx_bytes_per_second += value;
            has_rate = true;
        }
        if let Some(value) = item.tx_bytes_per_second {
            tx_bytes_per_second += value;
            has_rate = true;
        }
    }

    has_rate.then_some(ServerNetworkRate {
        rx_bytes_per_second,
        tx_bytes_per_second,
    })
}

fn clamp_percent(value: f64) -> f64 {
    round_to(value.clamp(0.0, 100.0), 1)
}

fn round_to(value: f64, precision: u32) -> f64 {
    let factor = 10_f64.powi(precision as i32);
    (value * factor).round() / factor
}
