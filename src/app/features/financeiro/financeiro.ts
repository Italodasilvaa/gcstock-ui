import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiDataService } from '../../core/services/api-data';
import { ConfirmService } from '../../core/services/confirm.service';
import { AppStateService } from '../../core/services/app-state';
import { PERMISSION } from '../../core/models/permissions';
import {
  AccountsPayableTitle,
  AccountsReceivableTitle,
  CardSettlementTitle,
  FinancialSummary,
  LotProfit,
  MonthlyBalance,
  MonthlyCash,
} from '../../core/models/models';
import { DateRange, emptyDateRange, isDateRangeActive, isWithinDateRange, todayLocalIso } from '../../core/utils/date-range';
import { DateRangeFilter } from '../../shared/date-range-filter/date-range-filter';
import { formatQuantity } from '../../core/utils/format-quantity';
import { createPager } from '../../shared/pagination/pager';
import { Paginator } from '../../shared/pagination/paginator';

type FinanceiroTab = 'resultado' | 'mensal' | 'pagar' | 'receber' | 'cartoes' | 'lotes';

/** Abas do Financeiro, na ordem em que aparecem: primeiro as que respondem "deu lucro?", depois as do dia a dia. */
const TABS: { id: FinanceiroTab; icon: string; label: string }[] = [
  { id: 'resultado', icon: 'monitoring', label: 'Resultado' },
  { id: 'mensal', icon: 'calendar_month', label: 'Mês a mês' },
  { id: 'pagar', icon: 'trending_down', label: 'Contas a Pagar' },
  { id: 'receber', icon: 'trending_up', label: 'Contas a Receber' },
  { id: 'cartoes', icon: 'credit_card', label: 'Cartões' },
  { id: 'lotes', icon: 'inventory_2', label: 'Lucro por Lote' },
];

/** Uma linha do "Mês a mês": o lucro do mês (competência) e o dinheiro do mês (caixa). */
interface YearRow {
  month: number;
  /** Vendas já sem descontos e taxas de cartão. */
  sales: number;
  /** Tudo o que sai das vendas para chegar ao lucro: custo dos produtos vendidos, despesas, folha, perdas e taxas. */
  costs: number;
  profit: number;
  moneyIn: number;
  stockOut: number;
  investmentOut: number;
  expensesOut: number;
  cashBalance: number;
  /** Mês sem nenhum movimento: aparece apagado. */
  empty: boolean;
  /** Detalhe dos custos, para o tooltip. */
  costsDetail: string;
}

/** Primeiro e último dia do mês atual (data local), no formato yyyy-MM-dd. */
function currentMonthRange(): DateRange {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return { from: `${now.getFullYear()}-${month}-01`, to: `${now.getFullYear()}-${month}-${String(lastDay).padStart(2, '0')}` };
}

interface PayableFormModel {
  supplier: string;
  description: string;
  nfeReference: string;
  dueDate: string;
  amount: number;
  paymentMethod: string;
  origin: string;
  category: 'outros' | 'equipamento';
  /** Só ao editar uma conta já paga: data do pagamento. */
  paidDate: string;
}

interface ReceivableFormModel {
  clientOrOrigin: string;
  subCategory: string;
  reference: string;
  dueDate: string;
  grossAmount: number;
  feeRetention: number;
  type: AccountsReceivableTitle['type'];
  paymentModeDesc: string;
}

function emptyPayableForm(): PayableFormModel {
  return {
    supplier: '',
    description: '',
    nfeReference: '',
    dueDate: todayLocalIso(),
    amount: 0,
    paymentMethod: 'Boleto Bancário',
    origin: 'Despesa Manual',
    category: 'outros',
    paidDate: '',
  };
}

function emptyReceivableForm(): ReceivableFormModel {
  return {
    clientOrOrigin: '',
    subCategory: '',
    reference: '',
    dueDate: todayLocalIso(),
    grossAmount: 0,
    feeRetention: 0,
    type: 'b2b',
    paymentModeDesc: 'Boleto / Pix',
  };
}

@Component({
  selector: 'app-financeiro',
  imports: [FormsModule, DatePipe, DateRangeFilter, Paginator],
  templateUrl: './financeiro.html',
})
export class Financeiro implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiDataService);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }

  protected readonly tabs = TABS;
  protected readonly activeTab = signal<FinanceiroTab>('resultado');

  // ---- Lucro por lote: receita líquida do que saiu de cada lote − custo do lote − perdas
  protected readonly lotRange = signal<DateRange>(currentMonthRange());
  protected readonly lotProfits = signal<LotProfit[]>([]);
  protected readonly isLoadingLots = signal(false);
  protected readonly lotTotals = computed(() => {
    const lots = this.lotProfits();
    const revenue = lots.reduce((s, l) => s + l.revenue, 0);
    const cost = lots.reduce((s, l) => s + l.cost, 0);
    const lossCost = lots.reduce((s, l) => s + l.lossCost, 0);
    const profit = revenue - cost - lossCost;
    return {
      revenue,
      cost,
      lossCost,
      profit,
      margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0,
      stockValue: lots.reduce((s, l) => s + l.stockValue, 0),
    };
  });

  // ---- Mês a mês: o lucro de cada mês (competência) ao lado do dinheiro do mês (caixa)
  protected readonly currentYear = new Date().getFullYear();
  protected readonly balanceYear = signal(this.currentYear);
  protected readonly monthlyBalance = signal<MonthlyBalance[]>([]);
  protected readonly monthlyCash = signal<MonthlyCash[]>([]);
  protected readonly isLoadingBalance = signal(false);

  protected readonly yearRows = computed<YearRow[]>(() => {
    const cash = new Map(this.monthlyCash().map((c) => [c.month, c]));
    return this.monthlyBalance().map((m) => {
      const c = cash.get(m.month);
      const detail = [
        `Custo dos produtos vendidos: ${this.formatCurrency(m.costOfGoodsSold)}`,
        `Despesas do dia a dia: ${this.formatCurrency(m.operatingExpenses)}`,
        `Folha de pagamento: ${this.formatCurrency(m.payroll)}`,
        `Perdas de estoque: ${this.formatCurrency(m.losses)}`,
      ];
      if (m.financialExpenses) detail.push(`Taxas de antecipação: ${this.formatCurrency(m.financialExpenses)}`);
      const moneyIn = c?.moneyIn ?? 0;
      const stockOut = c?.stockOut ?? 0;
      const investmentOut = c?.investmentOut ?? 0;
      const expensesOut = c?.expensesOut ?? 0;
      return {
        month: m.month,
        sales: m.netRevenue,
        costs: m.netRevenue - m.netResult,
        profit: m.netResult,
        moneyIn,
        stockOut,
        investmentOut,
        expensesOut,
        cashBalance: c?.balance ?? 0,
        empty:
          m.salesCount === 0 && m.operatingExpenses === 0 && m.losses === 0 && !moneyIn && !stockOut && !investmentOut && !expensesOut,
        costsDetail: detail.join('\n'),
      };
    });
  });

  protected readonly yearTotals = computed(() => {
    const rows = this.yearRows();
    const sum = (pick: (r: YearRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
    return {
      sales: sum((r) => r.sales),
      costs: sum((r) => r.costs),
      profit: sum((r) => r.profit),
      moneyIn: sum((r) => r.moneyIn),
      stockOut: sum((r) => r.stockOut),
      investmentOut: sum((r) => r.investmentOut),
      expensesOut: sum((r) => r.expensesOut),
      cashBalance: sum((r) => r.cashBalance),
      /** Saldo do caixa no fim do ano escolhido (no ano atual, é o saldo de hoje: meses futuros não têm movimento). */
      closingCash: this.monthlyCash().at(-1)?.closingBalance ?? 0,
    };
  });

  protected monthName(month: number): string {
    const label = new Date(2000, month - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  protected changeBalanceYear(delta: number): void {
    this.balanceYear.update((y) => y + delta);
  }

  private loadLotProfits(range: DateRange): void {
    if (!range.from || !range.to) return;
    this.isLoadingLots.set(true);
    this.api.getLotProfits(range.from, range.to).subscribe({
      next: (list) => {
        this.lotProfits.set(list);
        this.isLoadingLots.set(false);
      },
      error: (err) => {
        this.isLoadingLots.set(false);
        this.appState.notifyLoadError(err, 'o resultado por lote');
      },
    });
  }

  private loadMonthlyBalance(year: number): void {
    this.isLoadingBalance.set(true);
    forkJoin([this.api.getMonthlyBalance(year), this.api.getMonthlyCash(year)]).subscribe({
      next: ([balance, cash]) => {
        this.monthlyBalance.set(balance);
        this.monthlyCash.set(cash);
        this.isLoadingBalance.set(false);
      },
      error: (err) => {
        this.isLoadingBalance.set(false);
        this.appState.notifyLoadError(err, 'o resumo mês a mês');
      },
    });
  }

  // ---- Resultado (DRE): o que foi gasto em entradas, vendido, o custo e o lucro do período
  protected readonly resultRange = signal<DateRange>(currentMonthRange());
  protected readonly summary = signal<FinancialSummary | null>(null);
  protected readonly isLoadingSummary = signal(false);
  protected readonly isCurrentMonthRange = computed(() => {
    const current = currentMonthRange();
    const range = this.resultRange();
    return range.from === current.from && range.to === current.to;
  });

  /** "Como chegamos no lucro": vendas e o que sai delas. Linhas zeradas somem (o custo dos produtos fica sempre). */
  protected readonly resultLines = computed(() => {
    const s = this.summary();
    if (!s) return [];
    const lines: { label: string; hint: string; value: number; kind: 'base' | 'minus' | 'subtotal' }[] = [
      { label: 'Vendas', hint: `${s.salesCount} venda(s), já sem descontos e taxas de cartão`, value: s.netRevenue, kind: 'base' },
      { label: 'Custo dos produtos vendidos', hint: 'O que você pagou pelos produtos que saíram', value: s.costOfGoodsSold, kind: 'minus' },
      { label: 'Lucro bruto', hint: `Margem de ${this.formatPercent(s.grossMarginPercent)}`, value: s.grossProfit, kind: 'subtotal' },
      { label: 'Despesas do dia a dia', hint: 'Luz, água, aluguel, internet, serviços, frete das compras…', value: s.operatingExpenses, kind: 'minus' },
      { label: 'Folha de pagamento', hint: 'Salários dos funcionários ativos', value: s.payroll, kind: 'minus' },
      { label: 'Perdas de estoque', hint: 'Produtos vencidos, quebrados ou estragados', value: s.losses, kind: 'minus' },
      { label: 'Taxas de antecipação', hint: 'Custo de antecipar recebíveis de cartão', value: s.financialExpenses ?? 0, kind: 'minus' },
    ];
    return lines.filter((l, i) => l.kind !== 'minus' || l.value !== 0 || i === 1);
  });

  protected readonly payables = signal<AccountsPayableTitle[]>([]);
  protected readonly receivables = signal<AccountsReceivableTitle[]>([]);
  protected readonly cardSettlements = signal<CardSettlementTitle[]>([]);

  protected readonly dateRange = signal<DateRange>(emptyDateRange());
  protected readonly isDateFilterActive = computed(() => isDateRangeActive(this.dateRange()));

  /** Contas a pagar/receber filtradas pelo vencimento; cartões pela data da venda. Alimentam listas e KPIs. */
  protected readonly filteredPayables = computed(() =>
    this.payables().filter((p) => isWithinDateRange(p.dueDate, this.dateRange())),
  );

  protected readonly filteredReceivables = computed(() =>
    this.receivables().filter((r) => isWithinDateRange(r.dueDate, this.dateRange())),
  );

  protected readonly filteredCardSettlements = computed(() =>
    this.cardSettlements().filter((c) => isWithinDateRange(c.saleDate, this.dateRange())),
  );

  protected readonly dateFilterLabel = computed(() => {
    switch (this.activeTab()) {
      case 'cartoes':
        return 'Data da venda';
      default:
        return 'Vencimento';
    }
  });

  protected readonly dateFilterHint = computed(() => {
    switch (this.activeTab()) {
      case 'pagar':
        return `Exibindo ${this.filteredPayables().length} de ${this.payables().length} contas a pagar pelo vencimento.`;
      case 'receber':
        return `Exibindo ${this.filteredReceivables().length} de ${this.receivables().length} contas a receber pelo vencimento.`;
      case 'cartoes':
        return `Exibindo ${this.filteredCardSettlements().length} de ${this.cardSettlements().length} vendas em cartão.`;
      default:
        return 'Indicadores calculados apenas com os títulos que vencem no período selecionado.';
    }
  });

  constructor() {
    // Recarrega o resumo sempre que o período muda.
    effect(() => this.loadSummary(this.resultRange()));
    effect(() => {
      if (this.activeTab() === 'lotes') this.loadLotProfits(this.lotRange());
    });
    effect(() => {
      if (this.activeTab() === 'mensal') this.loadMonthlyBalance(this.balanceYear());
    });
    this.refreshPayables();
    this.refreshReceivables();
    this.refreshCardSettlements();
  }

  protected readonly isPayableModalOpen = signal(false);
  protected readonly isReceivableModalOpen = signal(false);
  /** Preenchidos ao editar um título existente; vazio = novo lançamento. */
  protected readonly editingPayableId = signal<string | null>(null);
  protected editingPayablePaid = false;
  protected readonly editingReceivableId = signal<string | null>(null);
  protected editingReceivableFromSale = false;
  protected payableForm: PayableFormModel = emptyPayableForm();
  protected receivableForm: ReceivableFormModel = emptyReceivableForm();

  // KPIs - DRE
  protected readonly totalPayableOpen = computed(() =>
    this.filteredPayables()
      .filter((p) => p.status !== 'pago')
      .reduce((sum, p) => sum + p.amount, 0),
  );

  protected readonly totalPayableOverdue = computed(() =>
    this.filteredPayables()
      .filter((p) => p.status === 'vencido')
      .reduce((sum, p) => sum + p.amount, 0),
  );

  protected readonly totalReceivableOpen = computed(() =>
    this.filteredReceivables()
      .filter((r) => r.status !== 'recebido')
      .reduce((sum, r) => sum + r.netAmount, 0),
  );

  protected readonly totalReceivableOverdue = computed(() =>
    this.filteredReceivables()
      .filter((r) => r.status === 'vencido')
      .reduce((sum, r) => sum + r.netAmount, 0),
  );

  protected readonly pendingCardSettlements = computed(() =>
    this.filteredCardSettlements().filter((c) => c.status === 'a_liquidar'),
  );

  protected readonly pendingCardSettlementsTotal = computed(() =>
    this.pendingCardSettlements().reduce((sum, c) => sum + c.netAmount, 0),
  );

  ngOnInit(): void {
    const initialTab = this.route.snapshot.data['initialTab'] as FinanceiroTab | undefined;
    this.activeTab.set(initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : 'resultado');
  }

  private refreshPayables(): void {
    this.api.getPayables().subscribe((list) => this.payables.set(list));
  }

  private refreshReceivables(): void {
    this.api.getReceivables().subscribe((list) => this.receivables.set(list));
  }

  private refreshCardSettlements(): void {
    this.api.getCardSettlements().subscribe((list) => this.cardSettlements.set(list));
  }

  private loadSummary(range: DateRange): void {
    this.isLoadingSummary.set(true);
    this.api.getFinancialSummary(range.from || undefined, range.to || undefined).subscribe({
      next: (summary) => {
        this.summary.set(summary);
        this.isLoadingSummary.set(false);
      },
      error: () => {
        this.isLoadingSummary.set(false);
        this.appState.triggerToast('Não foi possível carregar o resultado financeiro.');
      },
    });
  }

  protected resetResultRange(): void {
    this.resultRange.set(currentMonthRange());
  }

  protected formatPercent(value: number): string {
    return `${(value ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  }

  protected formatDay(iso: string): string {
    const [year, month, day] = iso.split('-');
    return `${day}/${month}/${year}`;
  }

  protected quantityLabel(value: number, unit: string): string {
    return formatQuantity(value, unit);
  }

  protected expenseLabel(category: string): string {
    switch (category) {
      case 'outros':
        return 'Despesas do dia a dia';
      case 'equipamento':
      case 'investimento':
        return 'Investimentos na loja';
      default:
        return category;
    }
  }

  protected setTab(tab: FinanceiroTab): void {
    this.activeTab.set(tab);
  }

  protected formatCurrency(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  // Contas a Pagar
  protected payableStatusLabel(status: AccountsPayableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'Vencido';
      case 'a_vencer':
        return 'A Vencer';
      case 'pago':
        return 'Pago';
    }
  }

  protected payableStatusClasses(status: AccountsPayableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/30';
      case 'a_vencer':
        return 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
      case 'pago':
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
    }
  }

  protected payableCategoryLabel(category: AccountsPayableTitle['category']): string {
    switch (category) {
      case 'compras':
        return 'Compras';
      case 'equipamento':
      case 'investimento':
        return 'Investimento na loja';
      case 'outros':
        return 'Dia a dia';
    }
  }

  /** Compras de mercadoria se editam e excluem em Compras / Entradas, não aqui. */
  protected isManualPayable(item: AccountsPayableTitle): boolean {
    return item.category !== 'compras';
  }

  protected openEditPayable(item: AccountsPayableTitle): void {
    if (!this.appState.requirePermission(PERMISSION.PayablesEdit)) return;
    this.payableForm = {
      supplier: item.supplier,
      description: item.description,
      nfeReference: item.nfeReference,
      dueDate: item.dueDate.slice(0, 10),
      amount: item.amount,
      paymentMethod: item.paymentMethod,
      origin: item.origin,
      category: item.category === 'equipamento' ? 'equipamento' : 'outros',
      paidDate: item.paidDate ? item.paidDate.slice(0, 10) : '',
    };
    this.editingPayablePaid = item.status === 'pago';
    this.editingPayableId.set(item.id);
    this.isPayableModalOpen.set(true);
  }

  protected async deletePayable(item: AccountsPayableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.PayablesDelete)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir conta a pagar?',
      message:
        item.status === 'pago'
          ? 'Ela já foi paga: o valor volta para o caixa. Essa ação não pode ser desfeita.'
          : 'Essa ação não pode ser desfeita.',
      detail: `${item.supplier} • ${this.formatCurrency(item.amount)}`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;
    this.api.deletePayable(item.id).subscribe({
      next: () => {
        this.refreshPayables();
        this.appState.triggerToast('Conta a pagar excluída.');
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível excluir a conta.');
      },
    });
  }

  protected async settlePayable(item: AccountsPayableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.PayablesSettle)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Dar baixa nesta conta?',
      message: 'Ela será marcada como paga hoje.',
      detail: `${item.supplier} • ${this.formatCurrency(item.amount)}`,
      confirmLabel: 'Dar baixa',
      tone: 'warning',
      icon: 'check_circle',
    });
    if (!confirmed) return;
    this.api.settlePayable(item.id, 'Conta Padrão', 'Manual').subscribe({
      next: () => {
        this.refreshPayables();
        this.appState.triggerToast(`Título "${item.description}" baixado com sucesso.`);
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err?.status === 403) return; // o interceptor já avisa que falta permissão
        this.appState.triggerToast(err?.error?.message ?? 'Não foi possível baixar o título. Tente novamente.');
      },
    });
  }

  protected openNewPayableModal(): void {
    if (!this.appState.requirePermission(PERMISSION.PayablesCreate)) return;
    this.editingPayableId.set(null);
    this.editingPayablePaid = false;
    this.payableForm = emptyPayableForm();
    this.isPayableModalOpen.set(true);
  }

  protected closePayableModal(): void {
    this.isPayableModalOpen.set(false);
  }

  protected savePayable(): void {
    if (!this.payableForm.supplier.trim() || !this.payableForm.description.trim()) {
      this.appState.triggerToast('Informe o fornecedor e a descrição antes de salvar.');
      return;
    }

    const editId = this.editingPayableId();
    if (editId) {
      if (!this.appState.requirePermission(PERMISSION.PayablesEdit)) return;
      this.api
        .updatePayable(editId, {
          supplier: this.payableForm.supplier.trim(),
          description: this.payableForm.description.trim(),
          amount: Number(this.payableForm.amount) || 0,
          category: this.payableForm.category,
          dueDate: this.editingPayablePaid ? undefined : this.payableForm.dueDate,
          paidDate: this.editingPayablePaid && this.payableForm.paidDate ? this.payableForm.paidDate : undefined,
        })
        .subscribe({
          next: () => {
            this.refreshPayables();
            this.isPayableModalOpen.set(false);
            this.appState.triggerToast('Conta a pagar atualizada.');
          },
          error: (err: { status?: number; error?: { message?: string } }) => {
            if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível atualizar a conta.');
          },
        });
      return;
    }

    this.api
      .addPayable({
        supplier: this.payableForm.supplier,
        description: this.payableForm.description,
        nfeReference: this.payableForm.nfeReference || 'Doc Manual',
        dueDate: this.payableForm.dueDate,
        dueLabel: new Date(this.payableForm.dueDate + 'T00:00:00').toLocaleDateString('pt-BR'),
        amount: Number(this.payableForm.amount) || 0,
        paymentMethod: this.payableForm.paymentMethod,
        origin: this.payableForm.origin,
        category: this.payableForm.category,
      })
      .subscribe({
        next: () => {
          this.refreshPayables();
          this.isPayableModalOpen.set(false);
          this.appState.triggerToast('Novo lançamento de contas a pagar criado com sucesso.');
        },
        error: () => this.appState.triggerToast('Não foi possível salvar o lançamento. Tente novamente.'),
      });
  }

  // Contas a Receber
  protected receivableStatusLabel(status: AccountsReceivableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'Vencido';
      case 'a_vencer':
        return 'A Vencer';
      case 'recebido':
        return 'Recebido';
    }
  }

  protected receivableStatusClasses(status: AccountsReceivableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/30';
      case 'a_vencer':
        return 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
      case 'recebido':
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
    }
  }

  protected receivableTypeLabel(type: AccountsReceivableTitle['type']): string {
    switch (type) {
      case 'b2b':
        return 'B2B';
      case 'adquirente':
        return 'Adquirente';
      case 'evento':
        return 'Evento';
    }
  }

  /** Título criado por uma venda (referência NFCe-): só o vencimento muda; para desfazer, cancele a venda. */
  protected isSaleReceivable(item: AccountsReceivableTitle): boolean {
    return item.reference.toUpperCase().startsWith('NFCE-');
  }

  protected openEditReceivable(item: AccountsReceivableTitle): void {
    if (!this.appState.requirePermission(PERMISSION.ReceivablesEdit)) return;
    this.receivableForm = {
      clientOrOrigin: item.clientOrOrigin,
      subCategory: item.subCategory,
      reference: item.reference,
      dueDate: item.dueDate.slice(0, 10),
      grossAmount: item.grossAmount,
      feeRetention: item.feeRetention,
      type: item.type,
      paymentModeDesc: item.paymentModeDesc,
    };
    this.editingReceivableFromSale = this.isSaleReceivable(item);
    this.editingReceivableId.set(item.id);
    this.isReceivableModalOpen.set(true);
  }

  protected async deleteReceivable(item: AccountsReceivableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.ReceivablesDelete)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir conta a receber?',
      message: 'Essa ação não pode ser desfeita.',
      detail: `${item.clientOrOrigin} • ${this.formatCurrency(item.netAmount)}`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;
    this.api.deleteReceivable(item.id).subscribe({
      next: () => {
        this.refreshReceivables();
        this.appState.triggerToast('Conta a receber excluída.');
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível excluir o título.');
      },
    });
  }

  protected async settleReceivable(item: AccountsReceivableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.ReceivablesSettle)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Marcar como recebido?',
      message: 'O valor entra no caixa hoje.',
      detail: `${item.clientOrOrigin} • ${this.formatCurrency(item.netAmount)}`,
      confirmLabel: 'Marcar recebido',
      tone: 'warning',
      icon: 'check_circle',
    });
    if (!confirmed) return;
    this.api.settleReceivable(item.id).subscribe({
      next: () => {
        this.refreshReceivables();
        this.appState.triggerToast(`Título de "${item.clientOrOrigin}" marcado como recebido.`);
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err?.status === 403) return; // o interceptor já avisa que falta permissão
        this.appState.triggerToast(err?.error?.message ?? 'Não foi possível liquidar o título. Tente novamente.');
      },
    });
  }

  protected openNewReceivableModal(): void {
    if (!this.appState.requirePermission(PERMISSION.ReceivablesCreate)) return;
    this.editingReceivableId.set(null);
    this.editingReceivableFromSale = false;
    this.receivableForm = emptyReceivableForm();
    this.isReceivableModalOpen.set(true);
  }

  protected closeReceivableModal(): void {
    this.isReceivableModalOpen.set(false);
  }

  protected saveReceivable(): void {
    if (!this.receivableForm.clientOrOrigin.trim()) {
      this.appState.triggerToast('Informe o cliente ou origem antes de salvar.');
      return;
    }

    const gross = Number(this.receivableForm.grossAmount) || 0;
    const fee = Number(this.receivableForm.feeRetention) || 0;

    const editId = this.editingReceivableId();
    if (editId) {
      if (!this.appState.requirePermission(PERMISSION.ReceivablesEdit)) return;
      this.api
        .updateReceivable(editId, {
          // Título de venda: só o vencimento (valor e cliente vêm da venda).
          clientOrOrigin: this.editingReceivableFromSale ? undefined : this.receivableForm.clientOrOrigin.trim(),
          subCategory: this.editingReceivableFromSale ? undefined : this.receivableForm.subCategory.trim(),
          grossAmount: this.editingReceivableFromSale ? undefined : gross,
          dueDate: this.receivableForm.dueDate,
        })
        .subscribe({
          next: () => {
            this.refreshReceivables();
            this.isReceivableModalOpen.set(false);
            this.appState.triggerToast('Conta a receber atualizada.');
          },
          error: (err: { status?: number; error?: { message?: string } }) => {
            if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível atualizar o título.');
          },
        });
      return;
    }

    this.api
      .addReceivable({
        clientOrOrigin: this.receivableForm.clientOrOrigin,
        subCategory: this.receivableForm.subCategory || 'Venda a Prazo',
        reference: this.receivableForm.reference || undefined,
        dueDate: this.receivableForm.dueDate,
        dueLabel: new Date(this.receivableForm.dueDate + 'T00:00:00').toLocaleDateString('pt-BR'),
        grossAmount: gross,
        feeRetention: fee,
        netAmount: gross - fee,
        type: this.receivableForm.type,
        paymentModeDesc: this.receivableForm.paymentModeDesc,
      })
      .subscribe({
        next: () => {
          this.refreshReceivables();
          this.isReceivableModalOpen.set(false);
          this.appState.triggerToast('Novo lançamento de contas a receber criado com sucesso.');
        },
        error: () => this.appState.triggerToast('Não foi possível salvar o lançamento. Tente novamente.'),
      });
  }

  // Liquidação de Cartões
  protected cardStatusLabel(status: CardSettlementTitle['status']): string {
    switch (status) {
      case 'a_liquidar':
        return 'A Liquidar';
      case 'liquidado':
        return 'Liquidado';
      case 'antecipado':
        return 'Antecipado';
    }
  }

  protected cardStatusClasses(status: CardSettlementTitle['status']): string {
    switch (status) {
      case 'a_liquidar':
        return 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
      case 'liquidado':
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
      case 'antecipado':
        return 'bg-[#0F1F3D]/10 text-[#0F1F3D] border border-[#0F1F3D]/30';
    }
  }

  protected async anticipateCard(item: CardSettlementTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.CardsAnticipate)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Antecipar este recebível?',
      message: 'Você recebe hoje o valor líquido da parcela menos a taxa de antecipação da forma de pagamento (Configurações). Esse custo entra na DRE como despesa financeira.',
      detail: `${item.acquirer} • ${this.formatCurrency(item.netAmount)}`,
      confirmLabel: 'Antecipar',
      tone: 'warning',
      icon: 'bolt',
    });
    if (!confirmed) return;
    this.api.anticipateCardTitle(item.id).subscribe({
      next: () => {
        this.refreshCardSettlements();
        this.appState.triggerToast(`Recebível da ${item.acquirer} antecipado com sucesso.`);
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err?.status === 403) return; // o interceptor já avisa que falta permissão
        this.appState.triggerToast(err?.error?.message ?? 'Não foi possível antecipar o recebível. Tente novamente.');
      },
    });
  }

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerLots = createPager(() => this.lotProfits());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerPayables = createPager(() => this.filteredPayables());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerReceivables = createPager(() => this.filteredReceivables());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerCards = createPager(() => this.filteredCardSettlements());
}
