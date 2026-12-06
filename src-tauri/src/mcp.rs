//! Conector MCP (Model Context Protocol) do Raio-X da Fatura.
//!
//! Rodando `raio-x-da-fatura --mcp`, o executável vira um servidor MCP por stdio
//! (JSON-RPC 2.0, uma mensagem por linha) para o Claude Desktop. Ele NÃO lê os dados
//! do app diretamente: só enxerga o resumo que o próprio app grava em
//! `<pasta de dados>/br.local.raioxdafatura/mcp/snapshot.json`, no nível de detalhe que
//! o usuário escolheu, e só existe enquanto o conector estiver ligado no app.
//! Gastos anotados pelo Claude vão para `inbox.jsonl`; o app importa quando está aberto.

use serde_json::{json, Map, Value};
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const IDENTIFIER: &str = "br.local.raioxdafatura";
const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_SNAPSHOT: usize = 8 * 1024 * 1024;
const MAX_INBOX: u64 = 1024 * 1024;

/// Pasta de dados do usuário, igual à `app_data_dir` do Tauri.
pub fn data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")));
    base.map(|b| b.join(IDENTIFIER))
}

pub fn mcp_dir() -> Option<PathBuf> {
    data_dir().map(|d| d.join("mcp"))
}

// ---------------------------------------------------------------------------
// Lado do app (comandos Tauri chamam estas funções)
// ---------------------------------------------------------------------------

pub fn write_snapshot(dir: &Path, json: &str) -> Result<(), String> {
    if json.len() > MAX_SNAPSHOT {
        return Err("resumo grande demais".into());
    }
    serde_json::from_str::<Value>(json).map_err(|_| "resumo inválido".to_string())?;
    fs::create_dir_all(dir).map_err(|e| format!("não consegui criar {}: {e}", dir.display()))?;
    let tmp = dir.join("snapshot.json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("não consegui gravar o resumo: {e}"))?;
    fs::rename(&tmp, dir.join("snapshot.json")).map_err(|e| format!("não consegui gravar o resumo: {e}"))
}

/// Desliga o conector: apaga o resumo (o Claude deixa de ver qualquer coisa) e o que estiver na caixa de entrada.
pub fn clear(dir: &Path) -> Result<(), String> {
    for f in ["snapshot.json", "snapshot.json.tmp", "inbox.jsonl", "inbox.processing"] {
        let p = dir.join(f);
        if p.exists() {
            fs::remove_file(&p).map_err(|e| format!("não consegui apagar {}: {e}", p.display()))?;
        }
    }
    Ok(())
}

/// Pega (e esvazia) os gastos anotados pelo Claude.
pub fn take_inbox(dir: &Path) -> Result<Vec<String>, String> {
    let inbox = dir.join("inbox.jsonl");
    let work = dir.join("inbox.processing");
    if inbox.exists() {
        // renomear é atômico: o que o servidor gravar depois vai para um inbox novo
        fs::rename(&inbox, &work).map_err(|e| format!("não consegui ler a caixa de entrada: {e}"))?;
    }
    if !work.exists() {
        return Ok(vec![]);
    }
    let text = fs::read_to_string(&work).map_err(|e| format!("não consegui ler a caixa de entrada: {e}"))?;
    let lines = text.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
    fs::remove_file(&work).map_err(|e| format!("não consegui limpar a caixa de entrada: {e}"))?;
    Ok(lines)
}

// ---------------------------------------------------------------------------
// Servidor MCP
// ---------------------------------------------------------------------------

pub fn serve() {
    let dir = match mcp_dir() {
        Some(d) => d,
        None => {
            eprintln!("raio-x-da-fatura: não achei a pasta de dados do usuário");
            return;
        }
    };
    let stdin = io::stdin();
    let mut out = io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(resp) = handle(&dir, &line) {
            if writeln!(out, "{resp}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
}

fn rpc_ok(id: &Value, result: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()
}

fn rpc_err(id: &Value, code: i64, msg: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": msg } }).to_string()
}

/// Trata uma mensagem JSON-RPC. Notificações (sem id) não têm resposta.
pub fn handle(dir: &Path, line: &str) -> Option<String> {
    let msg: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return Some(rpc_err(&Value::Null, -32700, "JSON inválido")),
    };
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let id = id?; // notificação (notifications/initialized, cancelled…)
    Some(match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
            let version = if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[0] };
            rpc_ok(
                &id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "raio-x-da-fatura", "title": "Raio-X da Fatura", "version": env!("CARGO_PKG_VERSION") },
                    "instructions": "Dados financeiros pessoais do usuário, gerados localmente pelo app Raio-X da Fatura (faturas e extratos do Nubank). Valores em reais. Nomes entre colchetes como [Loja 3] ou [Membro 1] são pseudônimos de privacidade: cite-os assim e não tente adivinhar quem são. Use resumo_financeiro para analisar um mês e anotar_gasto quando o usuário pedir para registrar um gasto ou uma entrada."
                }),
            )
        }
        "ping" => rpc_ok(&id, json!({})),
        "tools/list" => rpc_ok(&id, json!({ "tools": tools() })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match call(dir, name, &args) {
                Some(Ok(text)) => rpc_ok(&id, json!({ "content": [{ "type": "text", "text": text }] })),
                Some(Err(text)) => rpc_ok(&id, json!({ "content": [{ "type": "text", "text": text }], "isError": true })),
                None => rpc_err(&id, -32602, &format!("ferramenta desconhecida: {name}")),
            }
        }
        "resources/list" => rpc_ok(&id, json!({ "resources": [] })),
        "prompts/list" => rpc_ok(&id, json!({ "prompts": [] })),
        _ => rpc_err(&id, -32601, &format!("método não suportado: {method}")),
    })
}

fn tools() -> Value {
    json!([
        {
            "name": "listar_meses",
            "title": "Listar meses",
            "description": "Lista os meses com dados no Raio-X da Fatura e o nível de detalhe liberado pelo usuário.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "resumo_financeiro",
            "title": "Resumo financeiro do mês",
            "description": "Resumo financeiro de um mês: gasto por categoria e média, orçamentos, histórico, assinaturas, parcelas, projeção dos próximos meses, metas, gasto por pessoa da família e alertas. Nos níveis detalhados, inclui os lançamentos do mês.",
            "inputSchema": {
                "type": "object",
                "properties": { "mes": { "type": "string", "pattern": "^\\d{4}-\\d{2}$", "description": "Mês no formato AAAA-MM. Sem ele, o mês mais recente." } },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "listar_categorias",
            "title": "Listar categorias",
            "description": "Categorias de gasto usadas no app (para escolher a categoria ao anotar um gasto).",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "anotar_gasto",
            "title": "Anotar gasto ou entrada",
            "description": "Anota um gasto (ou uma entrada) no Raio-X da Fatura, como um lançamento manual. Ele entra no app na próxima vez que o app estiver aberto e desbloqueado; se depois a fatura ou o extrato trouxer o mesmo valor, o app junta os dois. Use só quando o usuário pedir.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "descricao": { "type": "string", "minLength": 1, "maxLength": 120, "description": "O que foi (ex.: Padaria, Feira, Freela)" },
                    "valor": { "type": "number", "exclusiveMinimum": 0, "maximum": 1000000, "description": "Valor em reais, positivo (ex.: 35.9)" },
                    "data": { "type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$", "description": "Data AAAA-MM-DD. Sem ela, hoje." },
                    "categoria": { "type": "string", "maxLength": 80, "description": "Categoria (veja listar_categorias). Sem ela, o app escolhe pelas regras." },
                    "forma_pagamento": { "type": "string", "enum": ["Dinheiro", "Pix", "Débito", "Outro cartão", "Outro"], "description": "Dinheiro nunca é juntado com o extrato/fatura." },
                    "entrada": { "type": "boolean", "description": "true se for dinheiro recebido (não um gasto)." }
                },
                "required": ["descricao", "valor"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false }
        }
    ])
}

fn snapshot(dir: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(dir.join("snapshot.json"))
        .map_err(|_| "O conector está desligado. No app Raio-X da Fatura, abra Regras → Conector do Claude e ligue-o.".to_string())?;
    serde_json::from_str(&text).map_err(|_| "O resumo do app está corrompido. Abra o app para ele gravar de novo.".to_string())
}

fn months(s: &Value) -> Vec<&Map<String, Value>> {
    s.get("months").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_object).collect()).unwrap_or_default()
}

fn str_of<'a>(v: &'a Map<String, Value>, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// None = ferramenta desconhecida; Some(Err) = erro mostrado ao Claude.
fn call(dir: &Path, name: &str, args: &Value) -> Option<Result<String, String>> {
    Some(match name {
        "listar_meses" => snapshot(dir).map(|s| {
            let list: Vec<String> = months(&s).iter().map(|m| format!("- {} ({})", str_of(m, "label"), str_of(m, "period"))).collect();
            format!(
                "Nível de detalhe liberado: {}.\nAtualizado pelo app em {}.\nMeses:\n{}",
                s.get("levelLabel").and_then(Value::as_str).unwrap_or("?"),
                s.get("updatedAt").and_then(Value::as_str).unwrap_or("?"),
                if list.is_empty() { "(nenhum)".to_string() } else { list.join("\n") }
            )
        }),
        "resumo_financeiro" => snapshot(dir).and_then(|s| {
            let ms = months(&s);
            let want = args.get("mes").and_then(Value::as_str);
            let m = match want {
                Some(p) => ms.iter().find(|m| str_of(m, "period") == p).copied(),
                None => ms.first().copied(),
            };
            match m {
                Some(m) => Ok(str_of(m, "context").to_string()),
                None => Err(format!(
                    "Não há dados de {}. Meses disponíveis: {}.",
                    want.unwrap_or("nenhum mês"),
                    ms.iter().map(|m| str_of(m, "period")).collect::<Vec<_>>().join(", ")
                )),
            }
        }),
        "listar_categorias" => snapshot(dir).map(|s| {
            let cats: Vec<&str> = s.get("categories").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            cats.join("\n")
        }),
        "anotar_gasto" => snapshot(dir).and_then(|_| note(dir, args)),
        _ => return None,
    })
}

fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let num = |r: std::ops::Range<usize>| s[r].parse::<u32>().ok();
    matches!((num(0..4), num(5..7), num(8..10)), (Some(y), Some(m), Some(d)) if (2000..=2100).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d))
}

fn clean(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

fn note(dir: &Path, args: &Value) -> Result<String, String> {
    let desc = clean(args.get("descricao").and_then(Value::as_str).unwrap_or(""), 120);
    if desc.is_empty() {
        return Err("Falta a descrição.".into());
    }
    let valor = args.get("valor").and_then(Value::as_f64).unwrap_or(0.0);
    if !(valor > 0.0 && valor <= 1_000_000.0) {
        return Err("O valor precisa ser maior que zero (em reais).".into());
    }
    let cents = (valor * 100.0).round() as i64;
    let date = args.get("data").and_then(Value::as_str).unwrap_or("");
    if !date.is_empty() && !valid_date(date) {
        return Err("Data inválida: use AAAA-MM-DD.".into());
    }
    let entrada = args.get("entrada").and_then(Value::as_bool).unwrap_or(false);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let mut entry = json!({
        "id": format!("m:mcp{now:x}{:x}", std::process::id()),
        "createdAt": now as u64,
        "desc": desc,
        "amount": if entrada { -cents } else { cents },
    });
    if !date.is_empty() {
        entry["date"] = json!(date);
    }
    if let Some(c) = args.get("categoria").and_then(Value::as_str) {
        let c = clean(c, 80);
        if !c.is_empty() {
            entry["category"] = json!(c);
        }
    }
    if let Some(m) = args.get("forma_pagamento").and_then(Value::as_str) {
        let m = clean(m, 40);
        if !m.is_empty() {
            entry["method"] = json!(m);
        }
    }
    let inbox = dir.join("inbox.jsonl");
    if fs::metadata(&inbox).map(|m| m.len() > MAX_INBOX).unwrap_or(false) {
        return Err("Há muitos lançamentos esperando. Abra o app Raio-X da Fatura para ele importar.".into());
    }
    let mut f = OpenOptions::new().create(true).append(true).open(&inbox).map_err(|e| format!("Não consegui anotar: {e}"))?;
    writeln!(f, "{entry}").map_err(|e| format!("Não consegui anotar: {e}"))?;
    let brl = format!("{},{:02}", cents / 100, cents % 100);
    Ok(format!(
        "Anotado: {} de R$ {} — {}{}. Entra no app na próxima vez que ele estiver aberto (e desbloqueado, se tiver senha).",
        if entrada { "entrada" } else { "gasto" },
        brl,
        desc,
        if date.is_empty() { String::new() } else { format!(" em {date}") }
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("raiox-mcp-test-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn req(dir: &Path, v: Value) -> Value {
        serde_json::from_str(&handle(dir, &v.to_string()).expect("resposta")).unwrap()
    }

    #[test]
    fn initialize_and_list() {
        let d = tmp();
        let r = req(&d, json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}));
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert!(handle(&d, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).is_none());
        let r = req(&d, json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
        let names: Vec<&str> = r["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["listar_meses", "resumo_financeiro", "listar_categorias", "anotar_gasto"]);
        let r = req(&d, json!({"jsonrpc":"2.0","id":3,"method":"nada"}));
        assert_eq!(r["error"]["code"], -32601);
    }

    #[test]
    fn disabled_connector_refuses() {
        let d = tmp();
        let r = req(&d, json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"anotar_gasto","arguments":{"descricao":"Padaria","valor":10}}}));
        assert_eq!(r["result"]["isError"], true);
        assert!(!d.join("inbox.jsonl").exists());
    }

    #[test]
    fn summary_and_note_roundtrip() {
        let d = tmp();
        write_snapshot(&d, &json!({"levelLabel":"Só resumos","updatedAt":"agora","categories":["Mercado","Lazer"],"months":[{"period":"2026-11","label":"nov/2026","context":"# Resumo nov"},{"period":"2026-10","label":"out/2026","context":"# Resumo out"}]}).to_string()).unwrap();
        let r = req(&d, json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"resumo_financeiro","arguments":{}}}));
        assert_eq!(r["result"]["content"][0]["text"], "# Resumo nov");
        let r = req(&d, json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"resumo_financeiro","arguments":{"mes":"2026-10"}}}));
        assert_eq!(r["result"]["content"][0]["text"], "# Resumo out");
        let r = req(&d, json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"resumo_financeiro","arguments":{"mes":"2025-01"}}}));
        assert_eq!(r["result"]["isError"], true);
        let r = req(&d, json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"anotar_gasto","arguments":{"descricao":" Feira\n do  bairro ","valor":42.5,"data":"2026-11-08","forma_pagamento":"Dinheiro"}}}));
        assert!(r["result"]["content"][0]["text"].as_str().unwrap().contains("R$ 42,50"));
        let r = req(&d, json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"anotar_gasto","arguments":{"descricao":"Freela","valor":1200,"entrada":true}}}));
        assert!(r["result"].get("isError").is_none());
        let bad = req(&d, json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"anotar_gasto","arguments":{"descricao":"X","valor":-3}}}));
        assert_eq!(bad["result"]["isError"], true);
        let bad = req(&d, json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"anotar_gasto","arguments":{"descricao":"X","valor":3,"data":"08/11/2026"}}}));
        assert_eq!(bad["result"]["isError"], true);
        let lines = take_inbox(&d).unwrap();
        assert_eq!(lines.len(), 2);
        let a: Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!((a["desc"].as_str(), a["amount"].as_i64(), a["date"].as_str(), a["method"].as_str()), (Some("Feira do bairro"), Some(4250), Some("2026-11-08"), Some("Dinheiro")));
        let b: Value = serde_json::from_str(&lines[1]).unwrap();
        assert_eq!(b["amount"].as_i64(), Some(-120000));
        assert!(take_inbox(&d).unwrap().is_empty());
        clear(&d).unwrap();
        assert!(!d.join("snapshot.json").exists());
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn bad_json() {
        let d = tmp();
        assert!(handle(&d, "\"x\"").is_none());
        let r: Value = serde_json::from_str(&handle(&d, "{nope").unwrap()).unwrap();
        assert_eq!(r["error"]["code"], -32700);
    }
}
