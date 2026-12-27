import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { Observable, catchError, map, of, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  AccountsPayableTitle,
  AccountsReceivableTitle,
  AuditLogEntry,
  AuthSession,
  BarbecueKit,
  CancelSaleResult,
  CapitalContribution,
  CashSummary,
  CreateStockLossRequest,
  LotProfit,
  MonthlyBalance,
  MonthlyCash,
  CapitalOverview,
  CashDaySummary,
  CashPoint,
  CashRegister,
  FinancialSummary,
  CardSettlementTitle,
  Dashboard,
  ClientHistory,
  ClientPaymentResult,
  Client,
  CompanyTenant,
  Employee,
  GlobalAlertSetting,
  KitCostHistoryEntry,
  PaymentFeeSetting,
  PermissionInfo,
  PosSaleResult,
  ProductCategory,
  ProductCostHistoryEntry,
  ProductItem,
  PurchaseEntry,
  SavePurchasePayload,
  SaleHistory,
  SaleRecord,
  StockBatch,
  StockLoss,
  StockMovement,
  TenantBranch,
  UploadedFile,
} from '../models/models';
import { TokenStorageService } from './token-storage';

/** Dados cadastrais editáveis de uma empresa. */
export interface CompanyDataInput {
  corporateName: string;
  tradeName: string;
  document: string;
  phone: string;
  segment: string;
  city: string;
  state: string;
}

const BASE = environment.apiUrl;

/** A API recusou a operação por regra de negócio (400, 403, 404 ou 409): vira null. Qualquer outro erro (rede, 5xx) segue como erro. */
const refusalToNull = (err: HttpErrorResponse) =>
  [400, 403, 404, 409].includes(err.status) ? of(null) : throwError(() => err);

/**
 * Cliente HTTP da GC Stock API. Substitui o antigo MockDataService (localStorage) mantendo,
 * onde possível, os mesmos nomes/formas de método — a diferença é que cada chamada agora
 * retorna um Observable (requisição de rede real) em vez de um valor síncrono.
 */
@Service()
export class ApiDataService {
  private readonly http = inject(HttpClient);
  private readonly tokenStorage = inject(TokenStorageService);

  // ---------------------------------------------------------------------
  // Auth & Tenants
  // ---------------------------------------------------------------------

  registerCompany(data: {
    corporateName: string;
    tradeName: string;
    document: string;
    ownerName: string;
    email: string;
    password?: string;
    phone: string;
    segment: string;
    city: string;
    state: string;
    employees?: { name: string; email: string; password?: string; role: Employee['role'] }[];
  }): Observable<AuthSession> {
    return this.http.post<AuthSession>(`${BASE}/auth/register-company`, data);
  }

  /** Credenciais inválidas (401/400) viram `null`; qualquer outro erro (rede, servidor fora do ar) é propagado. */
  login(email: string, password?: string): Observable<AuthSession | null> {
    return this.http.post<AuthSession>(`${BASE}/auth/login`, { email, password }).pipe(
      catchError((err: HttpErrorResponse) => {
        if (err.status === 401 || err.status === 400) return of(null);
        return throwError(() => err);
      }),
    );
  }

  /** Reidrata a sessão a partir do token salvo (chamado no boot do app). */
  getCurrentSession(): Observable<AuthSession> {
    return this.http
      .get<AuthSession>(`${BASE}/auth/me`)
      .pipe(map((session) => ({ ...session, token: this.tokenStorage.getToken() ?? session.token })));
  }

  /** Emite um novo token para a sessão atual (aviso de inatividade "você está online?"). */
  renewToken(): Observable<AuthSession | null> {
    return this.http.post<AuthSession>(`${BASE}/auth/renew`, {}).pipe(
      catchError((err: HttpErrorResponse) => (err.status === 401 ? of(null) : throwError(() => err))),
    );
  }

  logout(): Observable<void> {
    return this.http.post<void>(`${BASE}/auth/logout`, {}).pipe(catchError(() => of(undefined)));
  }

  /** Empresas do grupo do dono. Com `includeInactive`, traz também as desativadas (só o dono recebe). */
  getMyCompanies(includeInactive = false): Observable<CompanyTenant[]> {
    return this.http.get<CompanyTenant[]>(`${BASE}/tenants/my-companies`, {
      params: includeInactive ? { incluirInativas: 'true' } : {},
    });
  }

  /** Dono altera os dados cadastrais de qualquer empresa do grupo. */
  updateCompany(companyId: string, data: CompanyDataInput): Observable<CompanyTenant> {
    return this.http.put<CompanyTenant>(`${BASE}/tenants/${companyId}`, data);
  }

  /** "Excluir" empresa: desativa (os dados ficam guardados e o dono pode reativar). Só o dono. */
  deactivateCompany(companyId: string): Observable<CompanyTenant> {
    return this.http.delete<CompanyTenant>(`${BASE}/tenants/${companyId}`);
  }

  reactivateCompany(companyId: string): Observable<CompanyTenant> {
    return this.http.post<CompanyTenant>(`${BASE}/tenants/${companyId}/reativar`, {});
  }

  switchCompany(companyId: string): Observable<AuthSession | null> {
    // null = a API recusou a troca (não é dono, empresa de outro grupo); falha de rede ou erro de servidor chega como erro, com mensagem.
    return this.http
      .post<AuthSession>(`${BASE}/tenants/switch`, { companyId })
      .pipe(catchError(refusalToNull));
  }

  /** Altera os dados cadastrais da empresa ativa (dono ou perfil Administrador; a API responde 403 para os demais). */
  updateCurrentCompany(data: CompanyDataInput): Observable<CompanyTenant> {
    return this.http.put<CompanyTenant>(`${BASE}/tenants/current`, data);
  }

  getBranches(): Observable<TenantBranch[]> {
    return this.http.get<TenantBranch[]>(`${BASE}/tenants/filiais`);
  }

  // ---------------------------------------------------------------------
  // Funcionários
  // ---------------------------------------------------------------------

  getEmployees(): Observable<Employee[]> {
    return this.http.get<Employee[]>(`${BASE}/funcionarios`);
  }

  saveEmployee(employee: Partial<Employee> & { name: string; email: string }): Observable<Employee> {
    return employee.id
      ? this.http.put<Employee>(`${BASE}/funcionarios/${employee.id}`, employee)
      : this.http.post<Employee>(`${BASE}/funcionarios`, employee);
  }

  deleteEmployee(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/funcionarios/${id}`);
  }

  transferEmployee(employeeId: string, targetCompanyId: string): Observable<Employee | null> {
    return this.http
      .post<Employee>(`${BASE}/funcionarios/${employeeId}/transferir`, { targetCompanyId })
      .pipe(catchError(refusalToNull));
  }

  /** Catálogo de permissões que podem ser atribuídas a funcionários. */
  getPermissions(): Observable<PermissionInfo[]> {
    return this.http.get<PermissionInfo[]>(`${BASE}/permissoes`);
  }

  // ---------------------------------------------------------------------
  // Arquivos (Cloudflare R2)
  // ---------------------------------------------------------------------

  /** Envia um arquivo ao storage pela API e devolve a URL pública. `folder` agrupa por tipo (ex.: "produtos", "kits"). */
  uploadFile(file: File, folder: string): Observable<UploadedFile> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http.post<UploadedFile>(`${BASE}/arquivos`, body, { params: { pasta: folder } });
  }

  // ---------------------------------------------------------------------
  // Produtos & Kits
  // ---------------------------------------------------------------------

  getProducts(): Observable<ProductItem[]> {
    return this.http.get<ProductItem[]>(`${BASE}/produtos`);
  }

  /** Histórico de custo médio do produto, do mais recente para o mais antigo. */
  getProductCostHistory(productId: string): Observable<ProductCostHistoryEntry[]> {
    return this.http.get<ProductCostHistoryEntry[]>(`${BASE}/produtos/${productId}/historico-custo`);
  }

  /** expectedStock: saldo que a tela mostrava ao abrir a edição (a API recusa o ajuste se ele mudou). */
  saveProduct(product: Partial<ProductItem> & { expectedStock?: number }): Observable<ProductItem> {
    return product.id
      ? this.http.put<ProductItem>(`${BASE}/produtos/${product.id}`, product)
      : this.http.post<ProductItem>(`${BASE}/produtos`, product);
  }

  deleteProduct(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/produtos/${id}`);
  }

  getCategories(): Observable<ProductCategory[]> {
    return this.http.get<ProductCategory[]>(`${BASE}/categorias-produto`);
  }

  createCategory(category: { name: string; icon?: string }): Observable<ProductCategory> {
    return this.http.post<ProductCategory>(`${BASE}/categorias-produto`, category);
  }

  /** Renomear também atualiza a categoria dos produtos que usavam o nome antigo (feito no backend). */
  updateCategory(id: string, category: { name: string; icon?: string }): Observable<ProductCategory> {
    return this.http.put<ProductCategory>(`${BASE}/categorias-produto/${id}`, category);
  }

  reorderCategories(ids: string[]): Observable<ProductCategory[]> {
    return this.http.put<ProductCategory[]>(`${BASE}/categorias-produto/ordem`, { ids });
  }

  deleteCategory(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/categorias-produto/${id}`);
  }

  getKits(): Observable<BarbecueKit[]> {
    return this.http.get<BarbecueKit[]>(`${BASE}/kits-churrasco`);
  }

  /** Histórico de custo e margem do kit, do mais recente para o mais antigo. */
  getKitCostHistory(kitId: string): Observable<KitCostHistoryEntry[]> {
    return this.http.get<KitCostHistoryEntry[]>(`${BASE}/kits-churrasco/${kitId}/historico-custo`);
  }

  saveKit(kit: Partial<BarbecueKit>): Observable<BarbecueKit> {
    return kit.id
      ? this.http.put<BarbecueKit>(`${BASE}/kits-churrasco/${kit.id}`, kit)
      : this.http.post<BarbecueKit>(`${BASE}/kits-churrasco`, kit);
  }

  deleteKit(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/kits-churrasco/${id}`);
  }

  // ---------------------------------------------------------------------
  // Estoque
  // ---------------------------------------------------------------------

  /** Caixa da empresa no período (yyyy-MM-dd): saldo, entradas, saídas e extrato. */
  getCash(from: string, to: string): Observable<CashSummary> {
    return this.http.get<CashSummary>(`${BASE}/financeiro/caixa?de=${from}&ate=${to}`);
  }

  getContributions(): Observable<CapitalContribution[]> {
    return this.http.get<CapitalContribution[]>(`${BASE}/financeiro/aportes`);
  }

  addContribution(request: { description: string; source?: string; amount: number; date?: string }): Observable<CapitalContribution> {
    return this.http.post<CapitalContribution>(`${BASE}/financeiro/aportes`, request);
  }

  deleteContribution(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/financeiro/aportes/${id}`);
  }

  /** Balanço mês a mês de um ano. */
  getMonthlyBalance(year: number): Observable<MonthlyBalance[]> {
    return this.http.get<MonthlyBalance[]>(`${BASE}/financeiro/balanco-mensal?ano=${year}`);
  }

  /** Dinheiro mês a mês de um ano (entrou e para onde saiu). */
  getMonthlyCash(year: number): Observable<MonthlyCash[]> {
    return this.http.get<MonthlyCash[]>(`${BASE}/financeiro/caixa/mensal?ano=${year}`);
  }

  /** Para onde foi o capital aplicado na loja (foto de hoje). */
  getCapitalOverview(): Observable<CapitalOverview> {
    return this.http.get<CapitalOverview>(`${BASE}/financeiro/caixa/capital`);
  }

  // ---- Caixa do dia (gavetas do balcão)

  /** Caixas da empresa e o turno aberto em cada um (a API cria o "Caixa 1" na primeira vez). */
  getCashPoints(): Observable<CashPoint[]> {
    return this.http.get<CashPoint[]>(`${BASE}/caixa-dia/caixas`);
  }

  createCashPoint(name: string): Observable<CashPoint> {
    return this.http.post<CashPoint>(`${BASE}/caixa-dia/caixas`, { name });
  }

  updateCashPoint(id: string, name: string, active: boolean): Observable<CashPoint> {
    return this.http.put<CashPoint>(`${BASE}/caixa-dia/caixas/${id}`, { name, active });
  }

  openCashRegister(cashPointId: string, openingAmount: number, notes?: string): Observable<CashRegister> {
    return this.http.post<CashRegister>(`${BASE}/caixa-dia/caixas/${cashPointId}/abrir`, { openingAmount, notes });
  }

  getCashSession(sessionId: string): Observable<CashRegister> {
    return this.http.get<CashRegister>(`${BASE}/caixa-dia/sessoes/${sessionId}`);
  }

  addCashRegisterMovement(sessionId: string, kind: 'sangria' | 'reforco', amount: number, reason?: string): Observable<CashRegister> {
    return this.http.post<CashRegister>(`${BASE}/caixa-dia/sessoes/${sessionId}/movimentos`, { kind, amount, reason });
  }

  closeCashRegister(sessionId: string, countedAmount: number, notes?: string): Observable<CashRegister> {
    return this.http.post<CashRegister>(`${BASE}/caixa-dia/sessoes/${sessionId}/fechar`, { countedAmount, notes });
  }

  /** Resumo do dia (yyyy-MM-dd): administrador vê todos os caixas e operadores; os demais, o que fizeram. */
  getCashDaySummary(date: string): Observable<CashDaySummary> {
    return this.http.get<CashDaySummary>(`${BASE}/caixa-dia/resumo?data=${date}`);
  }

  /** Turnos no período (yyyy-MM-dd), mais recentes primeiro. */
  getCashRegisterHistory(from: string, to: string): Observable<CashRegister[]> {
    return this.http.get<CashRegister[]>(`${BASE}/caixa-dia/historico?de=${from}&ate=${to}`);
  }

  /** Lucro por lote no período (yyyy-MM-dd). */
  getLotProfits(from: string, to: string): Observable<LotProfit[]> {
    return this.http.get<LotProfit[]>(`${BASE}/financeiro/lucro-por-lote?de=${from}&ate=${to}`);
  }

  /** Perdas de estoque lançadas (inclui as desfeitas). */
  getLosses(): Observable<StockLoss[]> {
    return this.http.get<StockLoss[]>(`${BASE}/estoque/perdas`);
  }

  /** Registra uma perda: abate do estoque e grava o prejuízo (quantidade × custo informado). */
  createLoss(request: CreateStockLossRequest): Observable<StockLoss> {
    return this.http.post<StockLoss>(`${BASE}/estoque/perdas`, request);
  }

  /** Desfaz uma perda lançada por engano (devolve a quantidade ao estoque). */
  undoLoss(id: string): Observable<StockLoss> {
    return this.http.delete<StockLoss>(`${BASE}/estoque/perdas/${id}`);
  }

  getBatches(): Observable<StockBatch[]> {
    return this.http.get<StockBatch[]>(`${BASE}/estoque/lotes`);
  }

  getMovements(): Observable<StockMovement[]> {
    return this.http.get<StockMovement[]>(`${BASE}/estoque/movimentacoes`);
  }

  // ---------------------------------------------------------------------
  // Compras
  // ---------------------------------------------------------------------

  getPurchases(): Observable<PurchaseEntry[]> {
    return this.http.get<PurchaseEntry[]>(`${BASE}/compras`);
  }

  savePurchase(purchase: SavePurchasePayload): Observable<PurchaseEntry> {
    return this.http.post<PurchaseEntry>(`${BASE}/compras/entrada`, purchase);
  }

  /** Cancela a compra (nunca apaga): estorna estoque e custo por movimentações inversas; 409 se parte já foi vendida/perdida. */
  cancelPurchase(id: string, reason: string): Observable<PurchaseEntry> {
    return this.http.post<PurchaseEntry>(`${BASE}/compras/${id}/cancelar`, { reason });
  }

  /** Registra dinheiro devolvido pelo fornecedor por uma compra paga e cancelada. */
  registerPurchaseRefund(
    id: string,
    refund: { amount: number; date: string | null; notes: string | null },
  ): Observable<PurchaseEntry> {
    return this.http.post<PurchaseEntry>(`${BASE}/compras/${id}/devolucoes`, refund);
  }

  updatePurchase(id: string, purchase: SavePurchasePayload): Observable<PurchaseEntry> {
    return this.http.put<PurchaseEntry>(`${BASE}/compras/${id}`, purchase);
  }

  // ---------------------------------------------------------------------
  // Financeiro
  // ---------------------------------------------------------------------

  getPayables(): Observable<AccountsPayableTitle[]> {
    return this.http.get<AccountsPayableTitle[]>(`${BASE}/financeiro/contas-a-pagar`);
  }

  addPayable(item: Partial<AccountsPayableTitle>): Observable<AccountsPayableTitle> {
    return this.http.post<AccountsPayableTitle>(`${BASE}/financeiro/contas-a-pagar`, item);
  }

  /** Corrige uma despesa/equipamento lançado (descrição, fornecedor, valor, vencimento, categoria). */
  updatePayable(
    id: string,
    changes: {
      supplier?: string;
      description?: string;
      amount?: number;
      dueDate?: string;
      issueDate?: string;
      category?: 'equipamento' | 'outros';
      /** Só para conta já paga: corrige a data em que foi paga. */
      paidDate?: string;
    },
  ): Observable<AccountsPayableTitle> {
    return this.http.put<AccountsPayableTitle>(`${BASE}/financeiro/contas-a-pagar/${id}`, changes);
  }

  /** Corrige um título a receber em aberto (título de venda só muda o vencimento). */
  updateReceivable(
    id: string,
    changes: { clientOrOrigin?: string; subCategory?: string; grossAmount?: number; dueDate?: string },
  ): Observable<AccountsReceivableTitle> {
    return this.http.put<AccountsReceivableTitle>(`${BASE}/financeiro/clientes-a-receber/${id}`, changes);
  }

  deleteReceivable(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/financeiro/clientes-a-receber/${id}`);
  }

  updateContribution(id: string, request: { description: string; source?: string; amount: number; date?: string }): Observable<CapitalContribution> {
    return this.http.put<CapitalContribution>(`${BASE}/financeiro/aportes/${id}`, request);
  }

  /** Apaga uma despesa/equipamento lançado por engano (compras de mercadoria não). */
  deletePayable(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/financeiro/contas-a-pagar/${id}`);
  }

  /** Reclassifica um lançamento: 'equipamento' (fora do resultado) ou 'outros' (despesa geral). */
  changePayableCategory(id: string, category: 'equipamento' | 'outros'): Observable<AccountsPayableTitle> {
    return this.http.put<AccountsPayableTitle>(`${BASE}/financeiro/contas-a-pagar/${id}/categoria`, { category });
  }

  settlePayable(id: string, bankAccount: string, paymentMode: string): Observable<AccountsPayableTitle> {
    return this.http
      .post<AccountsPayableTitle>(`${BASE}/financeiro/contas-a-pagar/${id}/baixar`, { bankAccount, paymentMode });
  }

  getReceivables(): Observable<AccountsReceivableTitle[]> {
    return this.http.get<AccountsReceivableTitle[]>(`${BASE}/financeiro/clientes-a-receber`);
  }

  addReceivable(item: Partial<AccountsReceivableTitle>): Observable<AccountsReceivableTitle> {
    return this.http.post<AccountsReceivableTitle>(`${BASE}/financeiro/clientes-a-receber`, item);
  }

  settleReceivable(id: string): Observable<AccountsReceivableTitle> {
    return this.http
      .post<AccountsReceivableTitle>(`${BASE}/financeiro/clientes-a-receber/${id}/liquidar`, {});
  }

  getCardSettlements(): Observable<CardSettlementTitle[]> {
    return this.http.get<CardSettlementTitle[]>(`${BASE}/financeiro/liquidacoes-cartao`);
  }

  anticipateCardTitle(id: string): Observable<void> {
    return this.http.post<void>(`${BASE}/financeiro/liquidacoes-cartao/${id}/antecipar`, {});
  }

  /** Situação financeira do período (entradas, vendas, custo, lucro, despesas). Sem datas: mês atual. */
  getFinancialSummary(from?: string, to?: string): Observable<FinancialSummary> {
    const params: Record<string, string> = {};
    if (from) params['de'] = from;
    if (to) params['ate'] = to;
    return this.http.get<FinancialSummary>(`${BASE}/financeiro/resultado`, { params });
  }

  /** Histórico de vendas do PDV com itens e preços (inclui canceladas). Sem datas: as 1000 mais recentes. */
  getSalesHistory(from?: string, to?: string): Observable<SaleHistory[]> {
    const params: Record<string, string> = {};
    if (from) params['de'] = from;
    if (to) params['ate'] = to;
    return this.http.get<SaleHistory[]>(`${BASE}/vendas`, { params });
  }

  /** Cancela (estorna) uma venda: devolve o estoque e remove o título a receber. */
  cancelSale(saleId: string, reason: string): Observable<CancelSaleResult> {
    return this.http.post<CancelSaleResult>(`${BASE}/vendas/${saleId}/cancelar`, { reason });
  }

  /** Devolução parcial: o que está apto volta ao estoque, o resto vira perda; o financeiro é abatido. */
  returnSaleItems(
    saleId: string,
    body: { reason: string; lines: { saleItemId: string; qty: number; restock: boolean }[]; refundAmount?: number },
  ): Observable<SaleHistory> {
    return this.http.post<SaleHistory>(`${BASE}/vendas/${saleId}/devolucao`, body);
  }

  getSales(): Observable<SaleRecord[]> {
    return this.http.get<SaleRecord[]>(`${BASE}/financeiro/vendas`);
  }

  // ---------------------------------------------------------------------
  // Configurações
  // ---------------------------------------------------------------------

  getFees(): Observable<PaymentFeeSetting[]> {
    return this.http.get<PaymentFeeSetting[]>(`${BASE}/configuracoes/taxas`);
  }

  updateFee(id: string, feePercent: number, active: boolean): Observable<PaymentFeeSetting> {
    return this.http.patch<PaymentFeeSetting>(`${BASE}/configuracoes/taxas/${id}`, { feePercent, active });
  }

  saveFee(fee: Partial<PaymentFeeSetting> & { id: string }): Observable<PaymentFeeSetting> {
    return this.http.patch<PaymentFeeSetting>(`${BASE}/configuracoes/taxas/${fee.id}`, fee);
  }

  deleteFee(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/configuracoes/taxas/${id}`);
  }

  addFee(fee: Omit<PaymentFeeSetting, 'id'>): Observable<PaymentFeeSetting> {
    return this.http.post<PaymentFeeSetting>(`${BASE}/configuracoes/taxas`, fee);
  }

  /** Salva a ordem das taxas; o backend devolve a lista já ordenada. */
  reorderFees(ids: string[]): Observable<PaymentFeeSetting[]> {
    return this.http.put<PaymentFeeSetting[]>(`${BASE}/configuracoes/taxas/ordem`, { ids });
  }

  getAlertConfig(): Observable<GlobalAlertSetting> {
    return this.http.get<GlobalAlertSetting>(`${BASE}/configuracoes/alertas-sanitarios`);
  }

  updateAlertConfig(config: GlobalAlertSetting): Observable<void> {
    return this.http.put<void>(`${BASE}/configuracoes/alertas-sanitarios`, config);
  }

  // ---------------------------------------------------------------------
  // PDV
  // ---------------------------------------------------------------------

  processPosSale(sale: {
    total: number;
    paymentMode: string;
    cardFlag?: string;
    clientId?: string;
    clientName?: string;
    dueDate?: string;
    feeAmount: number;
    netAmount: number;
    /** Desconto em R$ e forma de pagamento escolhida: o servidor calcula taxa, total e líquido a partir deles. */
    discount: number;
    paymentOptionId?: string;
    passFeeToCustomer: boolean;
    installments: number;
    items: { name: string; qty: number; unit: string; price: number; productId?: string; kitId?: string; stockBatchId?: string }[];
  }): Observable<PosSaleResult> {
    return this.http.post<PosSaleResult>(`${BASE}/pdv/finalizar-venda`, sale);
  }

  // ---------------------------------------------------------------------
  // Clientes
  // ---------------------------------------------------------------------

  /** Histórico completo do cliente: todas as compras, indicadores e o que mais compra. */
  getClientHistory(id: string): Observable<ClientHistory> {
    return this.http.get<ClientHistory>(`${BASE}/clientes/${id}/historico`);
  }

  /** Pagamento do cliente: abate a dívida a partir da parcela mais antiga, na data informada. */
  registerClientPayment(
    id: string,
    data: { amount: number; paymentDate: string; method: string },
  ): Observable<ClientPaymentResult> {
    return this.http.post<ClientPaymentResult>(`${BASE}/clientes/${id}/pagamentos`, data);
  }

  /** Indicadores do painel (comercial, financeiro, estoque e kits), de dados reais. */
  getDashboard(reference?: string): Observable<Dashboard> {
    return this.http.get<Dashboard>(`${BASE}/dashboard`, { params: reference ? { referencia: reference } : {} });
  }

  getClients(): Observable<Client[]> {
    return this.http.get<Client[]>(`${BASE}/clientes`);
  }

  deleteClient(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/clientes/${id}`);
  }

  saveClient(client: Partial<Client>): Observable<Client> {
    return client.id
      ? this.http.put<Client>(`${BASE}/clientes/${client.id}`, client)
      : this.http.post<Client>(`${BASE}/clientes`, client);
  }

  // ---------------------------------------------------------------------
  // Auditoria
  // ---------------------------------------------------------------------

  getAuditLog(): Observable<AuditLogEntry[]> {
    return this.http.get<AuditLogEntry[]>(`${BASE}/auditoria`);
  }
}
