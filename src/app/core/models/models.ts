import { roundMoney } from '../utils/money';

export type NavigationTab =
  | 'dashboard'
  | 'produtos'
  | 'kits'
  | 'estoque'
  | 'compras'
  | 'vendas'
  | 'financeiro'
  | 'contas-pagar'
  | 'clientes-receber'
  | 'clientes'
  | 'relatorios'
  | 'configuracoes';

/** Uma mudança do custo médio de um produto (nunca altera o custo gravado nas vendas já feitas). */
export interface ProductCostHistoryEntry {
  id: string;
  previousCost: number;
  newCost: number;
  source: 'compra' | 'edicao_compra' | 'cancelamento_compra' | 'ajuste_manual';
  purchaseCode?: string | null;
  createdAt: string;
  createdBy: string;
  /** Preço de venda recalculado pela margem junto com o custo (vazio quando o preço é à mão). */
  previousSellingPrice?: number | null;
  newSellingPrice?: number | null;
}

/**
 * Preço pela margem sobre o custo (mesma conta da API): custo × (1 + margem%), arredondado para cima até o ",90".
 * Ex.: custo R$ 45,00 + 50% = R$ 67,50 → R$ 67,90. Sem custo ou sem margem: 0.
 */
export function priceFromMarkup(cost: number, markupPercent: number): number {
  if (!(cost > 0) || !(markupPercent > 0)) return 0;
  const exact = roundMoney(cost * (1 + markupPercent / 100));
  const price = Math.floor(exact) + 0.9;
  return roundMoney(price < exact ? price + 1 : price);
}

export interface ProductItem {
  id: string;
  sku: string;
  code: string;
  ean: string;
  name: string;
  category: string;
  unit: 'kg' | 'un' | 'pct' | 'cx';
  stock: number;
  minStock: number;
  costPrice: number;
  sellingPrice: number;
  /** Margem sobre o custo (%) que calcula o preço de venda a cada nota; vazio = preço à mão. */
  markupPercent?: number | null;
  isPerishable: boolean;
  alertDays: number;
  storageTemp: string;
  nearestExpiry: string;
  expiryDaysRemaining: number;
  expiryStatus: 'vencido' | 'critico' | 'normal' | 'longo';
  lotNumber: string;
  supplier: string;
  imageUrl: string;
  subLocation?: string;
  isPromo?: boolean;
}

export interface ProductCategory {
  id: string;
  name: string;
  icon: string;
  sortOrder: number;
}

export interface KitComponent {
  productId: string;
  name: string;
  code: string;
  lotNumber: string;
  quantity: number;
  unit: string;
  unitCost: number;
  subtotal: number;
  availableStock: number;
}

export interface BarbecueKit {
  id: string;
  code: string;
  name: string;
  tag: string;
  serveLabel: string;
  description: string;
  suggestedPrice: number;
  costPrice: number;
  marginPercent: number;
  totalWeightKg: number;
  imageUrl: string;
  componentsSummary: string;
  components: KitComponent[];
  stockAvailable: number;
  stockStatus: 'amplo' | 'disponivel' | 'alerta';
  barcodeEan: string;
  /** Margem mínima efetiva (a do kit ou a padrão da empresa). */
  minMarginPercent: number;
  /** true quando o kit não tem margem própria e usa a da empresa. */
  usesCompanyMinMargin: boolean;
  isBelowMinMargin: boolean;
  /** Menor preço de venda que entrega a margem mínima sobre o custo atual. */
  priceForMinMargin: number;
  /** Quanto o preço atual precisaria subir para atingir a margem mínima. */
  priceIncreaseNeeded: number;
}

/** Uma mudança de custo/margem de um kit (o preço de venda não muda no recálculo). */
export interface KitCostHistoryEntry {
  id: string;
  previousCost: number;
  newCost: number;
  previousMarginPercent: number;
  newMarginPercent: number;
  suggestedPrice: number;
  source: 'recalculo_automatico' | 'edicao_kit';
  triggerProduct?: string | null;
  createdAt: string;
  createdBy: string;
}

export interface StockBatch {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  lotNumber: string;
  availableKg: number;
  entryDate: string;
  expiryDate: string;
  daysRemaining: number;
  fiscalDoc: string;
  supplier: string;
  status: 'urgente' | 'regular' | 'novo' | 'vencido';
  /** Unidade do produto (kg, pct, un...); availableKg está nessa unidade. */
  unit: string;
  /** Custo unitário deste lote (o que foi pago na compra). */
  unitCost: number;
  /** Número do pedido de compra que originou o lote (ex.: PED-2026-0001); vazio no estoque sem lote. */
  orderCode: string;
}

export interface StockMovement {
  id: string;
  timestamp: string;
  type: 'entrada' | 'baixa_pdv' | 'perda_quebra' | 'estorno_compra' | 'estorno_venda' | 'estorno_perda' | 'devolucao_venda' | 'ajuste_estoque';
  title: string;
  docInfo: string;
  /** Quantidade na unidade em `unit` (o nome é histórico). Negativo = saída. */
  amountKg: number;
  unit: string;
  description: string;
  badgeLabel: string;
  auditLink: string;
}

export interface PurchaseItem {
  id: string;
  /** Produto do catálogo ao qual esta entrada soma estoque automaticamente. Sem isso, o item não baixa/soma estoque. */
  productId?: string;
  name: string;
  code: string;
  quantity: number;
  unit: string;
  unitCost: number;
  subtotal: number;
  /** Nulo quando o item não tem validade informada (ex.: produto não perecível). */
  expiryDate: string | null;
  lotNumber: string;
  isPerishable: boolean;
}

export interface PurchaseEntry {
  id: string;
  orderCode: string;
  nfeNumber: string;
  nfeSeries: string;
  entryDate: string;
  entryTime: string;
  supplierName: string;
  supplierCnpj: string;
  supplierCity: string;
  supplierSif: string;
  itemsCount: number;
  totalWeightKg: number;
  totalAmount: number;
  shippingCost: number;
  paymentCondition: string;
  paymentStatus: 'pago' | 'pendente';
  paymentMode: 'pix' | 'dinheiro' | 'cartao' | 'a_prazo';
  items: PurchaseItem[];
  /** true = compra cancelada: continua no histórico (exclusão lógica), não conta no estoque. */
  isDeleted: boolean;
  cancelledAt?: string | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  /** Só tem sentido para compra paga e cancelada: o dinheiro devolvido pelo fornecedor. */
  refundStatus: 'nao_aplicavel' | 'pendente' | 'parcial' | 'devolvido';
  refundedAmount: number;
  /** Valor total da compra: itens + frete (é o que sai do caixa). */
  totalWithShipping?: number;
  refunds?: PurchaseRefund[] | null;
}

export interface PurchaseRefund {
  id: string;
  amount: number;
  date: string;
  notes?: string | null;
  createdBy: string;
  createdAt: string;
}

/** Corpo de POST/PUT de compras: igual a PurchaseEntry, mas os itens não levam `id` (gerado pela API). */
export type SavePurchasePayload = Omit<Partial<PurchaseEntry>, 'items'> & {
  items: Omit<PurchaseItem, 'id'>[];
};

export interface AccountsPayableTitle {
  id: string;
  supplier: string;
  description: string;
  nfeReference: string;
  issueDate: string;
  dueDate: string;
  dueLabel: string;
  amount: number;
  paymentMethod: string;
  origin: string;
  status: 'vencido' | 'a_vencer' | 'pago';
  paidDate?: string;
  receiptAttached?: boolean;
  /** "compras" (automática, do Módulo Compras) | "equipamento" | "investimento" | "outros". */
  category: 'compras' | 'equipamento' | 'investimento' | 'outros';
}

export interface AccountsReceivableTitle {
  id: string;
  clientOrOrigin: string;
  subCategory: string;
  reference: string;
  dueDate: string;
  dueLabel: string;
  grossAmount: number;
  feeRetention: number;
  netAmount: number;
  status: 'vencido' | 'a_vencer' | 'recebido';
  type: 'b2b' | 'adquirente' | 'evento';
  paymentModeDesc: string;
  receivedDate?: string;
}

export interface PaymentFeeSetting {
  id: string;
  method: string;
  subtitle: string;
  channel: string;
  feePercent: number;
  fixedFee?: number;
  settlementTerm: string;
  active: boolean;
  icon: string;
  /** Posição na lista de Configurações e nos cards do PDV (definida pelo backend). */
  sortOrder?: number;
  /** Taxa (%) para antecipar recebíveis desta modalidade, sobre o valor líquido da parcela. */
  anticipationFeePercent?: number;
}

export interface GlobalAlertSetting {
  alertLeadDays: number;
  morningSummaryTime: string;
  notifyTopbar: boolean;
  notifyEmail: boolean;
  notifyWhatsapp: boolean;
  recipients: string[];
  /** Margem mínima padrão (%) dos kits da empresa; cada kit pode ter a sua. */
  minKitMarginPercent: number;
  /** Meta mensal de faturamento da empresa (R$), usada no painel. */
  monthlyRevenueGoal: number;
}

export interface CartItem {
  id: string;
  kind: 'produto' | 'kit';
  name: string;
  /** Preço unitário cobrado nesta venda (pode ser alterado na tela por quem tem permissão). */
  price: number;
  /** Preço do cadastro (produto: preço de venda; kit: preço sugerido), para destacar quando foi alterado. */
  catalogPrice: number;
  unit: string;
  description: string;
  quantity: number;
  /** Lote escolhido para sair (opcional): o custo do item passa a ser o do lote. Vazio = sai do pedido mais antigo. */
  lotId?: string | null;
}

/** Item de uma venda do PDV. priceKnown=false em vendas antigas (preço por item não foi guardado). */
export interface SaleHistoryItem {
  id: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  subtotal: number;
  priceKnown: boolean;
  /** Custo médio unitário do estoque no momento da venda. */
  unitCost: number;
  totalCost: number;
  /** true em vendas antigas: custo estimado pelo custo médio atual do produto. */
  costEstimated: boolean;
  /** Quantidade deste item que o cliente já devolveu. */
  returnedQty?: number;
}

export interface SaleReturnLine {
  name: string;
  qty: number;
  unit: string;
  refundAmount: number;
  /** true = voltou ao estoque (apto para revenda); false = virou perda. */
  restocked: boolean;
}

/** Devolução registrada numa venda (a venda original nunca é editada). */
export interface SaleReturn {
  id: string;
  date: string;
  createdBy: string;
  reason: string;
  refundAmount: number;
  /** Parte que abateu títulos a receber em aberto. */
  receivableAbated: number;
  /** Parte que saiu do caixa (o dinheiro já tinha sido recebido). */
  cashRefundAmount: number;
  lines: SaleReturnLine[];
}

/** Venda do PDV no histórico (inclui as canceladas). */
export interface SaleHistory {
  id: string;
  saleId: string;
  receiptNumber: string;
  timestamp: string;
  total: number;
  netAmount: number;
  feeAmount: number;
  discountAmount: number;
  paymentMode: string;
  cardFlag?: string | null;
  clientName?: string | null;
  soldBy: string;
  status: 'concluida' | 'cancelada';
  canceledAt?: string | null;
  canceledBy?: string | null;
  cancelReason?: string | null;
  /** Custo das mercadorias vendidas. */
  costTotal: number;
  /** Lucro bruto da venda: líquido recebido − custo. */
  profit: number;
  items: SaleHistoryItem[];
  returns?: SaleReturn[] | null;
  /** Total já devolvido ao cliente nesta venda. */
  returnedAmount?: number;
}

export interface SupplierSpend {
  supplier: string;
  orders: number;
  amount: number;
}

export interface ProductProfit {
  name: string;
  unit: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
  hasEstimatedCost: boolean;
}

export interface ExpenseCategory {
  category: string;
  amount: number;
}

/** Situação financeira de um período: entradas (compras), vendas, custo, lucro, despesas e resultado. */
export interface FinancialSummary {
  from: string;
  to: string;
  purchaseCount: number;
  purchasesTotal: number;
  purchasesPaid: number;
  purchasesPending: number;
  purchasesShipping: number;
  topSuppliers: SupplierSpend[];
  salesCount: number;
  canceledSalesCount: number;
  grossRevenue: number;
  discounts: number;
  fees: number;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  grossMarginPercent: number;
  operatingExpenses: number;
  payroll: number;
  /** Prejuízo das perdas de estoque no período. */
  losses: number;
  lossCount: number;
  lossesByReason: LossReasonItem[];
  netResult: number;
  capitalExpenses: number;
  expenses: ExpenseCategory[];
  stockValue: number;
  productProfits: ProductProfit[];
  estimatedCostItems: number;
  /** Custo das antecipações de cartão feitas no período (despesa financeira). */
  financialExpenses?: number;
}

/** Perda de estoque (vencimento, quebra, furto...) com o valor do prejuízo (quantidade × custo informado). */
export interface StockLoss {
  id: string;
  /** Dia da perda (yyyy-MM-dd). */
  date: string;
  createdAt: string;
  productId: string;
  productName: string;
  qty: number;
  unit: string;
  unitCost: number;
  totalCost: number;
  reason: 'vencimento' | 'quebra' | 'furto' | 'outros';
  notes?: string | null;
  lotNumber: string;
  createdBy: string;
  /** "desfeita" devolveu a quantidade ao estoque e não conta no resultado. */
  status: 'ativa' | 'desfeita';
  undoneAt?: string | null;
  undoneBy?: string | null;
}

export interface CreateStockLossRequest {
  productId: string;
  qty: number;
  /** Custo unitário da perda; vazio = custo médio atual do produto. */
  unitCost?: number | null;
  reason: string;
  notes?: string;
  /** Dia da perda (yyyy-MM-dd); vazio = hoje. */
  date?: string;
  /** Lote perdido (opcional); vazio = sai primeiro o pedido mais antigo. */
  stockBatchId?: string | null;
}

export interface LossReasonItem {
  reason: string;
  label: string;
  count: number;
  amount: number;
}

/** Um mês do balanço (mesmo cálculo do resultado do período). */
export interface MonthlyBalance {
  month: number;
  salesCount: number;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  operatingExpenses: number;
  payroll: number;
  losses: number;
  netResult: number;
  purchasesTotal: number;
  capitalExpenses: number;
  financialExpenses?: number;
}

/** Lucro de um lote: receita líquida do que saiu dele − custo do lote − perdas. */
export interface LotProfit {
  lotId: string;
  lotNumber: string;
  productId: string;
  productName: string;
  supplier: string;
  unit: string;
  entryDate: string;
  expiryDate: string;
  unitCost: number;
  qtyBought: number;
  qtySold: number;
  qtyLost: number;
  qtyRemaining: number;
  revenue: number;
  cost: number;
  lossCost: number;
  profit: number;
  marginPercent: number;
  stockValue: number;
}

/** Aporte de capital: dinheiro colocado na empresa (entra no caixa como valor positivo). */
export interface CapitalContribution {
  id: string;
  date: string;
  description: string;
  source: string;
  amount: number;
  createdBy: string;
}

/** Linha do extrato do caixa: amount positivo = entrou, negativo = saiu. */
export interface CashMovement {
  date: string;
  kind: 'aporte' | 'venda' | 'recebimento' | 'compra' | 'devolucao_compra' | 'devolucao_venda' | 'equipamento' | 'despesa';
  description: string;
  amount: number;
}

/** Saúde financeira pelo regime de caixa (só o dinheiro que realmente entrou ou saiu). */
export interface CashSummary {
  from: string;
  to: string;
  openingBalance: number;
  contributions: number;
  salesReceived: number;
  receivablesReceived: number;
  totalIn: number;
  purchasesPaid: number;
  equipmentPaid: number;
  expensesPaid: number;
  totalOut: number;
  closingBalance: number;
  currentBalance: number;
  toReceive: number;
  toPay: number;
  overduePayable: number;
  /** Parte do "a pagar" que é de compras (já saiu do caixa na entrada). */
  purchasesUnpaid: number;
  stockValue: number;
  monthlyPayroll: number;
  movements: CashMovement[];
}

/** Dinheiro de um mês (regime de caixa), separado pelo destino de cada saída. */
export interface MonthlyCash {
  month: number;
  /** Aportes, vendas recebidas, títulos recebidos e devoluções de fornecedor. */
  moneyIn: number;
  /** Compras de produtos (viram estoque). */
  stockOut: number;
  /** Investimentos na loja (montagem, móveis, máquinas). */
  investmentOut: number;
  /** Despesas do dia a dia pagas e dinheiro devolvido a clientes. */
  expensesOut: number;
  /** Entrou − saiu no mês. */
  balance: number;
  /** Saldo do caixa no último dia do mês. */
  closingBalance: number;
}

/** Movimento de dinheiro na gaveta fora das vendas. */
export interface CashRegisterMovement {
  id: string;
  createdAt: string;
  createdBy: string;
  /** sangria (sai) | reforco (entra) | recebimento_fiado (cliente pagou fiado em dinheiro, entra) */
  kind: 'sangria' | 'reforco' | 'recebimento_fiado';
  amount: number;
  reason: string;
}

export interface PaymentModeTotal {
  mode: string;
  count: number;
  total: number;
}

/** Turno aberto de um caixa, sem valores. */
export interface CashSessionBrief {
  sessionId: string;
  openedAt: string;
  openedBy: string;
  /** Foi o usuário logado que abriu: ele precisa fechar antes de sair do sistema. */
  openedByMe: boolean;
}

/** Caixa da loja (a gaveta): "Caixa 1", "Caixa 2"... e o turno aberto nele, se houver. */
export interface CashPoint {
  id: string;
  name: string;
  active: boolean;
  openSession: CashSessionBrief | null;
}

/**
 * Turno de um caixa. Esperado = troco inicial + vendas em dinheiro + fiado recebido em dinheiro + reforços − sangrias −
 * dinheiro devolvido a clientes. difference = contado − esperado (negativo = faltou).
 */
export interface CashRegister {
  id: string;
  cashRegisterId: string;
  cashRegisterName: string;
  status: 'aberto' | 'fechado';
  openedAt: string;
  openedBy: string;
  openingAmount: number;
  closedAt: string | null;
  closedBy: string | null;
  cashSales: number;
  clientCashPayments: number;
  reinforcements: number;
  withdrawals: number;
  cashRefunds: number;
  expectedCash: number;
  countedAmount: number | null;
  difference: number | null;
  notes: string | null;
  salesCount: number;
  salesTotal: number;
  salesByMode: PaymentModeTotal[];
  movements: CashRegisterMovement[];
}

/** O que um operador fez no dia, somando os caixas em que trabalhou. */
export interface OperatorDay {
  name: string;
  salesCount: number;
  salesTotal: number;
  cashSales: number;
  salesByMode: PaymentModeTotal[];
  clientCashPayments: number;
  reinforcements: number;
  withdrawals: number;
  cashRefunds: number;
}

/** Resumo do dia. isFullView = administrador (todos os caixas e operadores); senão, só o que o usuário fez. */
export interface CashDaySummary {
  date: string;
  isFullView: boolean;
  sessions: CashRegister[];
  operators: OperatorDay[];
}

/** A empresa desde o início: um caixa único e, separados, os produtos (giro) e o investimento na loja. */
export interface CapitalOverview {
  /** Primeiro movimento da empresa (yyyy-MM-dd). */
  since: string;
  /** Saldo do caixa hoje. */
  cash: number;
  toReceive: number;
  /** Tudo o que a loja ainda deve (despesas, investimentos e compras a prazo). */
  toPay: number;
  /** Parte de toPay que é de compras a prazo: já saiu do caixa na entrada. */
  purchasesUnpaid: number;
  contributions: number;
  /** Tudo o que foi comprado em produtos (com frete). */
  productPurchases: number;
  /** Vendas já sem descontos e taxas de cartão. */
  productSales: number;
  costOfGoodsSold: number;
  /** Vendas − custo do que foi vendido. */
  productProfit: number;
  stockValue: number;
  /** Despesas do dia a dia, folha, perdas e taxas de antecipação. */
  operatingCosts: number;
  /** Lucro da loja: lucro dos produtos − operatingCosts. */
  netProfit: number;
  /** Total investido na loja (montagem, móveis, máquinas). */
  investments: number;
}

export interface CancelSaleResult {
  sale: SaleHistory;
  /** Aviso quando algo não pôde ser desfeito (ex.: item antigo sem vínculo com o cadastro). */
  notice?: string | null;
}

export interface TenantBranch {
  id: string;
  name: string;
  location: string;
  cnpj: string;
  operatorsCount: number;
  active: boolean;
  type: 'matriz' | 'filial' | 'cd';
}

export interface ApiLog {
  id: string;
  timestamp: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  endpoint: string;
  statusCode: number;
  durationMs: number;
  requestPayload?: any;
  responsePayload?: any;
}

export interface Client {
  id: string;
  name: string;
  document: string;
  phone: string;
  email?: string;
  type: 'pf' | 'pj';
  fidelityPoints: number;
  creditLimit: number;
  /** Total comprado, calculado das vendas (já descontadas as devoluções). */
  totalSpent: number;
  favoriteCuts: string;
  notes?: string;
  /** Do total comprado, quanto já foi pago. */
  totalPaid?: number;
  /** Saldo em aberto (títulos a receber ainda não pagos): é o crédito já usado. */
  openBalance?: number;
  purchaseCount?: number;
  firstPurchase?: string | null;
  lastPurchase?: string | null;
  averageTicket?: number;
  /** Intervalo médio, em dias, entre compras; vazio com menos de 2 compras. */
  frequencyDays?: number | null;
  /** Limite menos o saldo em aberto (0 quando o limite não foi definido). */
  creditAvailable?: number;
  creditExceeded?: boolean;
}

export interface ClientPurchaseItem {
  name: string;
  qty: number;
  unit: string;
  subtotal: number;
  returnedQty: number;
}

/** Compra do cliente em qualquer forma de pagamento. */
export interface ClientPurchase {
  saleId: string;
  receiptNumber: string;
  timestamp: string;
  total: number;
  returnedAmount: number;
  paymentMode: string;
  status: 'concluida' | 'cancelada';
  /** Quanto desta compra o cliente ainda deve. */
  openAmount: number;
  items: ClientPurchaseItem[];
}

export interface ClientTopItem {
  name: string;
  unit: string;
  qty: number;
}

export interface ClientHistory {
  client: Client;
  purchases: ClientPurchase[];
  topProducts: ClientTopItem[];
  topKits: ClientTopItem[];
  /** Pagamentos recebidos do cliente (mesmo dia e mesma forma ficam juntos). */
  payments?: ClientPayment[];
}

export interface ClientPayment {
  date: string;
  amount: number;
  method: string;
}

export interface ClientPaymentResult {
  amountApplied: number;
  remainingDebt: number;
  settledTitles: number;
  client: Client;
}

export interface CardSettlementTitle {
  id: string;
  acquirer: string;
  cardBrand: string;
  saleDate: string;
  settlementDate: string;
  grossAmount: number;
  mdrFeeAmount: number;
  netAmount: number;
  status: 'a_liquidar' | 'liquidado' | 'antecipado';
  anticipatedFee?: number;
}

export interface CompanyTenant {
  id: string;
  corporateName: string; // Razão Social
  tradeName: string; // Nome Fantasia
  document: string; // CNPJ / CPF
  ownerId: string; // vincula ao Administrator dono desta empresa
  ownerName: string; // Responsável / Administrador (denormalizado para exibição)
  phone: string;
  segment: string;
  city: string;
  state: string;
  createdAt: string;
  active: boolean;
  branchesCount: number;
  plan: 'free_trial' | 'pro' | 'enterprise';
}

/**
 * Dono/administrador do grupo. Um Administrator pode ter N empresas
 * (CompanyTenant.ownerId); toda empresa precisa de exatamente um dono.
 */
export interface Administrator {
  id: string;
  name: string;
  email: string;
  password?: string;
  createdAt: string;
}

export interface AuthSession {
  user: {
    id: string;
    name: string;
    email: string;
    role: 'admin' | 'gerente' | 'operador';
    employeeId?: string;
    /** Permissões do usuário (dono: todas). Use AppStateService.can(). */
    permissions: string[];
  };
  company: CompanyTenant;
  token: string;
  loggedInAt: string;
}

export interface Employee {
  id: string;
  companyId: string;
  name: string;
  email: string;
  password?: string;
  role: 'admin' | 'gerente' | 'operador';
  active: boolean;
  createdAt: string;
  /** Salário mensal — somado automaticamente ao lucro de cada mês (Financeiro > Resultado e Mês a mês). */
  salary: number;
  /** Permissões granulares do funcionário (ver PERMISSION). Só o dono as define. */
  permissions: string[];
  /** Admissão (yyyy-MM-dd): o salário entra no resultado a partir deste mês. */
  hiredAt?: string | null;
  /** Saída (yyyy-MM-dd): o salário entra até este mês. Vazio = ainda trabalha. Independe do acesso (active). */
  terminatedAt?: string | null;
}

/** Funcionário empregado na data (entre admissão e saída), tenha ou não acesso ao sistema. */
export function isEmployedOn(employee: Employee, isoDate: string): boolean {
  return (!employee.hiredAt || employee.hiredAt <= isoDate) && (!employee.terminatedAt || employee.terminatedAt >= isoDate);
}

/** Permissão configurável por funcionário, vinda do catálogo da API. */
export interface PermissionInfo {
  key: string;
  label: string;
  description: string;
  /** Tela/módulo a que a permissão pertence (agrupa a lista no cadastro de funcionários). */
  group: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: 'admin' | 'gerente' | 'operador';
  companyId: string;
  action: 'criou' | 'editou' | 'excluiu' | 'vendeu' | 'baixou' | 'recebeu' | 'antecipou' | 'liquidou';
  entityType: string;
  entityLabel: string;
  details?: string;
}

export interface SaleRecord {
  id: string;
  saleId: string;
  timestamp: string;
  total: number;
  netAmount: number;
  feeAmount: number;
  paymentMode: string;
  clientName?: string;
  soldBy: string;
}

/** Arquivo enviado ao storage (Cloudflare R2) via POST /arquivos. `url` é a URL pública para gravar em imageUrl etc. */
export interface UploadedFile {
  key: string;
  url: string;
  contentType: string;
  size: number;
}

/** Valores definitivos de uma venda do PDV, calculados pelo servidor (a tela só simula antes de finalizar). */
export interface PosSaleResult {
  saleId: string;
  receiptNumber: string;
  total: number;
  netAmount: number;
  feeAmount: number;
  discountAmount: number;
  installments: number;
}

// ---------------------------------------------------------------------------
// Painel (dashboard): indicadores calculados no servidor a partir de dados reais.
// ---------------------------------------------------------------------------

export interface DashPeriodRevenue {
  from: string;
  to: string;
  revenue: number;
  previousRevenue: number;
  /** Variação % sobre o período anterior; nulo quando não há base de comparação. */
  changePercent: number | null;
  salesCount: number;
  previousSalesCount: number;
}

export interface DashGoal {
  target: number;
  realized: number;
  remaining: number;
  percentAchieved: number;
  /** Estimativa de fechamento do mês no ritmo atual (projeção, não valor realizado). */
  projection: number;
  daysElapsed: number;
  daysInMonth: number;
}

export interface DashRankedItem {
  name: string;
  unit: string;
  qty: number;
  revenue: number;
}

export interface DashMonthPoint {
  month: number;
  netRevenue: number;
  netResult: number;
}

export interface DashStockAlertItem {
  productId: string;
  name: string;
  unit: string;
  stock: number;
  minStock: number;
  daysRemaining: number;
  qty: number;
}

export interface DashTurnoverItem {
  name: string;
  unit: string;
  soldLast30Days: number;
  stock: number;
}

export interface DashKitRow {
  id: string;
  name: string;
  costPrice: number;
  suggestedPrice: number;
  marginPercent: number;
  minMarginPercent: number;
  isBelowMinMargin: boolean;
  priceIncreaseNeeded: number;
  totalWeightKg: number;
  available: number;
  stockStatus: string;
}

export interface DashKitRank {
  name: string;
  qty: number;
  revenue: number;
  profit: number;
}

export interface Dashboard {
  reference: string;
  commercial: {
    day: DashPeriodRevenue;
    week: DashPeriodRevenue;
    month: DashPeriodRevenue;
    goal: DashGoal;
    kitsSold: number;
    averageTicket: number;
    previousAverageTicket: number;
    topProducts: DashRankedItem[];
    topKits: DashRankedItem[];
    byCategory: { category: string; revenue: number }[];
  };
  financial: {
    from: string;
    to: string;
    revenue: number;
    costOfGoodsSold: number;
    grossProfit: number;
    grossMarginPercent: number;
    totalExpenses: number;
    netResult: number;
    cashBalance: number;
    payablesOpen: number;
    payablesOverdue: number;
    /** Parte de payablesOpen que é de compras a prazo (já saiu do caixa na entrada). */
    payablesPurchases: number;
    receivablesOpen: number;
    evolution: DashMonthPoint[];
  };
  stock: {
    lowStockCount: number;
    lowStock: DashStockAlertItem[];
    outOfStockCount: number;
    outOfStock: DashStockAlertItem[];
    nearExpiryCount: number;
    nearExpiry: DashStockAlertItem[];
    expiredCount: number;
    expired: DashStockAlertItem[];
    stockValue: number;
    topTurnover: DashTurnoverItem[];
    stagnantCount: number;
    stagnant: DashTurnoverItem[];
  };
  kits: {
    kits: DashKitRow[];
    belowMarginCount: number;
    bestSeller: DashKitRank | null;
    mostProfitable: DashKitRank | null;
    costDrivers: { product: string; amount: number; sharePercent: number }[];
  };
}
