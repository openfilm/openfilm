#[macro_use]
#[path = "i18n/zh_cn.rs"]
mod messages;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const PROTOCOL_OPS: [&str; 6] = ["apply-event", "get-state", "unread", "ack", "reconcile", "compact"];
const RECENT_CAP: usize = 5000;
const SEEN_CAP: usize = 20000;
const AVOID_CAP: usize = 30;
static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn default_version() -> u32 { 1 }
fn default_next_seq() -> u64 { 1 }
fn default_amount() -> f64 { 1.0 }

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub filter_id: String,
    pub layer_path: String,
    #[serde(default)] pub label: String,
    #[serde(default)] pub origin: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub preset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub style_batch: Option<String>,
    #[serde(default)] pub base_params: Value,
    // Display hint projected only for get-state. Never persisted or used for grading.
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")] pub manual_zero_keys: Vec<String>,
    #[serde(default = "default_amount")] pub amount: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub reason: Option<String>,
    #[serde(default)] pub scope_clip_ids: Vec<String>,
    #[serde(default)] pub disabled_clip_ids: Vec<String>,
    #[serde(default)] pub group_scope: String,
    #[serde(default)] pub edited_by_person: bool,
    #[serde(default)] pub linked_after_urls: Vec<String>,
    #[serde(default)] pub params_digest: Option<String>,
    // Digest of the last internal undo restoration. External events stay in
    // the audit log, but bytes restored to this point are pure AI again.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub restored_digest: Option<String>,
    #[serde(default)] pub created_at: String,
    #[serde(default)] pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AvoidItem {
    pub filter_id: String,
    #[serde(default)] pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub preset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub scope_clip_id: Option<String>,
    #[serde(default)] pub at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)] pub notify_on_delete_reply: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct State {
    #[serde(default = "default_version")] pub version: u32,
    #[serde(default = "default_next_seq")] pub next_seq: u64,
    #[serde(default)] pub entries: BTreeMap<String, Entry>,
    #[serde(default)] pub cursors: BTreeMap<String, u64>,
    #[serde(default)] pub avoid: Vec<AvoidItem>,
    #[serde(default)] pub settings: Settings,
    #[serde(default)] pub recent_events: Vec<Value>,
    #[serde(default)] pub seen_ids: Vec<(String, u64)>,
    #[serde(default)] pub last_seq: u64,
}

impl Default for State {
    fn default() -> Self {
        Self {
            version: 1, next_seq: 1, entries: BTreeMap::new(), cursors: BTreeMap::new(),
            avoid: Vec::new(), settings: Settings::default(), recent_events: Vec::new(),
            seen_ids: Vec::new(), last_seq: 0,
        }
    }
}

pub fn layer_path_for(filter_id: &str) -> String {
    format!("looks/fx-{}.ctf", filter_id)
}

fn now_iso_fallback() -> String {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("epoch:{}", ms)
}

fn s_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty())
}

fn str_vec(v: &Value, key: &str) -> Vec<String> {
    v.get(key).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|i| i.as_str().map(|s| s.to_string())).collect()).unwrap_or_default()
}

fn add_unique(list: &mut Vec<String>, item: &str) {
    if !list.iter().any(|x| x == item) { list.push(item.to_string()); }
}

fn remove_items(list: &mut Vec<String>, targets: &[String]) {
    list.retain(|x| !targets.contains(x));
}

struct LockGuard { dir: PathBuf }
impl Drop for LockGuard {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.dir); }
}

fn acquire_lock(root: &str) -> Result<LockGuard, String> {
    let dot = Path::new(root).join(".openfilm");
    fs::create_dir_all(&dot).map_err(|e| format!("cannot create .openfilm: {}", e))?;
    let dir = dot.join("color-ledger.lock");
    for _ in 0..400 {
        match fs::create_dir(&dir) {
            Ok(_) => {
                let _ = fs::write(dir.join("pid"), std::process::id().to_string());
                return Ok(LockGuard { dir });
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                let stale = fs::metadata(&dir).and_then(|m| m.modified()).ok()
                    .and_then(|t| t.elapsed().ok()).map(|age| age > Duration::from_secs(60)).unwrap_or(false);
                if stale {
                    let _ = fs::remove_dir_all(&dir);
                    continue;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(e) => return Err(format!("cannot acquire ledger lock: {}", e)),
        }
    }
    Err("color ledger lock busy after 6s".to_string())
}

fn snapshot_path(root: &str) -> PathBuf { Path::new(root).join(".openfilm").join("color-filters.json") }
fn log_path(root: &str) -> PathBuf { Path::new(root).join(".openfilm").join("color-events.jsonl") }

fn write_atomic(path: &Path, body: &str) -> Result<(), String> {
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp.{}.{}.json", std::process::id(), n));
    {
        let mut f = OpenOptions::new().create(true).truncate(true).write(true).open(&tmp)
            .map_err(|e| format!("open tmp failed: {}", e))?;
        f.write_all(body.as_bytes()).map_err(|e| format!("write tmp failed: {}", e))?;
        f.sync_data().map_err(|e| format!("sync tmp failed: {}", e))?;
    }
    fs::rename(&tmp, path).map_err(|e| format!("rename snapshot failed: {}", e))?;
    Ok(())
}

fn save_state(root: &str, state: &State) -> Result<(), String> {
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())? + "\n";
    write_atomic(&snapshot_path(root), &text)
}

fn append_events(root: &str, events: &[Value]) -> Result<(), String> {
    if events.is_empty() { return Ok(()); }
    let p = log_path(root);
    if let Some(parent) = p.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let mut f = OpenOptions::new().create(true).append(true).open(&p).map_err(|e| format!("open events.jsonl failed: {}", e))?;
    let mut buf = String::new();
    for ev in events {
        buf.push_str(&serde_json::to_string(ev).map_err(|e| e.to_string())?);
        buf.push('\n');
    }
    f.write_all(buf.as_bytes()).map_err(|e| format!("append events.jsonl failed: {}", e))?;
    f.sync_data().map_err(|e| format!("fsync events.jsonl failed: {}", e))?;
    Ok(())
}

fn load_state_unlocked(root: &str, project_zero_keys: bool) -> Result<State, String> {
    let mut state = match fs::read_to_string(snapshot_path(root)) {
        Ok(txt) => serde_json::from_str::<State>(&txt).unwrap_or_default(),
        Err(_) => State::default(),
    };
    // Crash recovery: fold JSONL events whose seq was never persisted into snapshot
    let mut recovered: Vec<Value> = Vec::new();
    if let Ok(txt) = fs::read_to_string(log_path(root)) {
        for line in txt.lines() {
            let l = line.trim();
            if l.is_empty() { continue; }
            if let Ok(ev) = serde_json::from_str::<Value>(l) {
                if let Some(seq) = ev.get("seq").and_then(|s| s.as_u64()) {
                    if seq >= state.next_seq || seq > state.last_seq {
                        let folded = fold_into_state(&mut state, &ev, seq);
                        recovered.push(folded);
                    }
                    // Use the existing JSONL pass, including edits older than recentEvents.
                    if project_zero_keys && ev["type"] == "filter.params" && ev["paramGroup"] == "adjust" {
                        if let (Some(fid), Some(key)) = (ev["filterId"].as_str(), ev["paramKey"].as_str()) {
                            if let Some(entry) = state.entries.get_mut(fid) {
                                if ev["actor"] == "user" && ev["to"].as_f64() == Some(0.0) {
                                    add_unique(&mut entry.manual_zero_keys, key);
                                } else {
                                    entry.manual_zero_keys.retain(|k| k != key);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Ok(state)
}

fn push_seen(state: &mut State, event_id: &str, seq: u64) {
    state.seen_ids.push((event_id.to_string(), seq));
    if state.seen_ids.len() > SEEN_CAP {
        let drain = state.seen_ids.len() - SEEN_CAP;
        state.seen_ids.drain(0..drain);
    }
}

fn min_cursor(state: &State) -> u64 {
    state.cursors.values().copied().min().unwrap_or(0)
}

fn push_recent(state: &mut State, ev: Value) {
    state.recent_events.push(ev);
    let min_c = min_cursor(state);
    // Only trim old events that all known cursors have passed (or very far back safety cap)
    if state.recent_events.len() > RECENT_CAP {
        let max_drop = state.recent_events.len() - RECENT_CAP;
        let mut dropped = 0;
        state.recent_events.retain(|e| {
            let seq = e.get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
            if dropped < max_drop && seq <= min_c { dropped += 1; return false; }
            true
        });
        // Hard cap against disk bloat if agent never acks for weeks
        if state.recent_events.len() > RECENT_CAP * 2 {
            let hard = state.recent_events.len() - RECENT_CAP;
            state.recent_events.drain(0..hard);
        }
    }
}

fn matches_avoid(a: &AvoidItem, filter_id: &str, preset_id: Option<&str>, label: &str) -> bool {
    a.filter_id == filter_id || (!label.is_empty() && a.label == label) || (preset_id.is_some() && a.preset_id.as_deref() == preset_id)
}

fn fold_into_state(state: &mut State, raw: &Value, seq: u64) -> Value {
    let mut map: Map<String, Value> = raw.as_object().cloned().unwrap_or_default();
    map.insert("seq".into(), json!(seq));
    if map.get("at").and_then(|v| v.as_str()).is_none() { map.insert("at".into(), json!(now_iso_fallback())); }
    if map.get("eventId").and_then(|v| v.as_str()).is_none() { map.insert("eventId".into(), json!(format!("auto-{}", seq))); }
    let ev = Value::Object(map);

    let ty = s_field(&ev, "type").unwrap_or_default();
    let fid = s_field(&ev, "filterId").unwrap_or_default();
    let at = s_field(&ev, "at").unwrap_or_default();
    let actor = s_field(&ev, "actor").unwrap_or_else(|| "user".into());
    let mut clip_ids = str_vec(&ev, "clipIds");

    match ty.as_str() {
        "filter.added" => {
            if !fid.is_empty() {
                let lp = s_field(&ev, "layerPath").unwrap_or_else(|| layer_path_for(&fid));
                let entry = state.entries.entry(fid.clone()).or_insert_with(|| Entry {
                    filter_id: fid.clone(), layer_path: lp.clone(), label: String::new(), origin: "unknown".into(),
                    agent_id: None, preset_id: None, style_batch: None, base_params: json!({}), manual_zero_keys: Vec::new(), amount: 1.0, reason: None,
                    scope_clip_ids: Vec::new(), disabled_clip_ids: Vec::new(), group_scope: "clip".into(),
                    edited_by_person: false, linked_after_urls: Vec::new(), params_digest: None, restored_digest: None,
                    created_at: at.clone(), updated_at: at.clone(),
                });
                entry.layer_path = lp;
                if let Some(v) = s_field(&ev, "label") { entry.label = v; }
                if let Some(v) = s_field(&ev, "origin") { entry.origin = v; }
                if let Some(v) = s_field(&ev, "agentId") { entry.agent_id = Some(v); }
                if ev.get("presetId").map(|v| !v.is_null()).unwrap_or(false) { entry.preset_id = s_field(&ev, "presetId"); }
                if let Some(sb) = s_field(&ev, "styleBatch") { entry.style_batch = Some(sb); }
                if let Some(bp) = ev.get("baseParams") { if !bp.is_null() { entry.base_params = bp.clone(); } }
                if let Some(amt) = ev.get("amount").and_then(|v| v.as_f64()) { entry.amount = amt; }
                if let Some(r) = s_field(&ev, "reason") { entry.reason = Some(r); }
                if let Some(g) = s_field(&ev, "groupScope") { entry.group_scope = g; }
                if let Some(arr) = ev.get("linkedAfterUrls").and_then(|v| v.as_array()) {
                    entry.linked_after_urls = arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
                }
                if let Some(d) = s_field(&ev, "paramsDigest") { entry.params_digest = Some(d); }
                if let Some(d) = s_field(&ev, "restoredDigest") { entry.restored_digest = Some(d); }
                if actor == "user" { entry.restored_digest = None; }
                if let Some(ed) = ev.get("editedByPerson").and_then(|v| v.as_bool()) { entry.edited_by_person = ed; }
                for c in &clip_ids { add_unique(&mut entry.scope_clip_ids, c); }
                remove_items(&mut entry.disabled_clip_ids, &clip_ids);
                entry.updated_at = at.clone();
                let e_pid = entry.preset_id.clone();
                let e_label = entry.label.clone();
                // Explicit add clears matching avoid on those clips
                state.avoid.retain(|a| {
                    let same = matches_avoid(a, &fid, e_pid.as_deref(), &e_label);
                    if !same { return true; }
                    match &a.scope_clip_id {
                        Some(sc) => !clip_ids.contains(sc),
                        None => false,
                    }
                });
            }
        }
        "filter.removed" => {
            if !fid.is_empty() {
                if clip_ids.is_empty() {
                    if let Some(e) = state.entries.get(&fid) { clip_ids = e.scope_clip_ids.clone(); }
                }
                let mut e_pid = s_field(&ev, "presetId");
                let mut e_label = s_field(&ev, "label").unwrap_or_default();
                if let Some(e) = state.entries.get_mut(&fid) {
                    remove_items(&mut e.scope_clip_ids, &clip_ids);
                    remove_items(&mut e.disabled_clip_ids, &clip_ids);
                    e.updated_at = at.clone();
                    if e_pid.is_none() { e_pid = e.preset_id.clone(); }
                    if e_label.is_empty() { e_label = e.label.clone(); }
                }
                if actor == "user" {
                    let avoid_all = ev.get("avoidAll").and_then(|v| v.as_bool()).unwrap_or(false);
                    let targets: Vec<Option<String>> = if avoid_all || clip_ids.is_empty() { vec![None] } else { clip_ids.iter().map(|c| Some(c.clone())).collect() };
                    for scope_c in targets {
                        state.avoid.retain(|a| !(a.filter_id == fid && a.scope_clip_id == scope_c));
                        state.avoid.push(AvoidItem { filter_id: fid.clone(), label: e_label.clone(), preset_id: e_pid.clone(), scope_clip_id: scope_c, at: at.clone() });
                    }
                    while state.avoid.len() > AVOID_CAP { state.avoid.remove(0); }
                }
            }
        }
        "filter.restored" => {
            if !fid.is_empty() {
                if let Some(e) = state.entries.get_mut(&fid) {
                    for c in &clip_ids { add_unique(&mut e.scope_clip_ids, c); }
                    remove_items(&mut e.disabled_clip_ids, &clip_ids);
                    e.updated_at = at.clone();
                }
                let e_pid = state.entries.get(&fid).and_then(|e| e.preset_id.clone()).or_else(|| s_field(&ev, "presetId"));
                let e_label = state.entries.get(&fid).map(|e| e.label.clone()).unwrap_or_else(|| s_field(&ev, "label").unwrap_or_default());
                state.avoid.retain(|a| {
                    let same = matches_avoid(a, &fid, e_pid.as_deref(), &e_label);
                    if !same { return true; }
                    match &a.scope_clip_id {
                        Some(sc) => !clip_ids.contains(sc),
                        None => false,
                    }
                });
            }
        }
        "filter.toggled" => {
            let enabled = ev.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            if !fid.is_empty() {
                if let Some(e) = state.entries.get_mut(&fid) {
                    for c in &clip_ids {
                        add_unique(&mut e.scope_clip_ids, c);
                        if enabled { remove_items(&mut e.disabled_clip_ids, &[c.clone()]); }
                        else { add_unique(&mut e.disabled_clip_ids, c); }
                    }
                    e.updated_at = at.clone();
                }
            }
        }
        "filter.amount" => {
            if !fid.is_empty() {
                if let Some(e) = state.entries.get_mut(&fid) {
                    if let Some(amt) = ev.get("amount").and_then(|v| v.as_f64()) { e.amount = amt; }
                    if let Some(d) = s_field(&ev, "paramsDigest") { e.params_digest = Some(d); }
                    if actor == "user" { e.edited_by_person = true; e.restored_digest = None; }
                    e.updated_at = at.clone();
                }
            }
        }
        "filter.params" => {
            if !fid.is_empty() {
                if let Some(e) = state.entries.get_mut(&fid) {
                    if let Some(bp) = ev.get("baseParams") { if bp.is_object() { e.base_params = bp.clone(); } }
                    if let Some(d) = s_field(&ev, "paramsDigest") { e.params_digest = Some(d); }
                    if actor == "user" { e.edited_by_person = true; e.restored_digest = None; }
                    e.updated_at = at.clone();
                }
            }
        }
        "filter.superseded" => {
            if !fid.is_empty() {
                if let Some(e) = state.entries.get_mut(&fid) {
                    remove_items(&mut e.scope_clip_ids, &clip_ids);
                    remove_items(&mut e.disabled_clip_ids, &clip_ids);
                    e.updated_at = at.clone();
                }
            }
        }
        "filter.renamed" => {
            if !fid.is_empty() {
                if let (Some(e), Some(l)) = (state.entries.get_mut(&fid), s_field(&ev, "label")) {
                    e.label = l;
                    if let Some(d) = s_field(&ev, "paramsDigest") { e.params_digest = Some(d); }
                    e.updated_at = at.clone();
                }
            }
        }
        "settings.changed" => {
            if let Some(flag) = ev.get("notifyOnDeleteReply").and_then(|v| v.as_bool()) { state.settings.notify_on_delete_reply = flag; }
        }
        _ => {}
    }

    push_seen(state, ev.get("eventId").and_then(|v| v.as_str()).unwrap_or(""), seq);
    push_recent(state, ev.clone());
    ev
}

fn emit(state: &mut State, mut ev: Value, out_events: &mut Vec<Value>) {
    let seq = state.next_seq;
    state.next_seq += 1;
    state.last_seq = seq;
    let stored = fold_into_state(state, &ev, seq);
    if let Some(obj) = ev.as_object_mut() { obj.insert("seq".into(), json!(seq)); }
    out_events.push(stored);
}

pub fn filter_id_from_layer_path(p: &str) -> Option<String> {
    let base = p.rsplit('/').next()?;
    let stem = base.strip_suffix(".ctf")?;
    stem.strip_prefix("fx-").map(|s| s.to_string())
}

fn is_own_agent_event(e: &Value, agent_id: &str) -> bool {
    s_field(e, "actor").as_deref() == Some("agent") && s_field(e, "agentId").as_deref() == Some(agent_id)
}

fn is_internal_event(e: &Value) -> bool {
    if e.get("internal").and_then(|v| v.as_bool()) == Some(true) { return true; }
    matches!(s_field(e, "type").as_deref(), Some("notify.reply-request") | Some("ledger.reconciled") | Some("settings.changed"))
}

fn coalesce_groups(events: &[Value]) -> Vec<(String, Vec<Value>)> {
    let mut used = vec![false; events.len()];
    let mut groups: Vec<(String, Vec<Value>, u64)> = Vec::new();

    // Pass 1: removed + restored of the same filter in this batch cancel out
    for (i, e) in events.iter().enumerate() {
        if used[i] || e.get("type").and_then(|v| v.as_str()) != Some("filter.removed") || e.get("actor").and_then(|v| v.as_str()) != Some("user") { continue; }
        let fid = s_field(e, "filterId").unwrap_or_default();
        if let Some((j, r)) = events.iter().enumerate().find(|(j, o)| {
            !used[*j] && *j > i && o.get("type").and_then(|v| v.as_str()) == Some("filter.restored") && o.get("actor").and_then(|v| v.as_str()) != Some("external") && s_field(o, "filterId").unwrap_or_default() == fid
        }) {
            used[i] = true; used[j] = true;
            let s1 = e.get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
            groups.push(("cancelled".into(), vec![e.clone(), r.clone()], s1));
        }
    }

    let removed_idx: Vec<usize> = events.iter().enumerate()
        .filter(|(i, e)| !used[*i] && e.get("type").and_then(|v| v.as_str()) == Some("filter.removed") && e.get("actor").and_then(|v| v.as_str()) == Some("user"))
        .map(|(i, _)| i).collect();
    if !removed_idx.is_empty() {
        let list: Vec<Value> = removed_idx.iter().map(|&i| { used[i] = true; events[i].clone() }).collect();
        let s1 = list[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
        groups.push((if list.len() > 1 { "batch-remove" } else { "remove" }.into(), list, s1));
    }

    let added_idx: Vec<usize> = events.iter().enumerate()
        .filter(|(i, e)| !used[*i] && e.get("type").and_then(|v| v.as_str()) == Some("filter.added") && e.get("actor").and_then(|v| v.as_str()) != Some("external"))
        .map(|(i, _)| i).collect();
    if !added_idx.is_empty() {
        let list: Vec<Value> = added_idx.iter().map(|&i| { used[i] = true; events[i].clone() }).collect();
        let s1 = list[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
        groups.push((if list.len() > 1 { "batch-add" } else { "add" }.into(), list, s1));
    }

    let mut amount_done: HashSet<String> = HashSet::new();
    for (i, e) in events.iter().enumerate() {
        if used[i] || e.get("type").and_then(|v| v.as_str()) != Some("filter.amount") { continue; }
        let fid = s_field(e, "filterId").unwrap_or_default();
        if fid.is_empty() || !amount_done.insert(fid.clone()) { continue; }
        let idxs: Vec<usize> = events.iter().enumerate()
            .filter(|(j, o)| !used[*j] && o.get("type").and_then(|v| v.as_str()) == Some("filter.amount") && s_field(o, "filterId").unwrap_or_default() == fid)
            .map(|(j, _)| j).collect();
        let group: Vec<Value> = idxs.into_iter().map(|j| { used[j] = true; events[j].clone() }).collect();
        if !group.is_empty() {
            let s1 = group[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
            groups.push(("filter.amount".into(), group, s1));
        }
    }


    let mut params_done: HashSet<String> = HashSet::new();
    for (i, e) in events.iter().enumerate() {
        if used[i] || e.get("type").and_then(|v| v.as_str()) != Some("filter.params") { continue; }
        let fid = s_field(e, "filterId").unwrap_or_default();
        if fid.is_empty() || !params_done.insert(fid.clone()) { continue; }
        let idxs: Vec<usize> = events.iter().enumerate()
            .filter(|(j, o)| !used[*j] && o.get("type").and_then(|v| v.as_str()) == Some("filter.params") && s_field(o, "filterId").unwrap_or_default() == fid)
            .map(|(j, _)| j).collect();
        let group: Vec<Value> = idxs.into_iter().map(|j| { used[j] = true; events[j].clone() }).collect();
        if !group.is_empty() {
            let s1 = group[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
            groups.push(("filter.params".into(), group, s1));
        }
    }

    let ext_rem_idx: Vec<usize> = events.iter().enumerate()
        .filter(|(i, e)| !used[*i] && e.get("type").and_then(|v| v.as_str()) == Some("filter.removed") && e.get("actor").and_then(|v| v.as_str()) == Some("external"))
        .map(|(i, _)| i).collect();
    if !ext_rem_idx.is_empty() {
        let list: Vec<Value> = ext_rem_idx.iter().map(|&i| { used[i] = true; events[i].clone() }).collect();
        let s1 = list[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
        groups.push(("external-remove".into(), list, s1));
    }

    let agent_rem_idx: Vec<usize> = events.iter().enumerate()
        .filter(|(i, e)| !used[*i] && e.get("type").and_then(|v| v.as_str()) == Some("filter.removed") && e.get("actor").and_then(|v| v.as_str()) == Some("agent"))
        .map(|(i, _)| i).collect();
    if !agent_rem_idx.is_empty() {
        let list: Vec<Value> = agent_rem_idx.iter().map(|&i| { used[i] = true; events[i].clone() }).collect();
        let s1 = list[0].get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
        groups.push(("agent-remove".into(), list, s1));
    }

    for (i, e) in events.iter().enumerate() {
        if used[i] { continue; }
        used[i] = true;
        let ty = s_field(e, "type").unwrap_or_else(|| "other".into());
        let s1 = e.get("seq").and_then(|s| s.as_u64()).unwrap_or(0);
        groups.push((ty, vec![e.clone()], s1));
    }
    groups.sort_by_key(|(_, _, s)| *s);
    groups.into_iter().map(|(k, l, _)| (k, l)).collect()
}


fn fmt_num(n: f64) -> String {
    if (n - n.round()).abs() < 1e-9 { format!("{}", n.round() as i64) }
    else { let s = format!("{:.4}", n); s.trim_end_matches('0').trim_end_matches('.').to_string() }
}

fn label_of(ev: &Value) -> String {
    s_field(ev, "label").unwrap_or_else(|| s_field(ev, "filterId").unwrap_or_else(|| message!(untitled).into()))
}

fn describe_group(kind: &str, list: &[Value]) -> String {
    match kind {
        "cancelled" => {
            let l = label_of(&list[0]);
            format!(message!(undo_delete), l)
        }
        "remove" => {
            let e = &list[0];
            let l = label_of(e);
            let clips = str_vec(e, "clipIds").join(", ");
            let origin = s_field(e, "originOfFilter").unwrap_or_else(|| "agent".into());
            let who = if origin == "agent" { message!(agent_added) } else if origin == "user" { message!(person_added) } else { "" };
            let amt = e.get("amount").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let extra = if origin == "agent" { message!(avoid_removed) } else { "" };
            format!(message!(deleted), who, l, clips, (amt * 100.0).round(), extra, s_field(e, "eventId").unwrap_or_default())
        }
        "batch-remove" => {
            let parts: Vec<String> = list.iter().map(|e| format!("「{}」({})", label_of(e), str_vec(e, "clipIds").join(", "))).collect();
            format!(message!(deleted_batch), list.len(), parts.join("、"))
        }
        "add" => {
            let e = &list[0];
            format!(message!(added), str_vec(e, "clipIds").join(", "), label_of(e), (e.get("amount").and_then(|v| v.as_f64()).unwrap_or(1.0) * 100.0).round())
        }
        "batch-add" => {
            let parts: Vec<String> = list.iter().map(|e| format!("「{}」@{}", label_of(e), str_vec(e, "clipIds").join(","))).collect();
            format!(message!(added_batch), list.len(), parts.join("、"))
        }
        "filter.detached" => {
            let e = &list[0];
            format!(message!(detached), label_of(e), str_vec(e, "clipIds").join(", "), s_field(e, "reason").unwrap_or_else(|| message!(changed).into()))
        }
        "external-remove" => {
            let parts: Vec<String> = list.iter().map(|e| format!(message!(clip), label_of(e), str_vec(e, "clipIds").join(","))).collect();
            format!(message!(external_remove), parts.join("、"))
        }
        "agent-remove" => {
            let parts: Vec<String> = list.iter().map(|e| format!(message!(clip), label_of(e), str_vec(e, "clipIds").join(","))).collect();
            format!(message!(agent_remove), parts.join("、"))
        }
        "filter.edited" => {
            format!(message!(hand_tuned), label_of(&list[0]))
        }
        "filter.params" => {
            let first = &list[0];
            let l = label_of(first);
            let is_user = first.get("actor").and_then(|v| v.as_str()).unwrap_or("user") == "user";
            let clips = str_vec(first, "clipIds").join(", ");
            let amt = (first.get("amount").and_then(|v| v.as_f64()).unwrap_or(1.0) * 100.0).round();
            let mut seen_keys: Vec<String> = Vec::new();
            let mut details: Vec<String> = Vec::new();
            for e in list {
                let pg = s_field(e, "paramGroup").unwrap_or_else(|| "adjust".into());
                let pk = s_field(e, "paramKey").unwrap_or_else(|| s_field(e, "param").unwrap_or_else(|| "param".into()));
                let key = format!("{}::{}", pg, pk);
                if seen_keys.contains(&key) { continue; }
                seen_keys.push(key.clone());
                let matching: Vec<&Value> = list.iter().filter(|o| {
                    let opg = s_field(o, "paramGroup").unwrap_or_else(|| "adjust".into());
                    let opk = s_field(o, "paramKey").unwrap_or_else(|| "param".into());
                    format!("{}::{}", opg, opk) == key
                }).collect();
                let f0 = matching.first().copied().unwrap_or(e);
                let l0 = matching.last().copied().unwrap_or(e);
                let plabel = s_field(f0, "paramLabel").unwrap_or_else(|| pk.clone());
                let from_v = f0.get("from").and_then(|v| v.as_f64());
                let to_v = l0.get("to").and_then(|v| v.as_f64());
                if let (Some(fv), Some(tv)) = (from_v, to_v) {
                    details.push(format!(message!(value_change), plabel, fmt_num(fv), fmt_num(tv)));
                } else {
                    let fp = f0.get("fromPoints").and_then(|v| v.as_u64()).unwrap_or(0);
                    let tp = l0.get("toPoints").and_then(|v| v.as_u64()).unwrap_or(0);
                    details.push(format!(message!(curve_change), plabel, fp, tp));
                }
            }
            let merged_note = if list.len() > 1 { format!(message!(grouped_changes), list.len()) } else { String::new() };
            if is_user {
                format!(message!(person_edit), l, details.join("；"), merged_note, clips, amt, s_field(first, "eventId").unwrap_or_default())
            } else {
                format!(message!(agent_edit), l, details.join("；"), clips, merged_note, s_field(first, "eventId").unwrap_or_default())
            }
        }
        "filter.renamed" => {
            format!(message!(renamed), label_of(&list[0]), s_field(&list[0], "filterId").unwrap_or_default())
        }
        "filter.restored" => {
            let e = &list[0];
            if e.get("actor").and_then(|v| v.as_str()) == Some("external") {
                format!(message!(reattached), label_of(e), str_vec(e, "clipIds").join(", "))
            } else {
                format!(message!(restored), label_of(e), str_vec(e, "clipIds").join(", "))
            }
        }
        "filter.toggled" => {
            let e = &list[0];
            let on = e.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            format!(message!(toggle), str_vec(e, "clipIds").join(", "), label_of(e), if on { message!(enable) } else { message!(disable) }, if on { message!(attached) } else { message!(bypassed) })
        }
        "filter.amount" => {
            let last = list.last().unwrap_or(&list[0]);
            let amt = (last.get("amount").and_then(|v| v.as_f64()).unwrap_or(1.0) * 100.0).round();
            if list.len() > 1 {
                format!(message!(strength_batch), label_of(last), list.len(), amt)
            } else {
                format!(message!(strength), label_of(last), amt)
            }
        }
        _ => {
            let e = &list[0];
            let l = label_of(e);
            if l != message!(untitled) { format!(message!(entry), kind, l, str_vec(e, "clipIds").join(", ")) }
            else { format!(message!(event), kind) }
        }
    }
}

fn unread_response(state: &State, agent_id: &str, limit: usize) -> Value {
    let lim = if limit == 0 { 8 } else { limit.min(50) };
    match state.cursors.get(agent_id).copied() {
        None => {
            let active = state.entries.values().filter(|e| !e.scope_clip_ids.is_empty()).count();
            let mut recent_removed: Vec<String> = state.avoid.iter().rev().map(|a| format!("「{}」", a.label)).collect();
            recent_removed.dedup();
            recent_removed.truncate(3);
            let base_line = if active > 0 || !recent_removed.is_empty() {
                format!(message!(baseline), active, if recent_removed.is_empty() { message!(none).into() } else { recent_removed.join("、") })
            } else { String::new() };
            json!({
                "ok": true, "isNewAgent": true, "hasUnread": !base_line.is_empty(),
                "events": [], "groups": [], "maxSeq": state.next_seq.saturating_sub(1),
                "line": base_line, "styleClipIds": [], "ackThroughSeq": state.next_seq.saturating_sub(1)
            })
        }
        Some(cursor) => {
            let mut unread: Vec<Value> = state.recent_events.iter()
                .filter(|e| !is_internal_event(e) && !is_own_agent_event(e, agent_id) && e.get("seq").and_then(|s| s.as_u64()).unwrap_or(0) > cursor)
                .cloned().collect();
            unread.sort_by_key(|e| e.get("seq").and_then(|s| s.as_u64()).unwrap_or(0));
            let total = unread.len();
            let mut window: Vec<Value> = unread.iter().take(lim).cloned().collect();
            // Keep a burst of slider param tweaks on already-included filters whole (contiguous prefix only, so cursor never skips an undelivered event)
            let tracked_filters: HashSet<String> = window.iter()
                .filter(|e| matches!(s_field(e, "type").as_deref(), Some("filter.params") | Some("filter.amount")))
                .filter_map(|e| s_field(e, "filterId"))
                .collect();
            let mut idx = window.len();
            while idx < unread.len() && window.len() < 200 {
                let next_ev = &unread[idx];
                let is_param = matches!(s_field(next_ev, "type").as_deref(), Some("filter.params") | Some("filter.amount"));
                let fid_next = s_field(next_ev, "filterId").unwrap_or_default();
                if is_param && tracked_filters.contains(&fid_next) {
                    window.push(next_ev.clone());
                    idx += 1;
                } else {
                    break;
                }
            }
            let max_seq = window.last().and_then(|e| e.get("seq").and_then(|s| s.as_u64())).unwrap_or(cursor);
            let groups = coalesce_groups(&window);
            let mut clip_set: HashSet<String> = HashSet::new();
            for e in &window { for c in str_vec(e, "clipIds") { clip_set.insert(c); } }
            let mut style_clip_ids: Vec<String> = clip_set.into_iter().collect();
            style_clip_ids.sort();
            let mut lines: Vec<String> = Vec::new();
            for (idx, (kind, list)) in groups.iter().enumerate() {
                lines.push(format!("{}. {}", idx + 1, describe_group(kind, list)));
            }
            if total > window.len() {
                lines.push(format!(message!(more), total - window.len()));
            }
            let line = if lines.is_empty() { String::new() } else {
                format!("<color_events>\n{}\n</color_events>", lines.join("\n"))
            };
            json!({
                "ok": true, "isNewAgent": false, "hasUnread": !line.is_empty(),
                "events": window, "groups": groups.len(), "maxSeq": max_seq,
                "line": line, "styleClipIds": style_clip_ids, "ackThroughSeq": max_seq
            })
        }
    }
}

fn err(msg: impl Into<String>) -> Value { json!({ "ok": false, "error": msg.into() }) }

pub fn handle_request(req: Value) -> Value {
    let op = match s_field(&req, "op") {
        Some(o) => o,
        None => return err("missing op"),
    };
    if !PROTOCOL_OPS.contains(&op.as_str()) { return err(format!("unknown op '{}'", op)); }
    let root = match s_field(&req, "root") {
        Some(r) => r,
        None => return err("missing root"),
    };
    if !Path::new(&root).is_dir() { return err(format!("root is not a directory: {}", root)); }
    let _lock = match acquire_lock(&root) { Ok(l) => l, Err(e) => return err(e) };
    let mut state = match load_state_unlocked(&root, op == "get-state") { Ok(s) => s, Err(e) => return err(e) };

    match op.as_str() {
        "get-state" => {
            json!({ "ok": true, "state": state })
        }
        "apply-event" => {
            let raw = match req.get("event") { Some(v) if v.is_object() => v.clone(), _ => return err("event object required") };
            let event_id = match s_field(&raw, "eventId") { Some(id) => id, None => return err("event.eventId required for idempotency") };
            if state.seen_ids.iter().any(|(id, _)| id == &event_id) {
                let existing = state.recent_events.iter().find(|e| s_field(e, "eventId").as_deref() == Some(event_id.as_str())).cloned();
                return json!({ "ok": true, "duplicate": true, "event": existing, "seq": state.seen_ids.iter().find(|(id, _)| id == &event_id).map(|(_, s)| *s).unwrap_or(0) });
            }
            // Prevent client-supplied metadata on user remove from spoofing other fields: fold handles it
            let mut out_events: Vec<Value> = Vec::new();
            emit(&mut state, raw, &mut out_events);
            if let Err(e) = append_events(&root, &out_events) { return err(e); }
            if let Err(e) = save_state(&root, &state) { return err(e); }
            json!({ "ok": true, "duplicate": false, "event": out_events[0].clone() })
        }
        "unread" => {
            let agent = s_field(&req, "agentId").unwrap_or_else(|| "default".into());
            let limit = req.get("limit").and_then(|v| v.as_u64()).unwrap_or(8) as usize;
            unread_response(&state, &agent, limit)
        }
        "ack" => {
            let agent = match s_field(&req, "agentId") { Some(a) => a, None => return err("agentId required for ack") };
            let through = req.get("throughSeq").and_then(|v| v.as_u64()).unwrap_or(0);
            let capped = through.min(state.next_seq.saturating_sub(1));
            let cur = state.cursors.entry(agent).or_insert(0);
            if capped > *cur { *cur = capped; }
            let cursor = *cur;
            if let Err(e) = save_state(&root, &state) { return err(e); }
            json!({ "ok": true, "cursor": cursor })
        }
        "reconcile" => {
            let chain_by_clip = match req.get("chainByClip").and_then(|v| v.as_object()) { Some(m) => m.clone(), None => return err("chainByClip object required") };
            let layers_info = req.get("layers").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            let now = s_field(&req, "at").unwrap_or_else(now_iso_fallback);
            let mut emitted: Vec<Value> = Vec::new();

            let keys: Vec<String> = state.entries.keys().cloned().collect();
            for fid in keys {
                let (layer_path, label, origin, _params_digest, old_scope, old_disabled) = match state.entries.get(&fid) {
                    Some(e) => (e.layer_path.clone(), e.label.clone(), e.origin.clone(), e.params_digest.clone(), e.scope_clip_ids.clone(), e.disabled_clip_ids.clone()),
                    None => continue,
                };
                let mut holders: Vec<String> = Vec::new();
                for (cid, urls) in &chain_by_clip {
                    if urls.as_array().map(|a| a.iter().any(|u| u.as_str() == Some(layer_path.as_str()))).unwrap_or(false) { holders.push(cid.clone()); }
                }
                let mut scope = old_scope.clone();
                let mut disabled = old_disabled.clone();

                for clip in &old_scope {
                    if !chain_by_clip.contains_key(clip) {
                        remove_items(&mut scope, &[clip.clone()]);
                        remove_items(&mut disabled, &[clip.clone()]);
                        let ev = json!({
                            "type": "filter.detached", "actor": "external", "at": now,
                            "filterId": fid, "label": label, "originOfFilter": origin,
                            "clipIds": [clip], "reason": message!(clip_removed), "external": true
                        });
                        emit(&mut state, ev, &mut emitted);
                    } else if !holders.contains(clip) && !disabled.contains(clip) {
                        remove_items(&mut scope, &[clip.clone()]);
                        emit(&mut state, json!({
                            "type": "filter.removed", "actor": "external", "at": now,
                            "filterId": fid, "label": label, "originOfFilter": origin,
                            "clipIds": [clip], "external": true, "reason": message!(chain_edited)
                        }), &mut emitted);
                    }
                }
                // A clip disabled in ledger whose URL is back in chain -> external undo of disable
                for clip in &old_disabled {
                    if holders.contains(clip) {
                        remove_items(&mut disabled, &[clip.clone()]);
                        add_unique(&mut scope, clip);
                        emit(&mut state, json!({
                            "type": "filter.restored", "actor": "external", "at": now,
                            "filterId": fid, "label": label, "originOfFilter": origin,
                            "clipIds": [clip], "external": true
                        }), &mut emitted);
                    }
                }
                for clip in &holders {
                    add_unique(&mut scope, clip);
                    remove_items(&mut disabled, &[clip.clone()]);
                }
                let mut edited_clips: Option<Vec<String>> = None;
                if let Some(e) = state.entries.get_mut(&fid) {
                    e.scope_clip_ids = scope;
                    e.disabled_clip_ids = disabled;
                    e.updated_at = now.clone();
                    if let Some(info) = layers_info.get(&layer_path) {
                        if let Some(dg) = s_field(info, "digest") {
                            // The payload may have been read before a concurrent undo.
                            // Only classify a disk change when the ledger still has
                            // the digest that this reconcile actually observed.
                            let expected = s_field(info, "expectedDigest");
                            let matches_read_state = expected.as_ref().map(|old| e.params_digest.as_deref() == Some(old.as_str())).unwrap_or(true);
                            if matches_read_state {
                                let was_known = e.params_digest.is_some();
                                let changed = was_known && e.params_digest.as_deref() != Some(dg.as_str());
                                if changed {
                                    e.edited_by_person = true;
                                    edited_clips = Some(e.scope_clip_ids.clone());
                                }
                                let restored = e.restored_digest.as_deref() == Some(dg.as_str());
                                e.params_digest = Some(dg);
                                if restored { e.edited_by_person = false; }
                            }
                        }
                        if let Some(o) = s_field(info, "origin") { if e.origin == "unknown" { e.origin = o; } }
                        if let Some(l) = s_field(info, "label") { if e.label.is_empty() { e.label = l; } }
                    }
                }
                if let Some(ec) = edited_clips {
                    emit(&mut state, json!({
                        "type": "filter.edited", "actor": "external", "at": now, "internal": false,
                        "filterId": fid, "label": label, "originOfFilter": origin, "clipIds": ec
                    }), &mut emitted);
                }
            }

            // Discover fx layer URLs in chains that are not in entries yet
            let mut layer_holders: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for (cid, urls) in &chain_by_clip {
                if let Some(arr) = urls.as_array() {
                    for u in arr {
                        if let Some(us) = u.as_str() {
                            if filter_id_from_layer_path(us).is_some() {
                                add_unique(layer_holders.entry(us.to_string()).or_default(), cid);
                            }
                        }
                    }
                }
            }
            let mut registered: Vec<String> = Vec::new();
            for (lp, holders) in &layer_holders {
                let fid = filter_id_from_layer_path(lp).unwrap_or_default();
                if fid.is_empty() || state.entries.contains_key(&fid) { continue; }
                let info = layers_info.get(lp);
                let label = info.and_then(|i| s_field(i, "label")).unwrap_or_else(|| fid.clone());
                let origin = info.and_then(|i| s_field(i, "origin")).unwrap_or_else(|| "unknown".into());
                let amount = info.and_then(|i| i.get("amount").and_then(|v| v.as_f64())).unwrap_or(1.0);
                let preset_id = info.and_then(|i| s_field(i, "presetId"));
                let digest = info.and_then(|i| s_field(i, "digest"));
                state.entries.insert(fid.clone(), Entry {
                    filter_id: fid, layer_path: lp.clone(), label, origin, agent_id: None, preset_id, style_batch: None,
                    base_params: json!({}), manual_zero_keys: Vec::new(), amount, reason: None, scope_clip_ids: holders.clone(), disabled_clip_ids: Vec::new(),
                    group_scope: "clip".into(), edited_by_person: false, linked_after_urls: Vec::new(),
                    params_digest: digest, restored_digest: None, created_at: now.clone(), updated_at: now.clone(),
                });
                registered.push(lp.clone());
            }
            if !registered.is_empty() {
                emit(&mut state, json!({
                    "type": "ledger.reconciled", "actor": "system", "at": now,
                    "registeredLayerPaths": registered, "layerPaths": registered
                }), &mut emitted);
            }
            // Crash-recovery safety: also persist state.last_seq
            if let Err(e) = append_events(&root, &emitted) { return err(e); }
            if let Err(e) = save_state(&root, &state) { return err(e); }
            json!({ "ok": true, "events": emitted, "registeredLayerPaths": registered })
        }
        "compact" => {
            let min_c = min_cursor(&state);
            let before = state.recent_events.len();
            state.recent_events.retain(|e| {
                let s = e.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
                s > min_c || s + 100 >= state.next_seq
            });
            state.seen_ids.retain(|(_, s)| *s + 5000 >= state.next_seq);
            let after = state.recent_events.len();
            if let Err(e) = save_state(&root, &state) { return err(e); }
            json!({ "ok": true, "before": before, "after": after })
        }
        _ => err("unreachable"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp_root(tag: &str) -> String {
        let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let d = std::env::temp_dir().join(format!("of-color-ledger-rs-{}-{}-{}", std::process::id(), tag, n));
        fs::create_dir_all(&d).unwrap();
        d.to_string_lossy().to_string()
    }
    fn clean(root: &str) { let _ = fs::remove_dir_all(root); }

    fn add(fid: &str, ev_id: &str, clip: &str, origin: &str) -> Value {
        json!({ "op": "apply-event", "root": "ROOT", "event": {
            "eventId": ev_id, "type": "filter.added", "actor": origin, "filterId": fid,
            "layerPath": layer_path_for(fid), "label": "胶片青橙", "origin": origin,
            "amount": 0.8, "baseParams": { "adjust": { "temperature": 10 } }, "clipIds": [clip], "at": "2026-12-25T00:00:00.000Z"
        }})
    }
    fn run_req(root: &str, mut r: Value) -> Value {
        r["root"] = json!(root);
        handle_request(r)
    }

    #[test]
    fn manual_zero_keys_survive_old_snapshots_and_do_not_leak_between_filters() {
        let root = tmp_root("zero-chip");
        for fid in ["a", "b"] {
            run_req(&root, add(fid, fid, "c1", "agent"));
            for (key, actor) in [("contrast", if fid == "a" { "user" } else { "agent" }), ("fade", "user")] {
                let res = run_req(&root, json!({ "op": "apply-event", "event": {
                    "eventId": format!("{}-{}", fid, key), "type": "filter.params", "actor": actor,
                    "filterId": fid, "paramGroup": "adjust", "paramKey": key, "from": 8, "to": 0,
                    "baseParams": { "adjust": { "contrast": 0, "fade": 0, "tint": 0 } }
                }}));
                assert_eq!(res["ok"], true);
            }
        }
        // Pre-fix snapshot without UI metadata, even after the recent event window has moved on.
        let mut snap: Value = serde_json::from_str(&fs::read_to_string(snapshot_path(&root)).unwrap()).unwrap();
        snap["recentEvents"] = json!([]);
        for e in snap["entries"].as_object_mut().unwrap().values_mut() { e.as_object_mut().unwrap().remove("manualZeroKeys"); }
        write_atomic(&snapshot_path(&root), &snap.to_string()).unwrap();
        let log = fs::read(log_path(&root)).unwrap();
        let st = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st["state"]["entries"]["a"]["manualZeroKeys"], json!(["contrast", "fade"]));
        assert_eq!(st["state"]["entries"]["b"]["manualZeroKeys"], json!(["fade"]));
        assert_eq!(fs::read(log_path(&root)).unwrap(), log);
        assert_eq!(fs::read_to_string(snapshot_path(&root)).unwrap(), snap.to_string());
        clean(&root);
    }

    #[test]
    fn seq_idempotency_cursor_and_persistence_across_restarts() {
        let root = tmp_root("basic");
        // New agent baseline does not include history as new events
        let u0 = run_req(&root, json!({ "op": "unread", "agentId": "app:c1" }));
        assert_eq!(u0["isNewAgent"], true);
        assert_eq!(u0["hasUnread"], false);

        let a1 = run_req(&root, add("aa11", "e1", "c1", "agent"));
        assert_eq!(a1["ok"], true);
        assert_eq!(a1["event"]["seq"], 1);
        // Same eventId again: no duplicate line, same seq
        let a1b = run_req(&root, add("aa11", "e1", "c1", "agent"));
        assert_eq!(a1b["duplicate"], true);
        assert_eq!(a1b["seq"], 1);

        let rem = run_req(&root, json!({ "op": "apply-event", "event": {
            "eventId": "e2", "type": "filter.removed", "actor": "user", "filterId": "aa11", "originOfFilter": "agent",
            "label": "胶片青橙", "amount": 0.8, "clipIds": ["c1"], "at": "2026-12-25T00:01:00.000Z"
        }}));
        assert_eq!(rem["event"]["seq"], 2);

        // Fresh load simulates Studio restart: cursor was not acked, so agent c1 (cursor absent until first ack) baseline
        // Existing agent that had cursor=0 gets events; set cursor=0 then check unread
        run_req(&root, json!({ "op": "ack", "agentId": "app:old", "throughSeq": 1 }));
        let u_old = run_req(&root, json!({ "op": "unread", "agentId": "app:old" }));
        assert_eq!(u_old["hasUnread"], true);
        assert!(u_old["line"].as_str().unwrap().contains("胶片青橙"));
        let mseq = u_old["maxSeq"].as_u64().unwrap();
        run_req(&root, json!({ "op": "ack", "agentId": "app:old", "throughSeq": mseq }));
        let u_after = run_req(&root, json!({ "op": "unread", "agentId": "app:old" }));
        assert_eq!(u_after["hasUnread"], false);

        let lines = fs::read_to_string(Path::new(&root).join(".openfilm/color-events.jsonl")).unwrap();
        assert_eq!(lines.lines().filter(|l| !l.trim().is_empty()).count(), 2, "eventId dedup must keep exactly 2 JSONL lines");
        clean(&root);
    }

    #[test]
    fn removed_then_restored_cancel_and_avoid_cleared() {
        let root = tmp_root("cancel");
        run_req(&root, add("bb22", "e1", "c1", "agent"));
        run_req(&root, json!({ "op": "ack", "agentId": "app:a", "throughSeq": 1 }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "e2", "type": "filter.removed", "actor": "user", "filterId": "bb22", "label": "胶片青橙", "clipIds": ["c1"] } }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "e3", "type": "filter.restored", "actor": "user", "filterId": "bb22", "label": "胶片青橙", "clipIds": ["c1"] } }));
        let u = run_req(&root, json!({ "op": "unread", "agentId": "app:a" }));
        assert!(u["line"].as_str().unwrap().contains("删除后撤销"));
        let st = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st["state"]["avoid"].as_array().unwrap().len(), 0, "restore must clear avoid");
        clean(&root);
    }

    #[test]
    fn reconcile_distinguishes_clip_deleted_toggle_disabled_and_external_remove() {
        let root = tmp_root("recon");
        // aa = active on c1 and c2; bb = toggled off on c1; cc = on deleted clip cDel
        for (fid, ev, clip) in [("aa", "a1", "c1"), ("aa", "a2", "c2")] {
            run_req(&root, json!({ "op": "apply-event", "event": { "eventId": ev, "type": "filter.added", "actor": "agent", "origin": "agent", "filterId": fid, "layerPath": layer_path_for(fid), "label": "胶片青橙", "clipIds": [clip] } }));
        }
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "b1", "type": "filter.added", "actor": "agent", "origin": "agent", "filterId": "bb", "layerPath": layer_path_for("bb"), "label": "日系清新", "clipIds": ["c1"] } }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "bt", "type": "filter.toggled", "actor": "user", "filterId": "bb", "label": "日系清新", "enabled": false, "clipIds": ["c1"] } }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "c1ev", "type": "filter.added", "actor": "agent", "origin": "agent", "filterId": "cc", "layerPath": layer_path_for("cc"), "label": "夜景蓝调", "clipIds": ["cDel"] } }));

        // c1 chain: bb off (disabled -> absent OK), aa present; cc still absent; cDel gone from chainByClip
        let chain_map = json!({
            "c1": ["looks/in-rec709.ctf", layer_path_for("aa"), "looks/shot-c1.ctf", "looks/out-rec709.ctf"],
            "c2": [layer_path_for("aa")]
        });
        let r = run_req(&root, json!({ "op": "reconcile", "chainByClip": chain_map }));
        assert_eq!(r["ok"], true);
        let st = run_req(&root, json!({ "op": "get-state" }));
        // bb must STILL be on c1 scope (disabled, not removed)
        assert!(st["state"]["entries"]["bb"]["scopeClipIds"].as_array().unwrap().iter().any(|x| x == "c1"));
        // cc must have emitted filter.detached with reason clip-removed and NOT user avoid
        let ev_types: Vec<&str> = r["events"].as_array().unwrap().iter().filter_map(|e| e["type"].as_str()).collect();
        assert!(ev_types.contains(&"filter.detached"), "expected filter.detached for deleted clip, got {:?}", ev_types);
        assert_eq!(st["state"]["avoid"].as_array().unwrap().len(), 0, "external/detach must never pollute user avoid");

        // Now externally remove aa from c1 chain (simulating user Ctrl+Z on old style) -> reconcile emits external filter.removed, actor external (no avoid)
        let chain_map2 = json!({ "c1": ["looks/shot-c1.ctf"], "c2": [layer_path_for("aa")] });
        let r2 = run_req(&root, json!({ "op": "reconcile", "chainByClip": chain_map2 }));
        let has_ext_rem = r2["events"].as_array().unwrap().iter().any(|e| e["type"] == "filter.removed" && e["actor"] == "external");
        assert!(has_ext_rem, "expected external filter.removed on chain removal");
        assert_eq!(run_req(&root, json!({ "op": "get-state" }))["state"]["avoid"].as_array().unwrap().len(), 0);
        clean(&root);
    }

    #[test]
    fn concurrent_apply_events_from_threads_never_lose_seq_or_lines() {
        let root = tmp_root("conc");
        let mut handles = Vec::new();
        for t in 0..8 {
            let r = root.clone();
            handles.push(std::thread::spawn(move || {
                for k in 0..15 {
                    let ev_id = format!("t{}-{}", t, k);
                    let out = run_req(&r, json!({ "op": "apply-event", "event": {
                        "eventId": ev_id, "type": "filter.added", "actor": "agent", "origin": "agent",
                        "filterId": format!("f{}", t), "layerPath": layer_path_for(&format!("f{}", t)),
                        "label": "x", "clipIds": [format!("c{}", t)]
                    }}));
                    assert_eq!(out["ok"], true, "{:?}", out);
                }
            }));
        }
        for h in handles { h.join().unwrap(); }
        let txt = fs::read_to_string(Path::new(&root).join(".openfilm/color-events.jsonl")).unwrap();
        assert_eq!(txt.lines().count(), 120);
        let st = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st["state"]["nextSeq"].as_u64().unwrap(), 121);
        clean(&root);
    }

    #[test]
    fn unread_separates_user_agent_and_external_removals_and_skips_internal_noise() {
        let root = tmp_root("separate");
        run_req(&root, add("f1", "a1", "c1", "agent"));
        run_req(&root, json!({ "op": "ack", "agentId": "app:x", "throughSeq": 1 }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "r-user", "type": "filter.removed", "actor": "user", "filterId": "f1", "originOfFilter": "agent", "label": "青橙", "clipIds": ["c1"] } }));
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "n-int", "type": "notify.reply-request", "actor": "user", "line": "internal noise" } }));
        let u = run_req(&root, json!({ "op": "unread", "agentId": "app:x" }));
        let line = u["line"].as_str().unwrap();
        assert!(line.contains("<color_events>") && line.contains("用户删除了"), "got: {}", line);
        assert!(!line.contains("internal noise"), "internal notify.reply-request must not be narrated: {}", line);
        assert_eq!(u["styleClipIds"].as_array().unwrap().len(), 1);

        // External removal does not say "user does not want it" and does not enter avoid
        let root2 = tmp_root("ext-rem");
        run_req(&root2, add("f2", "b1", "c2", "agent"));
        run_req(&root2, json!({ "op": "ack", "agentId": "app:y", "throughSeq": 1 }));
        run_req(&root2, json!({ "op": "reconcile", "chainByClip": { "c2": [layer_path_for("f2")] } }));
        // remove from chain externally via chainByClip update (clip still present, URL gone)
        run_req(&root2, json!({ "op": "reconcile", "chainByClip": { "c2": [] } }));
        let u2 = run_req(&root2, json!({ "op": "unread", "agentId": "app:y" }));
        let l2 = u2["line"].as_str().unwrap_or("");
        assert!(l2.contains("外部编辑或撤销所致"), "expected external wording, got: {}", l2);
        assert!(!l2.contains("用户删除了"), "external removal must not say user deleted: {}", l2);

        // Agent's own removal (restyle) is not narrated as user deletion
        run_req(&root2, json!({ "op": "apply-event", "event": { "eventId": "ag-r", "type": "filter.removed", "actor": "agent", "filterId": "f2", "label": "青橙", "clipIds": ["c2"] } }));
        let u3 = run_req(&root2, json!({ "op": "unread", "agentId": "app:y" }));
        assert!(!u3["line"].as_str().unwrap_or("").contains("用户删除了"), "agent removal must not say user deleted: {}", u3["line"]);
        // Agent's own events are not echoed back to that same agent, but ARE visible to other agents / host notes
        run_req(&root, add("ownf", "own-add", "c9", "agent"));
        // give c9 event an explicit agentId matching app:x
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "own-a2", "type": "filter.added", "actor": "agent", "agentId": "app:x", "filterId": "ownf2", "label": "AI自写", "clipIds": ["c9"] } }));
        let u_self = run_req(&root, json!({ "op": "unread", "agentId": "app:x" }));
        assert!(!u_self["line"].as_str().unwrap_or("").contains("AI自写"), "agent's own event must not echo to itself: {}", u_self["line"]);
        let u_other = run_req(&root, json!({ "op": "unread", "agentId": "app:other-fresh" }));
        assert_eq!(u_other["isNewAgent"], true);

        // Multiple amount edits on same filter coalesce into ONE line
        run_req(&root, json!({ "op": "ack", "agentId": "app:amt", "throughSeq": 0 }));
        for k in 1..=4 {
            run_req(&root, json!({ "op": "apply-event", "event": { "eventId": format!("am-{}", k), "type": "filter.amount", "actor": "user", "filterId": "f1", "label": "青橙", "amount": 0.5 + (k as f64) * 0.1 } }));
        }
        let ua = run_req(&root, json!({ "op": "unread", "agentId": "app:amt" }));
        let al = ua["line"].as_str().unwrap();
        assert_eq!(al.matches("强度连续微调了 4 次").count(), 1, "four amount tweaks must coalesce into one line: {}", al);

        clean(&root);
        clean(&root2);
    }

    #[test]
    fn reconcile_digest_change_marks_edited_once_and_rename_updates_label() {
        let root = tmp_root("digest-edit");
        let mut a = add("ee33", "e-add", "c1", "agent");
        a["event"]["paramsDigest"] = json!("digest-v1");
        run_req(&root, a);
        // First reconcile with changed digest -> marks editedByPerson and emits filter.edited once
        let r1 = run_req(&root, json!({ "op": "reconcile", "chainByClip": { "c1": [layer_path_for("ee33")] }, "layers": { layer_path_for("ee33"): { "digest": "digest-v2" } } }));
        assert!(r1["events"].as_array().unwrap().iter().any(|e| e["type"] == "filter.edited"));
        let st1 = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st1["state"]["entries"]["ee33"]["editedByPerson"], true);
        // Second reconcile with same digest -> no duplicate filter.edited
        let r2 = run_req(&root, json!({ "op": "reconcile", "chainByClip": { "c1": [layer_path_for("ee33")] }, "layers": { layer_path_for("ee33"): { "digest": "digest-v2" } } }));
        assert!(!r2["events"].as_array().unwrap().iter().any(|e| e["type"] == "filter.edited"), "filter.edited must not repeat for same digest");
        // Rename event updates label in state
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "ren-1", "type": "filter.renamed", "actor": "user", "filterId": "ee33", "label": "改名后的滤镜" } }));
        let st2 = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st2["state"]["entries"]["ee33"]["label"], "改名后的滤镜");
        clean(&root);
    }

    #[test]
    fn filter_params_updates_base_params_marks_hand_tuned_and_narrates_for_agent() {
        let root = tmp_root("fparams");
        run_req(&root, add("p100", "e-add-p100", "c1", "agent"));
        run_req(&root, json!({ "op": "ack", "agentId": "app:ag1", "throughSeq": 1 }));

        let r1 = run_req(&root, json!({ "op": "apply-event", "event": {
            "eventId": "fp-1", "type": "filter.params", "actor": "user", "filterId": "p100", "label": "胶片青橙",
            "originOfFilter": "agent", "paramGroup": "adjust", "paramKey": "contrast", "paramLabel": "对比度",
            "from": 8.0, "to": 25.0, "amount": 0.8, "baseParams": { "adjust": { "contrast": 25, "saturation": 6 } },
            "paramsDigest": "digest-p1", "clipIds": ["c1"], "sourceClipId": "c1", "at": "2026-12-26T01:00:00.000Z"
        }}));
        assert_eq!(r1["ok"], true, "{:?}", r1);

        let st = run_req(&root, json!({ "op": "get-state" }));
        let e = &st["state"]["entries"]["p100"];
        assert_eq!(e["baseParams"]["adjust"]["contrast"], 25);
        assert_eq!(e["baseParams"]["adjust"]["saturation"], 6);
        assert_eq!(e["editedByPerson"], true, "user param edit must mark AI hand-tuned");
        assert_eq!(e["paramsDigest"], "digest-p1");
        assert_eq!(st["state"]["avoid"].as_array().unwrap().len(), 0, "hand-tune must NEVER enter avoid");

        let u1 = run_req(&root, json!({ "op": "unread", "agentId": "app:ag1" }));
        let line1 = u1["line"].as_str().unwrap_or("");
        assert!(line1.contains("<color_events>") && line1.contains("对比度") && line1.contains("从 8 改为 25"), "got: {}", line1);
        assert!(line1.contains("c1") && line1.contains("保留") && !line1.contains("用户删除了"), "got: {}", line1);

        // Second param edit on same filter: JSONL gets every event, unread coalesces into one line with both params
        run_req(&root, json!({ "op": "apply-event", "event": {
            "eventId": "fp-2", "type": "filter.params", "actor": "user", "filterId": "p100", "label": "胶片青橙",
            "paramGroup": "adjust", "paramKey": "saturation", "paramLabel": "饱和度",
            "from": 6.0, "to": 15.0, "amount": 0.8, "baseParams": { "adjust": { "contrast": 25, "saturation": 15 } },
            "clipIds": ["c1"], "at": "2026-12-26T01:00:05.000Z"
        }}));
        let u2 = run_req(&root, json!({ "op": "unread", "agentId": "app:ag1" }));
        let line2 = u2["line"].as_str().unwrap_or("");
        assert!(line2.contains("对比度 从 8 改为 25") && line2.contains("饱和度 从 6 改为 15"), "merged summary must keep both params' first->last: {}", line2);
        assert!(!line2.contains("2. 用户手动"), "both params of same filter should merge into one numbered item: {}", line2);
        let txt = fs::read_to_string(Path::new(&root).join(".openfilm/color-events.jsonl")).unwrap();
        let fp_lines = txt.lines().filter(|l| l.contains("\"type\":\"filter.params\"") || l.contains("\"type\": \"filter.params\"")).count();
        assert_eq!(fp_lines, 2, "every individual param change must be appended to JSONL");

        run_req(&root, json!({ "op": "ack", "agentId": "app:ag1", "throughSeq": u2["maxSeq"] }));
        let u_after = run_req(&root, json!({ "op": "unread", "agentId": "app:ag1" }));
        assert_eq!(u_after["hasUnread"], false, "acked cursor must clear hand-tune notification");

        // Agent's own filter.params on a pure AI filter must NOT mark user's hand-tune
        run_req(&root, add("p200", "e-add-p200", "c1", "agent"));
        run_req(&root, json!({ "op": "apply-event", "event": {
            "eventId": "fp-ag", "type": "filter.params", "actor": "agent", "agentId": "app:other", "filterId": "p200",
            "baseParams": { "adjust": { "contrast": 12 } }, "clipIds": ["c1"]
        }}));
        let st2 = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st2["state"]["entries"]["p200"]["editedByPerson"], false, "agent param edit must not mark user's hand-tune flag");
        assert_eq!(st2["state"]["entries"]["p200"]["baseParams"]["adjust"]["contrast"], 12);
        // Nor clear an already true hand-tune flag on agent update
        run_req(&root, json!({ "op": "apply-event", "event": {
            "eventId": "fp-ag2", "type": "filter.params", "actor": "agent", "agentId": "app:other", "filterId": "p100",
            "baseParams": { "adjust": { "contrast": 30 } }, "clipIds": ["c1"]
        }}));
        let st3 = run_req(&root, json!({ "op": "get-state" }));
        assert_eq!(st3["state"]["entries"]["p100"]["editedByPerson"], true);
        clean(&root);
    }

    #[test]
    fn unread_window_keeps_same_filter_slider_param_burst_whole_without_cursor_holes() {
        let root = tmp_root("win-burst");
        run_req(&root, add("w1", "e-add-w1", "c1", "agent"));
        run_req(&root, json!({ "op": "ack", "agentId": "app:wb", "throughSeq": 1 }));
        // 10 tweaks on filter w1 (5 contrast, 5 saturation) then a removal of another filter w2 at seq after them
        for k in 0..10 {
            let key = if k < 5 { "contrast" } else { "saturation" };
            let parameter_label = if key == "contrast" { "对比度" } else { "饱和度" };
            let from_v = if k < 5 { 8 + k } else { 6 + (k - 5) };
            let to_v = from_v + 1;
            run_req(&root, json!({ "op": "apply-event", "event": {
                "eventId": format!("wb-{}", k), "type": "filter.params", "actor": "user", "filterId": "w1", "label": "青橙",
                "paramGroup": "adjust", "paramKey": key, "paramLabel": parameter_label, "from": from_v, "to": to_v, "amount": 1.0,
                "baseParams": { "adjust": { "contrast": 20, "saturation": 12 } }, "clipIds": ["c1"]
            }}));
        }
        run_req(&root, json!({ "op": "apply-event", "event": { "eventId": "wb-rem-other", "type": "filter.removed", "actor": "user", "filterId": "w2-other", "label": "别的滤镜", "originOfFilter": "agent", "clipIds": ["c1"] } }));

        // limit=8 default-like call: window extends to include all 10 w1 param events, stops before w2 removal
        let u = run_req(&root, json!({ "op": "unread", "agentId": "app:wb", "limit": 8 }));
        assert_eq!(u["hasUnread"], true);
        let line = u["line"].as_str().unwrap();
        assert!(line.contains("对比度 从 8 改为 13") && line.contains("饱和度 从 6 改为 11"), "both params of burst in ONE next-turn line: {}", line);
        assert!(!line.contains("用户删除了"), "other filter's removal not swallowed into this burst window: {}", line);
        let max_seq = u["maxSeq"].as_u64().unwrap();
        assert_eq!(max_seq, 11, "maxSeq = last included w1 param event (1 add + 10 params = 11), got {}", max_seq);

        // Ack through maxSeq -> next unread has ONLY the w2 removal (not lost, not repeated w1 params!)
        run_req(&root, json!({ "op": "ack", "agentId": "app:wb", "throughSeq": max_seq }));
        let u_next = run_req(&root, json!({ "op": "unread", "agentId": "app:wb", "limit": 8 }));
        let ln2 = u_next["line"].as_str().unwrap_or("");
        assert!(ln2.contains("用户删除了") && ln2.contains("别的滤镜"), "next turn delivers the deferred other-filter removal: {}", ln2);
        assert!(!ln2.contains("青橙"), "acked burst not repeated: {}", ln2);
        clean(&root);
    }
}
