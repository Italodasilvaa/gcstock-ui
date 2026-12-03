import { PERMISSION } from '../models/permissions';

export type MenuSection = 'Operação' | 'Estoque' | 'Gestão';

/** Tela do menu e as permissões que dão acesso a ela (basta ter uma; lista vazia = todos). */
export interface ScreenAccess {
  path: string;
  label: string;
  icon: string;
  section: MenuSection;
  /** Outras rotas da mesma tela (mantêm o item do menu marcado e seguem o mesmo acesso). */
  matchPaths?: string[];
  access: string[];
}

/**
 * Telas do sistema na ordem do menu. O funcionário só vê (e só abre pelo endereço) as telas em que tem alguma das
 * permissões listadas; o dono da empresa tem todas.
 */
export const SCREENS: ScreenAccess[] = [
  // ---- Operação (balcão)
  /** PDV liberado a todos; finalizar a venda exige "Realizar vendas" e um caixa aberto. */
  { path: '/vendas', label: 'Nova Venda / PDV', icon: 'point_of_sale', section: 'Operação', access: [] },
  {
    path: '/caixa-dia',
    label: 'Caixa do Dia',
    icon: 'account_balance_wallet',
    section: 'Operação',
    access: [PERMISSION.SalesCreate, PERMISSION.CashRegisterOperate],
  },
  {
    path: '/historico-vendas',
    label: 'Histórico de Vendas',
    icon: 'receipt_long',
    section: 'Operação',
    // Quem vende vê o histórico das próprias vendas; "Ver vendas de todos" mostra as da equipe.
    access: [PERMISSION.SalesHistoryView, PERMISSION.SalesCreate, PERMISSION.SalesCancel, PERMISSION.SalesViewAll],
  },
  {
    path: '/clientes',
    label: 'Clientes',
    icon: 'group',
    section: 'Operação',
    access: [PERMISSION.ClientsView, PERMISSION.ClientsCreate, PERMISSION.ClientsEdit, PERMISSION.ClientsDelete],
  },

  // ---- Estoque
  {
    path: '/produtos',
    label: 'Produtos',
    icon: 'restaurant',
    section: 'Estoque',
    // Todos consultam os produtos e o estoque; os botões de ação só aparecem com a permissão.
    access: [],
  },
  {
    path: '/kits',
    label: 'Kits de Churrasco',
    icon: 'outdoor_grill',
    section: 'Estoque',
    access: [PERMISSION.KitsView, PERMISSION.KitsCreate, PERMISSION.KitsEdit, PERMISSION.KitsDelete],
  },
  {
    path: '/estoque',
    label: 'Estoque',
    icon: 'inventory_2',
    section: 'Estoque',
    matchPaths: ['/tabela-precos'],
    access: [PERMISSION.StockView, PERMISSION.LossesCreate, PERMISSION.LossesUndo],
  },
  {
    path: '/compras',
    label: 'Compras / Entradas',
    icon: 'local_shipping',
    section: 'Estoque',
    access: [PERMISSION.PurchasesView, PERMISSION.PurchasesCreate, PERMISSION.PurchasesEdit, PERMISSION.PurchasesDelete],
  },

  // ---- Gestão (dono / administração)
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', section: 'Gestão', access: [PERMISSION.DashboardView] },
  {
    path: '/financeiro',
    label: 'Financeiro',
    icon: 'payments',
    section: 'Gestão',
    matchPaths: ['/contas-pagar', '/clientes-receber', '/fechamento-mensal'],
    access: [
      PERMISSION.FinanceView,
      PERMISSION.PayablesCreate,
      PERMISSION.PayablesSettle,
      PERMISSION.PayablesEdit,
      PERMISSION.PayablesDelete,
      PERMISSION.ReceivablesCreate,
      PERMISSION.ReceivablesSettle,
      PERMISSION.ReceivablesEdit,
      PERMISSION.ReceivablesDelete,
      PERMISSION.CardsAnticipate,
    ],
  },
  {
    path: '/gestao-empresa',
    label: 'Gestão da Empresa',
    icon: 'domain',
    section: 'Gestão',
    access: [PERMISSION.CompanyView, PERMISSION.CapitalManage],
  },
  { path: '/relatorios', label: 'Relatórios', icon: 'analytics', section: 'Gestão', access: [PERMISSION.ReportsView] },
  {
    path: '/funcionarios',
    label: 'Funcionários',
    icon: 'badge',
    section: 'Gestão',
    access: [PERMISSION.EmployeesCreate, PERMISSION.EmployeesEdit, PERMISSION.EmployeesDelete],
  },
  {
    path: '/atividades',
    label: 'Atividades da Equipe',
    icon: 'fact_check',
    section: 'Gestão',
    access: [PERMISSION.ActivitiesView],
  },
  {
    path: '/configuracoes',
    label: 'Configurações',
    icon: 'settings',
    section: 'Gestão',
    access: [PERMISSION.FeesCreate, PERMISSION.FeesEdit, PERMISSION.FeesDelete, PERMISSION.AlertsEdit],
  },
];

/** Tela à qual a rota pertence (ignora query string e fragmento); undefined = rota sem controle de acesso. */
export function screenForUrl(url: string): ScreenAccess | undefined {
  const path = url.split(/[?#]/)[0];
  return SCREENS.find((s) => s.path === path || (s.matchPaths ?? []).includes(path));
}
