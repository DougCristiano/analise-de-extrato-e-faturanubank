// Evita abrir um console extra no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `raio-x-da-fatura --mcp`: servidor MCP por stdio para o Claude Desktop (sem abrir janela)
    if std::env::args().skip(1).any(|a| a == "--mcp") {
        raio_x_da_fatura_lib::mcp::serve();
        return;
    }
    raio_x_da_fatura_lib::run()
}
