# Raio-X da Fatura

App desktop para analisar **faturas de cartão de crédito** e **extratos da conta** — 100% local e offline.
Nada é enviado para servidor nenhum: o PDF/OFX/CSV/planilha é lido e analisado no seu computador.
A única exceção é opcional e explícita: o **Assistente** com o Claude, que só fala com `api.anthropic.com` quando você envia uma pergunta.

- **Entrada:** PDF (foco no Nubank: fatura e extrato), OFX, CSV, XLS, XLSX e ODS — vários arquivos de uma vez, pelo botão ou arrastando para qualquer lugar da janela.
- **Início:** o mês inteiro (fatura do cartão + extrato da conta, sem contar o pagamento da fatura duas vezes), comparado com o mês anterior e com a média, com o andamento dos orçamentos e o que pede atenção.
- **Orçamentos:** limite mensal por categoria, com alerta a partir de 80% e sugestão automática pela média dos últimos meses.
- **Lançamentos:** anote gastos à mão numa linha só (“35,90 padaria ontem”, “feira 42 dinheiro”, “+1200 freela”) — de qualquer tela com a tecla **N**. Quando a fatura ou o extrato trouxer o mesmo valor (de 1 dia antes a 6 dias depois), o app junta os dois e não conta duas vezes; a categoria e as etiquetas que você deu passam para o lançamento importado. Gastos em dinheiro nunca são juntados.
- **Etiquetas, notas e divisão:** em qualquer lançamento, ponha etiquetas (#viagem), uma nota, uma categoria só para ele ou divida com alguém. Só a sua parte conta no Início, nos orçamentos e na projeção; o resto aparece em **A receber**, por pessoa, até você marcar como recebido. O Resumo de cada documento continua batendo com a fatura.
- **Família:** cadastre quem faz parte (Nubank Família, cartão adicional). O cartão é separado pelo portador e pelo final do cartão na fatura; cada extrato tem um dono, e as entradas dele viram a renda dessa pessoa. Pix entre vocês (nome e sobrenome cadastrados) não conta como gasto nem como renda da casa. Dá para trocar a pessoa de um lançamento específico.
- **Metas:** valor, prazo e quanto já guardou; o app diz quanto guardar por mês e se cabe na sobra prevista.
- **Próximos meses:** projeção de parcelas, assinaturas e gasto variável, com sobra prevista e parcelas que terminam; alertas de gastos fora do padrão.
- **Assistente (opcional):** converse com o Claude sobre o mês e peça para ele classificar as lojas em “A classificar”. Usa a sua chave da API da Anthropic (veja [Assistente e privacidade](#assistente-e-privacidade)).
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
sudo apt install -y build-essential curl file libwebkit2gtk-4.1-dev librsvg2-dev patchelf libssl-dev libxdo-dev libdbus-1-dev pkg-config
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

### Release automática

**Para lançar uma versão, basta subir o número da versão na `main`** (em `package.json`, `src-tauri/tauri.conf.json` e
`src-tauri/Cargo.toml`, com uma seção `## <versão>` no `CHANGELOG.md`). No push, o workflow:

1. roda os testes e confere se a versão é a mesma nos três arquivos;
2. vê que a tag `v<versão>` ainda não existe, cria a tag e um release em rascunho (notas tiradas do `CHANGELOG.md`);
3. gera os instaladores de Linux e Windows **assinados** para o atualizador, o `latest.json` e o HTML único;
4. confere se tudo subiu e **publica o release como "Latest"**.

Push na `main` sem mudar a versão só roda os testes. Também dá para disparar à mão em *Actions* → *Build desktop (Tauri)* →
*Run workflow* (marcando **publicar**, faz a release da versão atual; sem marcar, gera só os instaladores como artefatos)
ou enviando uma tag `v<versão>`.

### Atualização automática

O app instalado procura versão nova ao abrir (dá para desligar em *Regras → Atualizações*). Ele baixa só o
`latest.json` da última release — nenhum dado seu é enviado —, confere a assinatura e mostra **Atualizar e reiniciar**.
No Windows atualiza o instalador `.exe`/`.msi`; no Linux, o AppImage (quem usa o `.deb` instala o novo `.deb`).

As atualizações são assinadas com uma chave própria do projeto. A chave pública fica em
`src-tauri/tauri.conf.json` (`plugins.updater.pubkey`); a privada e a senha ficam só nos secrets do repositório:

- `TAURI_SIGNING_PRIVATE_KEY` — conteúdo do arquivo da chave privada;
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — a senha dela.

Guarde uma cópia da chave privada num lugar seguro: sem ela não dá para assinar novas versões, e trocar de chave obriga
quem já instalou a baixar o instalador de novo uma vez. Para compilar localmente sem a chave, o build normal
(`npm run tauri build`) não gera os pacotes de atualização; eles só saem com `--config src-tauri/tauri.release.conf.json`.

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
(lidas por coluna — descrição, contraparte e valor —, mesmo quando quebram em várias linhas ou continuam na página seguinte). Confere *saldo inicial + entradas − saídas = saldo final*.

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

## Assistente e privacidade

O Assistente é desligado até você colar uma chave da API (crie em `console.anthropic.com` → API Keys; a API é cobrada
por uso, separada da assinatura do claude.ai). No app desktop a chave fica no cofre do sistema (Chaveiro do macOS,
Gerenciador de Credenciais do Windows, Secret Service/GNOME Keyring no Linux); na versão HTML, só em memória ou no
armazenamento local do navegador, se você marcar “lembrar”.

Você escolhe o que o Claude vê (e pode conferir o texto exato antes de enviar):

| Nível | O que vai |
|---|---|
| **Só resumos** (padrão) | Totais por categoria, orçamentos, histórico mensal, parcelas agregadas, assinaturas e projeção. Nenhum lançamento individual nem nome de loja/pessoa (só serviços conhecidos, como Netflix). |
| **Detalhado anônimo** | Resumos + cada lançamento do mês. Lojas viram `[Loja 1]`, pessoas `[Pessoa 1]`, portadores `[Portador 1]`; a tabela de correspondência fica só no seu computador e o app troca os nomes de volta na resposta. |
| **Completo (pessoas mascaradas)** | Como o anônimo, mas com o nome real das lojas. Pessoas e portadores continuam mascarados; CPF/CNPJ, agência e conta são removidos. |

Na classificação automática só vão os nomes das lojas ainda sem categoria (nunca pessoas, valores ou datas), e nada
é aplicado sem você conferir.

## Conector do Claude (MCP)

No app instalado, em **Regras → Conector do Claude**, dá para deixar o **Claude Desktop** (no mesmo computador) consultar os resumos e anotar gastos por conversa (“anota 42 reais de feira em dinheiro”). O próprio executável vira o servidor MCP com o argumento `--mcp`; o cartão do app mostra o trecho pronto para colar no `claude_desktop_config.json`:

```json
{ "mcpServers": { "raio-x-da-fatura": { "command": "<caminho do executável>", "args": ["--mcp"] } } }
```

- O servidor **não lê os dados do app**: só um resumo que o app grava na pasta de dados (`…/br.local.raioxdafatura/mcp/`), no nível escolhido (só resumos, detalhado anônimo ou completo com pessoas mascaradas). Desligar o conector apaga esse resumo.
- Ferramentas: `listar_meses`, `resumo_financeiro`, `listar_categorias` e `anotar_gasto`. Os gastos anotados ficam numa caixa de entrada e entram em Lançamentos quando o app está aberto (e desbloqueado); se depois a fatura trouxer o mesmo valor, o app junta os dois.
- Com senha ligada, o resumo para o Claude Desktop fica sem criptografia (só no nível escolhido).

## Segurança e privacidade

- **Senha (opcional, em Regras → Senha):** com ela, tudo o que o app guarda (documentos, regras, lançamentos, metas, pessoas) é salvo criptografado com AES-256-GCM, chave derivada da senha por PBKDF2-SHA256 (600 mil iterações). O app pede a senha ao abrir e bloqueia sozinho depois de um tempo sem uso (5 min a 1 h, ou nunca); ao bloquear, os dados saem da memória. A senha não é guardada em lugar nenhum: se esquecer, não há recuperação — exporte um backup (há a opção de backup criptografado com a mesma senha).

- Sem chamadas de rede, exceto o Assistente opcional: a CSP do app desktop só permite recursos locais e `https://api.anthropic.com`; o pdf.js roda na thread principal, sem worker externo.
- O comando nativo `save_text_file` só grava `.csv`/`.json` em caminho absoluto escolhido no diálogo “Salvar como”.
- O pacote `xlsx` do npm está na versão 0.18.5 (a última publicada no npm). A SheetJS publica correções mais novas
  no CDN próprio; se quiser, troque a dependência por `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`.
  Como o app só abre arquivos que você mesmo escolhe, o risco é baixo.
