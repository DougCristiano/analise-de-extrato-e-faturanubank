// Testes de pessoas da família: dono do gasto, portador do cartão e transferências entre vocês.
import { parseCsvBytes } from '../src/core/tabular.ts';
import { analyze, emptyData } from '../src/core/analysis.ts';
import { monthView } from '../src/core/month.ts';
import { NOT_BUDGETABLE } from '../src/core/budgets.ts';
import { detectedHolders, INTERNAL_CAT, internalCounterpart, personByHolder } from '../src/core/people.ts';
import { sanitize } from '../src/ui/storage.ts';
import { buildContext } from '../src/core/aiContext.ts';
import type { Person } from '../src/core/types.ts';
import { assert, assertEq, done, test } from './assert.ts';

const enc = (s: string) => new TextEncoder().encode(s);

const people: Person[] = [
  { id: 'p:eu', name: 'Douglas', aliases: ['DOUGLAS SILVA'], cards: [] },
  { id: 'p:esposa', name: 'Mariana', aliases: ['Mariana Costa'], cards: ['2222'] },
  { id: 'p:mae', name: 'Mãe', aliases: ['Helena Souza Silva'], cards: [] },
];

function sample() {
  const data = emptyData();
  const fatura = parseCsvBytes(
    enc(
      [
        'Data,Descrição,Valor,Portador,Final do cartão',
        '10/11/2026,Mercado X,100.00,DOUGLAS SILVA,1111',
        '11/11/2026,Farmacia Y,50.00,MARIANA COSTA,2222',
        '12/11/2026,Livraria Z,30.00,,2222',
        '13/11/2026,Posto W,80.00,,',
      ].join('\n'),
    ),
    'fatura_nov_2026.csv',
  );
  const extratoEu = parseCsvBytes(
    enc(
      [
        'Data,Valor,Identificador,Descrição',
        '01/11/2026,5200.00,a1,Transferência recebida pelo Pix - EMPRESA EXEMPLO LTDA',
        '03/11/2026,-150.00,a2,Transferência enviada pelo Pix - MARIANA COSTA - •••.123.456-•• - NU PAGAMENTOS - IP (0260)',
        '04/11/2026,-60.00,a3,Transferência enviada pelo Pix - MARIANA LIMA - •••.999.456-••',
        '05/11/2026,-20.00,a4,Compra no débito - PADARIA PAO QUENTE',
      ].join('\n'),
    ),
    'NU_111_01NOV2026_30NOV2026.csv',
  );
  const extratoMae = parseCsvBytes(
    enc(['Data,Valor,Identificador,Descrição', '05/11/2026,2100.00,b1,Transferência recebida pelo Pix - INSS', '06/11/2026,-90.00,b2,Compra no débito - FARMACIA BOA'].join('\n')),
    'NU_222_01NOV2026_30NOV2026.csv',
  );
  data.statements = [fatura, extratoEu, extratoMae];
  data.people = people.map((p) => ({ ...p }));
  data.owners = { [fatura.id]: 'p:eu', [extratoEu.id]: 'p:eu', [extratoMae.id]: 'p:mae' };
  return data;
}

test('portador e final do cartão identificam a pessoa', () => {
  assertEq(personByHolder(people, 'DOUGLAS SILVA')?.id, 'p:eu');
  assertEq(personByHolder(people, 'Mariana C Costa')?.id, 'p:esposa');
  assertEq(personByHolder(people, undefined, '2222')?.id, 'p:esposa');
  assertEq(personByHolder(people, 'MARIANA LIMA'), undefined);
});

test('transferência entre vocês exige nome e sobrenome', () => {
  assertEq(internalCounterpart(people, 'Pix enviado - MARIANA COSTA - NU PAGAMENTOS')?.id, 'p:esposa');
  assertEq(internalCounterpart(people, 'Pix enviado - MARIANA LIMA'), undefined);
  assertEq(internalCounterpart(people, 'HELENA SOUZA SILVA')?.id, 'p:mae');
});

test('gasto e renda por pessoa no mês; Pix entre vocês não é gasto nem renda', () => {
  const data = sample();
  const m = monthView(data, '2026-11');
  const by = Object.fromEntries(m.people.map((p) => [p.id, p]));
  // cartão: Mercado (eu) + Posto (sem portador -> dono da fatura = eu); Farmácia e Livraria = esposa (nome / final 2222)
  assertEq(by['p:eu'].spend, 10000 + 8000 + 6000 + 2000);
  assertEq(by['p:esposa'].spend, 5000 + 3000);
  assertEq(by['p:mae'].spend, 9000);
  assertEq([by['p:eu'].income, by['p:mae'].income], [520000, 210000]);
  assertEq(by['p:eu'].sentInternal, 15000);
  assertEq(m.internal, 15000);
  // o total da casa não conta o Pix para a esposa
  assertEq(m.spend, 10000 + 5000 + 3000 + 8000 + 6000 + 2000 + 9000);
  const pix = m.docs[1].txs.find((t) => t.internal)!;
  assertEq(pix.category, INTERNAL_CAT);
  // orçamentos não oferecem a categoria interna
  assert(NOT_BUDGETABLE.has(INTERNAL_CAT), 'interna não é orçável');
});

test('escolha manual da pessoa vence; categoria manual desfaz a transferência interna', () => {
  const data = sample();
  const ex = data.statements[1];
  data.notes = { [ex.txs[3].id]: { person: 'p:esposa' }, [ex.txs[1].id]: { category: 'Presentes' } };
  const a = analyze(ex, { data });
  assertEq(a.txs[3].person, 'p:esposa');
  assertEq(a.txs[1].internal, undefined);
  assertEq(a.txs[1].category, 'Presentes');
});

test('extrato continua fechando com transferências entre vocês', () => {
  const data = sample();
  const a = analyze(data.statements[1], { data });
  assertEq(a.income - a.spend - a.cardBills - a.invest - a.internal, 520000 - 15000 - 6000 - 2000);
});

test('portadores detectados nas faturas', () => {
  const data = sample();
  const d = detectedHolders(data);
  assertEq(d.map((x) => [x.label, x.person]), [
    ['DOUGLAS SILVA · cartão •••• 1111', 'p:eu'],
    ['MARIANA COSTA · cartão •••• 2222', 'p:esposa'],
    ['cartão •••• 2222', 'p:esposa'],
  ]);
});

test('backup: pessoas e donos validados', () => {
  const d = sanitize({ people: [{ id: 'p:1', name: ' Ana ', aliases: ['ANA X', 3], cards: ['1234'] }, { id: 'p:2', name: '' }], owners: { a: 'p:1', b: 'p:9' }, notes: { t: { person: 'p:1' } } });
  assertEq(d.people, [{ id: 'p:1', name: 'Ana', aliases: ['ANA X'], cards: ['1234'] }]);
  assertEq(d.owners, { a: 'p:1' });
  assertEq(d.notes, { t: { person: 'p:1' } });
});

test('contexto do Claude mascara as pessoas da família em todos os níveis', () => {
  const data = sample();
  for (const level of ['resumo', 'anonimo', 'completo'] as const) {
    const c = buildContext(data, '2026-11', level);
    for (const name of ['Douglas', 'DOUGLAS', 'Mariana', 'MARIANA', 'Helena', 'HELENA', 'Mãe']) assert(!c.text.includes(name), `${level} vazou ${name}`);
    assert(c.text.includes('[Membro 1]'), 'tem pseudônimo de membro');
  }
});

done();
