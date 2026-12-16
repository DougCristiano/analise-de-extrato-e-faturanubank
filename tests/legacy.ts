import { PEOPLE, REFUND_CAT, UNCLASSIFIED } from '../src/core/categories.ts';
import { OTHER_AREA } from '../src/core/house.ts';
import type { Household } from '../src/core/types.ts';

// Estes testes usam as áreas antigas (várias áreas pequenas): continuam valendo para quem cria áreas próprias.
export function legacyHousehold(): Household {
  return {
    areas: [
      { id: 'moradia', name: 'Moradia', categories: ['Aluguel e condomínio', 'Luz, água e gás', 'Internet e telefone', 'Casa', 'Contas e telefonia'] },
      { id: 'alimentacao', name: 'Alimentação', categories: ['Mercado', 'Restaurantes e delivery'] },
      { id: 'saude', name: 'Saúde', categories: ['Saúde e farmácia', 'Academia'] },
      { id: 'criancas', name: 'Crianças', categories: ['Crianças'] },
      { id: 'automoveis', name: 'Automóveis e transporte', categories: ['Automóvel', 'Combustível', 'Transporte'] },
      { id: 'assinaturas', name: 'Assinaturas e serviços', categories: ['Streaming e apps', 'Seguros'] },
      { id: 'pessoal', name: 'Pessoal e lazer', categories: ['Beleza', 'Vestuário', 'Lazer', 'Viagem', 'Games', 'Educação', 'Pets e veterinário', 'Compras online'] },
      { id: OTHER_AREA, name: 'Outros', categories: ['Encargos e IOF', PEOPLE, UNCLASSIFIED, REFUND_CAT] },
    ],
    incomes: [],
    incomeKeys: {},
    received: {},
  };
}
