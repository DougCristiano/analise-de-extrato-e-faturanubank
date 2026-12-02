use std::fs;
use std::path::PathBuf;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![save_text_file])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Raio-X da Fatura");
}
