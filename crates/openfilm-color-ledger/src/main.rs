use std::io::{self, Read, BufRead, Write};
use openfilm_color_ledger::handle_request;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let ndjson = args.iter().any(|a| a == "--ndjson");
    if ndjson {
        let stdin = io::stdin();
        let mut stdout = io::stdout();
        for line in stdin.lock().lines() {
            match line {
                Ok(l) if l.trim().is_empty() => continue,
                Ok(l) => {
                    let resp = match serde_json::from_str::<serde_json::Value>(&l) {
                        Ok(v) => handle_request(v),
                        Err(e) => serde_json::json!({"ok": false, "error": format!("invalid JSON: {}", e)}),
                    };
                    let s = serde_json::to_string(&resp).unwrap_or_else(|_| "{\"ok\":false}".to_string());
                    let _ = writeln!(stdout, "{}", s);
                    let _ = stdout.flush();
                }
                Err(e) => {
                    let _ = writeln!(stdout, "{}", serde_json::json!({"ok": false, "error": e.to_string()}));
                    let _ = stdout.flush();
                    break;
                }
            }
        }
        return;
    }
    let mut buf = String::new();
    if let Err(e) = io::stdin().read_to_string(&mut buf) {
        println!("{}", serde_json::json!({"ok": false, "error": e.to_string()}));
        std::process::exit(1);
    }
    let resp = match serde_json::from_str::<serde_json::Value>(buf.trim()) {
        Ok(v) => handle_request(v),
        Err(e) => serde_json::json!({"ok": false, "error": format!("invalid JSON: {}", e)}),
    };
    match serde_json::to_string(&resp) {
        Ok(s) => {
            println!("{}", s);
            if resp.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("serialize failed: {}", e);
            std::process::exit(1);
        }
    }
}
