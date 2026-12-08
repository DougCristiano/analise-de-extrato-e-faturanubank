# Novidades

## Em desenvolvimento — gestão da casa

- **Painel da casa** (nova tela inicial): renda do mês, gasto e sobra, e cada área em R$, em % da renda e em % do gasto. Clique na área para ver as categorias e na categoria para ver os lançamentos.
- **Renda:** a renda de cada pessoa da casa (salário, aposentadoria…), com o previsto e o recebido. Vale o que foi digitado; senão o que foi achado no extrato; senão o previsto. Entradas do extrato podem ser ligadas a uma renda (o app lembra nos meses seguintes) ou marcadas como “não é renda”.
- **Áreas da casa:** Moradia, Alimentação, Saúde, Crianças, Automóveis e transporte, Assinaturas e serviços, Pessoal e lazer e Outros. Dá para renomear, criar, remover e escolher a área de cada categoria.
- **Categorias novas:** Aluguel e condomínio; Luz, água e gás; Internet e telefone (antes juntas em “Contas e telefonia”); Automóvel (IPVA, estacionamento, pedágio, oficina) e Crianças (escola, brinquedos, fraldas). As regras padrão salvas são atualizadas ao abrir.
- O antigo Início virou **Resumo do mês**, no grupo Documentos.

## 1.1.1

- **Atualização automática:** o app procura versão nova ao abrir e oferece “Atualizar e reiniciar” (Windows e AppImage). Dá para desligar em Regras → Atualizações. Quem está na 1.1.0 instala esta versão uma vez pelo instalador; daí em diante atualiza sozinho.
- **Release automática:** subir a versão na `main` gera e publica a release com os instaladores assinados.
- **Extrato em OFX:** importa o `.ofx` da conta e do cartão, com o mesmo resultado do CSV e do PDF do mesmo período (e o saldo final do banco na conferência).
- **Saldo compartilhado (Nubank Família):** o “Movimento automático para realização de transação compartilhada” agora é transferência entre vocês, não renda; na aba Família aparece quem mandou.
- **PDF do extrato lido por colunas:** descrições que quebram em várias linhas, que continuam na outra página ou que o PDF junta com a coluna do lado saem iguais às do CSV, sem texto do rodapé.
- **Categorias:** “Pagamento de boleto” e “NU PAGAMENTOS” não caem mais em Games; contas de água entram em Contas; Pix para alguém com CPF vai para Pessoas. Regras salvas com o erro antigo são corrigidas ao abrir.
- **Fatura em PDF:** o “Total a pagar” agora vem do quadro “Resumo da fatura atual”, e não da simulação de parcelamento (que tem juros); com isso as conferências do resumo voltam a rodar.
- Mais lojas reconhecidas: supermercados e distribuidoras de bebidas, pet shops, depilação a laser e salões, lanchonetes (pastel, empanada, gelato, suco, bufê), Google One, Premiere e Meli+.
- Arquivos `.csv` e `.ofx` ficam fora do Git, como os PDFs.

## 1.1.0

- **Início:** o mês inteiro (fatura do cartão + extrato da conta) comparado com o mês anterior e a média, com o que pede atenção.
- **Orçamentos** por categoria, com alerta a partir de 80% e sugestão pela média.
- **Próximos meses:** projeção de parcelas, assinaturas e gasto variável, sobra prevista e gastos fora do padrão.
- **Assistente com o Claude** (opcional, com sua chave da API): conversa sobre o mês, três níveis de privacidade e classificação das lojas “A classificar”. A chave fica no cofre do sistema.
- **Lançamentos manuais** em uma linha (“35,90 padaria ontem”, tecla N), juntados sozinhos com a fatura/extrato quando o mesmo gasto chega.
- **Etiquetas, notas, categoria por lançamento e divisão de gastos**, com “A receber” por pessoa.
- **Metas** de economia com quanto guardar por mês.
- **Família:** gasto e renda por pessoa (portador do cartão, dono de cada extrato) e Pix entre vocês fora do gasto e da renda.
- **Senha:** dados salvos com AES-256, tela de bloqueio e bloqueio automático.
- **Conector do Claude (MCP)** para o Claude Desktop consultar resumos e anotar gastos.
- Layout em tela cheia e responsivo (sidebar no desktop, menu no topo no celular).

No Linux, para compilar, instale também `libdbus-1-dev` e `pkg-config`.
