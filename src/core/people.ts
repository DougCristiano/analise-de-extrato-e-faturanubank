// Pessoas da família: de quem é cada gasto e cada entrada, e transferências entre vocês
// (que não são gasto nem renda da casa — o dinheiro só mudou de conta).
import type { AppData, Person, Statement, Tx, TxNote } from './types.ts';
import type { Bar, TxView } from './analysis.ts';
import { norm, sum } from './text.ts';

export const INTERNAL_CAT = 'Transferência entre vocês';
export const NO_PERSON = '';

function tokens(s: string): string[] {
  return norm(s)
    .replace(/[^a-z ]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 2);
}

/** Nomes usados para reconhecer a pessoa: o nome no app e os apelidos (como aparecem no banco). */
function nameKeys(p: Person): string[][] {
  return [p.name, ...p.aliases].map(tokens).filter((t) => t.length > 0);
}

/** Portador da fatura (nome) ou final de cartão -> pessoa. */
export function personByHolder(people: Person[], holder?: string, card?: string): Person | undefined {
  if (card) {
    const c = card.replace(/\D/g, '');
    const byCard = people.find((p) => p.cards.some((x) => x.replace(/\D/g, '') === c));
    if (byCard) return byCard;
  }
  if (!holder) return undefined;
  const h = tokens(holder);
  if (!h.length) return undefined;
  return people.find((p) =>
    nameKeys(p).some((k) => (k.length === 1 ? h.length === 1 && h[0] === k[0] : h[0] === k[0] && h.includes(k[k.length - 1]))),
  );
}

/**
 * A descrição é uma transferência para/de alguém da família?
 * Exige nome + sobrenome (o primeiro e o último nome cadastrado aparecem na descrição).
 */
export function internalCounterpart(people: Person[], desc: string): Person | undefined {
  const d = new Set(tokens(desc));
  if (d.size < 2) return undefined;
  return people.find((p) => nameKeys(p).some((k) => k.length >= 2 && d.has(k[0]) && d.has(k[k.length - 1])));
}

/**
 * Saldo compartilhado do Nubank: quando alguém paga com o saldo da família, o banco puxa
 * automaticamente a parte que falta da conta de outra pessoa ("Movimento automático para
 * realização de transação compartilhada"). É dinheiro da casa mudando de conta, nunca renda.
 */
export function isSharedBalanceMove(t: Pick<Tx, 'raw'>): boolean {
  return /^movimento automatico para realizacao de transacao compartilhada\b/.test(norm(t.raw));
}

/** Gasto que alguém fez pelo app dele com o saldo família: aqui só aparece o valor, a loja fica no extrato da pessoa. */
export const SHARED_SPEND_CAT = 'Gasto pelo saldo família';

/** Pessoa de um "Movimento automático … compartilhada - Nome Sobrenome - CPF …" (o nome vem num campo próprio). */
export function sharedMovePerson(people: Person[], raw: string): Person | undefined {
  if (!isSharedBalanceMove({ raw })) return undefined;
  const name = tokens(raw.split(/\s+-\s+/)[1] ?? '');
  if (!name.length) return undefined;
  const keys = (p: Person) => nameKeys(p);
  return (
    people.find((p) => keys(p).some((k) => k.length > 1 && name[0] === k[0] && name.includes(k[k.length - 1]))) ??
    people.find((p) => keys(p).some((k) => name[0] === k[0]))
  );
}

/** Saída do saldo família para pagar algo que a pessoa fez pelo app dela (não é transferência: é gasto dela). */
export function isSharedSpend(people: Person[], st: Statement, t: Tx): boolean {
  // R$ 0,01 solto é teste do banco: nem gasto nem transferência (fica fora de tudo, ver isBankTestCent)
  return st.kind === 'extrato' && st.source !== 'manual' && t.type === 'compra' && t.amount > 1 && !!sharedMovePerson(people, t.raw);
}

/** "Movimento automático" de R$ 0,01: teste do banco, não conta em lugar nenhum. */
export function isBankTestCent(t: Pick<Tx, 'raw' | 'amount'>): boolean {
  return Math.abs(t.amount) <= 1 && isSharedBalanceMove(t);
}

/** Transferências entre contas da família só valem no extrato (Pix, TED), não em compras do cartão. */
export function isInternalTransfer(people: Person[], st: Statement, t: Tx): boolean {
  if (st.kind !== 'extrato' || st.source === 'manual') return false;
  if (t.type !== 'compra' && t.type !== 'receita') return false;
  if (isSharedBalanceMove(t)) return !isSharedSpend(people, st, t);
  if (!people.length) return false;
  if (!/\b(pix|transferencia|ted|doc)\b/.test(norm(t.raw))) return false;
  return !!internalCounterpart(people, t.raw);
}

/** De quem é o lançamento: escolha manual > portador/cartão > dono do documento. */
export function personOf(data: AppData, st: Statement, t: Tx, note?: TxNote): string {
  const people = data.people ?? [];
  if (!people.length) return NO_PERSON;
  if (note?.person && people.some((p) => p.id === note.person)) return note.person;
  const byHolder = st.kind === 'fatura' ? personByHolder(people, t.holder, t.card) : undefined;
  if (byHolder) return byHolder.id;
  if (isSharedSpend(people, st, t)) return sharedMovePerson(people, t.raw)!.id;
  const owner = data.owners?.[st.id];
  return owner && people.some((p) => p.id === owner) ? owner : NO_PERSON;
}

export function personName(data: AppData, id: string): string {
  return (data.people ?? []).find((p) => p.id === id)?.name ?? 'Sem pessoa definida';
}

export interface PersonMonth {
  id: string;
  name: string;
  spend: number;
  income: number;
  count: number;
  byCategory: Bar[];
  topMerchants: Bar[];
  /** quanto mandou para outras pessoas da família (Pix entre vocês) */
  sentInternal: number;
  receivedInternal: number;
}

function bars(items: { label: string; value: number }[], limit = Infinity): Bar[] {
  const map = new Map<string, Bar>();
  for (const it of items) {
    const b = map.get(it.label) ?? { label: it.label, value: 0, count: 0 };
    b.value += it.value;
    b.count++;
    map.set(it.label, b);
  }
  return [...map.values()].filter((b) => b.value !== 0).sort((a, b) => b.value - a.value).slice(0, limit);
}

/**
 * Gasto e entradas por pessoa num conjunto de documentos já analisados.
 * `share(t)` = parte do valor que é da casa (desconta divisões com gente de fora).
 */
export function byPerson(data: AppData, docs: { st: Statement; txs: TxView[]; spendTxs: TxView[] }[], share: (t: TxView) => number): PersonMonth[] {
  const people = data.people ?? [];
  const rows = new Map<string, { spend: TxView[]; income: number; sent: number; recv: number }>();
  const get = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { spend: [], income: 0, sent: 0, recv: 0 }));
    return r;
  };
  for (const id of people.map((p) => p.id)) get(id);
  for (const a of docs) {
    for (const t of a.spendTxs) get(t.person ?? NO_PERSON).spend.push(t);
    for (const t of a.txs) {
      const r = get(t.person ?? NO_PERSON);
      if (t.internal) {
        if (t.amount > 0) r.sent += t.amount;
        else r.recv -= t.amount;
        // o outro lado da transferência (quando dá para saber pelo nome)
        const cp = internalCounterpart(people, t.raw);
        if (cp && cp.id !== (t.person ?? NO_PERSON)) {
          const o = get(cp.id);
          if (t.amount > 0) o.recv += t.amount;
          else o.sent -= t.amount;
        }
      } else if (t.type === 'receita') r.income -= t.amount;
    }
  }
  const out: PersonMonth[] = [];
  for (const [id, r] of rows) {
    const spend = sum(r.spend.map(share));
    if (id === NO_PERSON && !spend && !r.income) continue;
    out.push({
      id,
      name: personName(data, id),
      spend,
      income: r.income,
      count: r.spend.length,
      byCategory: bars(r.spend.map((t) => ({ label: t.category, value: share(t) }))),
      topMerchants: bars(r.spend.filter((t) => t.type !== 'estorno').map((t) => ({ label: t.desc, value: share(t) })), 5),
      sentInternal: r.sent,
      receivedInternal: r.recv,
    });
  }
  // ordem do cadastro; "sem pessoa" por último
  const order = new Map(people.map((p, i) => [p.id, i]));
  return out.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
}

export interface DetectedHolder {
  label: string;
  holder?: string;
  card?: string;
  count: number;
  person?: string;
}

/** Portadores e cartões que aparecem nas faturas (para sugerir quem é quem). */
export function detectedHolders(data: AppData): DetectedHolder[] {
  const map = new Map<string, DetectedHolder>();
  for (const st of data.statements) {
    if (st.kind !== 'fatura') continue;
    for (const t of st.txs) {
      if (!t.holder && !t.card) continue;
      const k = `${norm(t.holder ?? '')}|${t.card ?? ''}`;
      const d = map.get(k) ?? { label: [t.holder, t.card ? `cartão •••• ${t.card}` : ''].filter(Boolean).join(' · '), holder: t.holder, card: t.card, count: 0 };
      d.count++;
      map.set(k, d);
    }
  }
  const people = data.people ?? [];
  return [...map.values()]
    .map((d) => ({ ...d, person: personByHolder(people, d.holder, d.card)?.id }))
    .sort((a, b) => b.count - a.count);
}
