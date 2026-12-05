# Raio-X da Fatura

App desktop para analisar **faturas de cartão de crédito** e **extratos da conta** — 100% local e offline.
Nada é enviado para servidor nenhum: o PDF/CSV/planilha é lido e analisado no seu computador.

- **Entrada:** PDF (foco no Nubank: fatura e extrato), CSV, XLS, XLSX e ODS — vários arquivos de uma vez, pelo botão ou arrastando para qualquer lugar da janela.
- **Início:** o mês inteiro (fatura do cartão + extrato da conta, sem contar o pagamento da fatura duas vezes), comparado com o mês anterior e com a média, com o andamento dos orçamentos e o que pede atenção.
- **Orçamentos:** limite mensal por categoria, com alerta a partir de 80% e sugestão automática pela média dos últimos meses.
- **Resumo:** gasto do período, parcelas, assinaturas, parcelas futuras, “Como fecha a conta” (com o selo **✓ bate com a fatura**), destaques automáticos e gráficos por categoria, pessoa, cartão, estabelecimento e dia.
- **Parcelas**, **Assinaturas**, **Transações** (busca, filtros, categoria por linha, exportar CSV), **Histórico** (mês a mês com ▲▼) e **Regras** (editor de categorias, backup JSON).
- **Extrato da conta:** entradas × gastos, saldo inicial/final conferido; pagamentos de fatura e aplicações ficam fora do gasto (as compras do cartão já estão na fatura).

> O pagamento da fatura anterior **nunca** entra na análise. O app separa os pagamentos lançados na fatura em
> “fatura anterior”, “adiantamento” e “misto”, e calcula: **a pagar = gasto do período − adiantamentos + saldo anterior não pago**.

---

## 1. Usar sem instalar (HTML único)

```bash
npm ci
```

```bash
npm run build:single
```

Abra `dist-single/index.html` direto no navegador (Chrome, Edge, Firefox). É um arquivo só, com tudo embutido;
pode copiar para um pendrive. Os dados ficam no `localStorage` daquele navegador — use **Regras → Exportar backup** para guardar.

## 2. Desenvolvimento

Requisitos: Node.js 22+.

```bash
npm ci
```

```bash
npm run dev
```

Abre em `http://localhost:1420`. Estrutura:

| Pasta | O que tem |
|---|---|
| `src/core/` | núcleo sem DOM: parser de PDF (linhas), CSV/planilha, categorias, pagamentos, assinaturas, análise |
| `src/io/` | leitura de arquivos: pdf.js (na thread principal) e SheetJS |
| `src/ui/`, `src/main.ts` | interface (TypeScript puro, CSS próprio, gráficos em HTML) |
| `src-tauri/` | app desktop (Tauri v2) com o comando `save_text_file` para o “Salvar como” nativo |
| `tests/` | testes que rodam no Node (`node --experimental-strip-types`) |

### Testes

```bash
npm test
```

Analisar um arquivo e ver totais, categorias, parcelas, assinaturas, itens a classificar e a conciliação
(sai com código 1 se alguma conferência de total não bater):

```bash
npm run analisar -- data/minha-fatura.pdf
```

Passe vários arquivos para que a fatura anterior seja usada como histórico (necessário em CSV):

```bash
npm run analisar -- data/Nubank_2026-11-06.csv data/Nubank_2026-12-06.csv
```

Para ver as linhas que o parser enxerga num PDF (útil quando um layout não é reconhecido), com nomes e valores mascarados
para poder compartilhar sem dados pessoais:

```bash
npm run linhas -- data/minha-fatura.pdf --anonimizar
```

Guarde faturas e extratos reais em `data/` — essa pasta, `*.pdf` e `*.xlsx` estão no `.gitignore` e **nunca devem ser versionados**.
Para gerar PDFs sintéticos (dados fictícios) no layout do Nubank: `python3 scripts/make_sample_pdfs.py /tmp/amostras` (requer `reportlab`).

## 3. Build do app desktop no Linux Mint / Ubuntu

Dependências do sistema (uma vez):

```bash
sudo apt update
```

```bash
sudo apt install -y build-essential curl file libwebkit2gtk-4.1-dev librsvg2-dev patchelf libssl-dev libxdo-dev
```

Rust (se ainda não tiver):

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Build:

```bash
npm ci
```

```bash
npm run tauri build -- --bundles deb,appimage
```

Os instaladores ficam em `src-tauri/target/release/bundle/deb/` (`.deb`) e `.../appimage/` (`.AppImage`).
Instalar o `.deb`:

```bash
sudo apt install ./src-tauri/target/release/bundle/deb/Raio-X\ da\ Fatura_1.0.0_amd64.deb
```

Para rodar em modo desenvolvimento como app desktop: `npm run tauri dev`.

## 4. Build no Windows

1. Instale o [Node.js 22 LTS](https://nodejs.org/), o [Rust](https://rustup.rs/) e as
   *Microsoft C++ Build Tools* (“Desenvolvimento para desktop com C++”). O WebView2 já vem no Windows 10/11.
2. No PowerShell, na pasta do projeto:

```powershell
npm ci
```

```powershell
npm run tauri build -- --bundles nsis,msi
```

Os instaladores ficam em `src-tauri\target\release\bundle\nsis\` (`.exe`) e `...\msi\` (`.msi`).

## 5. Build pelo GitHub Actions

O workflow `.github/workflows/release.yml` roda os testes e depois usa `tauri-apps/tauri-action` para gerar:

- **ubuntu-22.04:** `.deb` e `.AppImage`
- **windows-latest:** `.exe` (NSIS) e `.msi`
- e também o `index.html` único.

Dispare de duas formas:

- **Manual:** aba *Actions* → *Build desktop (Tauri)* → *Run workflow*. Os instaladores aparecem como artefatos da execução.
- **Por tag:** crie e envie uma tag `v*` — é criado um *release* em rascunho com os instaladores anexados:

```bash
git tag v1.0.0
```

```bash
git push origin v1.0.0
```

---

## Como a leitura funciona

**PDF do Nubank (fatura).** O texto é extraído com pdf.js e reagrupado em linhas pela coordenada Y (tolerância proporcional
à altura da fonte), ordenado por X. Só são lidas transações depois do marcador **TRANSAÇÕES** (ignora simulações de
parcelamento). Linhas no formato `30 OUT •••• 6940 Descrição - Parcela 2/3 R$ 58,64` (cartão opcional; negativos como
`−R$`/`-R$`). Cabeçalhos de seção (`Nome do Titular R$ X`, `Compras de Fulana R$ X`, `Pagamentos -R$ X`) definem o portador
e são conferidos: a soma da seção tem que bater com o total impresso. O ano vem da data de emissão/fechamento; meses
maiores que o do fechamento são do ano anterior. Do resumo são lidos fatura anterior, pagamento recebido, total de
compras, outros lançamentos e total a pagar — e conferidos com as transações.

**PDF do Nubank (extrato da conta).** Lê saldo inicial/final, totais de entradas/saídas por dia e as movimentações
(a linha seguinte com a contraparte do Pix completa a descrição). Confere *saldo inicial + entradas − saídas = saldo final*.

**Outros bancos.** Fallback genérico para linhas `DD/MM descrição 1.234,56`. PDF escaneado (sem texto) mostra um aviso pedindo CSV/Excel.

**CSV/planilha.** Detecta separador (`,` `;` tab), BOM, aspas e encoding (UTF-8 ou windows-1252); procura o cabeçalho nas
30 primeiras linhas (data, descrição, valor — ignora colunas em US$ —, portador, cartão) ou deduz as colunas pelo conteúdo;
aceita datas ISO, DD/MM/AAAA, serial do Excel; valores BR e US. Se a maioria das compras vier negativa, inverte os sinais.
Suporta o CSV da fatura do Nubank (`date,title,amount`) e o do extrato (`Data,Valor,Identificador,Descrição`).

**Categorias.** Regras editáveis `trecho => Categoria` (a primeira que casar vence; `~` para regex). A escolha feita numa
linha vale para o estabelecimento em todas as faturas e tem prioridade sobre as regras. Nomes próprios comuns no início
da descrição (“Danielledossantos”, “Infpay* Larissa”) vão para *Pessoas (Pix/maquininha)*. Estornos herdam a categoria da compra.

**Assinaturas.** Por nome conhecido (streaming, apps, academia, seguros, plano dental, operadoras…) ou por recorrência
(mesmo estabelecimento em 2+ faturas, ±15%, sem parcela). Alertas de cobrança dupla e de streaming acima de R$ 150.

## Segurança e privacidade

- Sem chamadas de rede: a CSP do app desktop só permite recursos locais; o pdf.js roda na thread principal, sem worker externo.
- O comando nativo `save_text_file` só grava `.csv`/`.json` em caminho absoluto escolhido no diálogo “Salvar como”.
- O pacote `xlsx` do npm está na versão 0.18.5 (a última publicada no npm). A SheetJS publica correções mais novas
  no CDN próprio; se quiser, troque a dependência por `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`.
  Como o app só abre arquivos que você mesmo escolhe, o risco é baixo.
