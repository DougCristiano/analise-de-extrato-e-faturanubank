use std::fs;
use std::path::PathBuf;

pub mod mcp;

/// Grava um arquivo de texto no caminho escolhido pelo usuário no diálogo "Salvar como".
/// Só aceita caminhos absolutos e extensões de exportação do app (csv/json).
#[tauri::command]
fn save_text_file(path: String, contents: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() {
        return Err("caminho inválido".into());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "csv" && ext != "json" {
        return Err("só é possível salvar arquivos .csv ou .json".into());
    }
    fs::write(&p, contents).map_err(|e| format!("não consegui gravar {}: {}", p.display(), e))
}

// ---------------------------------------------------------------------------
// Chave da API do Claude no chaveiro do sistema. Só existe UMA entrada, fixa:
// a interface não consegue ler nenhum outro segredo do usuário.
// ---------------------------------------------------------------------------

const KEY_SERVICE: &str = "br.local.raioxdafatura";
const KEY_USER: &str = "anthropic-api-key";

fn key_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEY_SERVICE, KEY_USER).map_err(|e| format!("chaveiro indisponível: {e}"))
}

#[tauri::command]
fn api_key_get() -> Result<Option<String>, String> {
    match key_entry()?.get_password() {
        Ok(k) => Ok(Some(k)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("não consegui ler o chaveiro: {e}")),
    }
}

#[tauri::command]
fn api_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 512 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("chave inválida".into());
    }
    key_entry()?.set_password(key).map_err(|e| format!("não consegui gravar no chaveiro: {e}"))
}

#[tauri::command]
fn api_key_delete() -> Result<(), String> {
    match key_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("não consegui apagar do chaveiro: {e}")),
    }
}

// ---------------------------------------------------------------------------
// Conector MCP: o app grava o resumo que o Claude pode ver e importa o que ele anotou.
// ---------------------------------------------------------------------------

fn mcp_folder() -> Result<PathBuf, String> {
    mcp::mcp_dir().ok_or_else(|| "não achei a pasta de dados do usuário".to_string())
}

#[tauri::command]
fn mcp_info() -> Result<(String, String), String> {
    let exe = std::env::current_exe().map_err(|e| format!("não achei o executável: {e}"))?;
    Ok((exe.display().to_string(), mcp_folder()?.display().to_string()))
}

#[tauri::command]
fn mcp_write_snapshot(json: String) -> Result<(), String> {
    mcp::write_snapshot(&mcp_folder()?, &json)
}

#[tauri::command]
fn mcp_clear() -> Result<(), String> {
    mcp::clear(&mcp_folder()?)
}

#[tauri::command]
fn mcp_inbox_take() -> Result<Vec<String>, String> {
    mcp::take_inbox(&mcp_folder()?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            save_text_file,
            api_key_get,
            api_key_set,
            api_key_delete,
            mcp_info,
            mcp_write_snapshot,
            mcp_clear,
            mcp_inbox_take
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Raio-X da Fatura");
}
