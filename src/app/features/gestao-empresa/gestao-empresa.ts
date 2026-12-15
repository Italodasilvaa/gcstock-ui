import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiDataService } from '../../core/services/api-data';
import { ConfirmService } from '../../core/services/confirm.service';
import { AppStateService } from '../../core/services/app-state';
import { PERMISSION } from '../../core/models/permissions';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AccountsPayableTitle,
  CapitalContribution,
  CapitalOverview,
  CashDaySummary,
  CashMovement,
  CashSummary,
  Employee,
} from '../../core/models/models';
import { isEmployedOn } from '../../core/models/models';
import { DateRange, emptyDateRange, isWithinDateRange, monthToDateRange, todayLocalIso } from '../../core/utils/date-range';
import { COMPANY_SEGMENTS } from '../../core/utils/company-segments';
import { DateRangeFilter } from '../../shared/date-range-filter/date-range-filter';
import { createPager } from '../../shared/pagination/pager';
import { Paginator } from '../../shared/pagination/paginator';
import { Section } from '../../shared/section/section';

type ExpenseCategory = 'outros' | 'equipamento';
/** Aporte = dinheiro que você colocou na empresa (entra no caixa, +); Despesa = gasto (sai do caixa, −), inclusive equipamento. */
type EntryKind = 'aporte' | 'despesa';

const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: 'outros', label: 'Despesa do dia a dia (luz, água, aluguel, serviços...)' },
  { value: 'equipamento', label: 'Investimento na loja (montagem, móveis, máquinas, reforma...)' },
];

interface ExpenseFormModel {
  kind: EntryKind;
  description: string;
  /** Aporte: quem colocou o dinheiro. Despesa: fornecedor. */
  supplier: string;
  category: ExpenseCategory;
  amount: number;
  /** Aporte: dia em que o dinheiro entrou. Despesa: vencimento. */
  dueDate: string;
  /** Só ao editar uma despesa já paga: data do pagamento. */
  paidDate: string;
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function emptyExpenseForm(): ExpenseFormModel {
  return { kind: 'aporte', description: '', supplier: '', category: 'outros', amount: 0, dueDate: todayIso(), paidDate: '' };
}

@Component({
  selector: 'app-gestao-empresa',
  imports: [FormsModule, DatePipe, DateRangeFilter, Paginator, Section],
  templateUrl: './gestao-empresa.html',
})
export class GestaoEmpresa {
  private readonly api = inject(ApiDataService);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }
  private readonly router = inject(Router);

  // ---------------------------------------------------------------- dados cadastrais da empresa
  protected readonly company = computed(() => this.appState.session()?.company ?? null);
  /** Edita: o dono ou funcionário com perfil Administrador (a API valida o mesmo). Gerente e operador só veem. */
  protected readonly canEditCompany = computed(
    () => this.appState.isOwner() || this.appState.session()?.user.role === 'admin',
  );
  protected readonly isCompanyFormOpen = signal(false);
  protected readonly isSavingCompanyData = signal(false);
  protected readonly companyFormError = signal<string | null>(null);
  protected companyForm = { corporateName: '', tradeName: '', document: '', phone: '', segment: '', city: '', state: '' };

  /** Segmentos da lista + o atual, caso a empresa tenha um que não está mais na lista. */
  protected readonly segmentOptions = computed(() => {
    const current = this.company()?.segment;
    return current && !COMPANY_SEGMENTS.includes(current) ? [current, ...COMPANY_SEGMENTS] : COMPANY_SEGMENTS;
  });

  protected openCompanyForm(): void {
    const c = this.company();
    if (!c || !this.canEditCompany()) return;
    this.companyForm = {
      corporateName: c.corporateName,
      tradeName: c.tradeName,
      document: c.document,
      phone: c.phone,
      segment: c.segment,
      city: c.city,
      state: c.state,
    };
    this.companyFormError.set(null);
    this.isCompanyFormOpen.set(true);
  }

  protected closeCompanyForm(): void {
    if (!this.isSavingCompanyData()) this.isCompanyFormOpen.set(false);
  }

  protected saveCompanyData(): void {
    const f = this.companyForm;
    if (!f.corporateName.trim() || !f.document.trim()) {
      this.companyFormError.set('Preencha a razão social e o CNPJ/CPF.');
      return;
    }
    if (f.state.trim().length !== 2) {
      this.companyFormError.set('Informe a UF com 2 letras.');
      return;
    }

    this.companyFormError.set(null);
    this.isSavingCompanyData.set(true);
    this.appState
      .updateCurrentCompany({
        corporateName: f.corporateName.trim(),
        tradeName: f.tradeName.trim(),
        document: f.document.trim(),
        phone: f.phone.trim(),
        segment: f.segment,
        city: f.city.trim(),
        state: f.state.trim().toUpperCase(),
      })
      .subscribe({
        next: (updated) => {
          this.isSavingCompanyData.set(false);
          this.isCompanyFormOpen.set(false);
          this.appState.triggerToast(`Dados de ${updated.tradeName} atualizados.`);
        },
        error: (err: HttpErrorResponse) => {
          this.isSavingCompanyData.set(false);
          this.companyFormError.set(
            err.status === 400 || err.status === 403
              ? (err.error?.message ?? 'Não foi possível salvar os dados da empresa.')
              : 'Não foi possível salvar os dados da empresa. Tente novamente.',
          );
        },
      });
  }

  protected readonly payables = signal<AccountsPayableTitle[]>([]);
  protected readonly contributions = signal<CapitalContribution[]>([]);

  // ---- Caixa da empresa (regime de caixa): o que realmente entrou e saiu
  protected readonly cashRange = signal<DateRange>(monthToDateRange(todayIso().slice(0, 7)));
  protected readonly cash = signal<CashSummary | null>(null);
  protected readonly isLoadingCash = signal(false);

  // ---- A empresa desde o início: um caixa único; produtos (giro) e investimento na loja separados
  protected readonly capital = signal<CapitalOverview | null>(null);
  /** Quanto do investimento na loja o lucro já pagou (0 a 100%) e quanto falta. */
  protected readonly payback = computed(() => {
    const c = this.capital();
    const investments = c?.investments ?? 0;
    if (!c || !(investments > 0)) return null;
    const recovered = Math.max(0, Math.min(c.netProfit ?? 0, investments));
    return {
      percent: Math.round((recovered / investments) * 100),
      missing: investments - recovered,
    };
  });
  protected readonly employees = signal<Employee[]>([]);
  protected readonly isModalOpen = signal(false);
  protected form: ExpenseFormModel = emptyExpenseForm();
  /** Preenchido ao editar um lançamento existente (aporte ou despesa); vazio = novo lançamento. */
  protected readonly editingId = signal<string | null>(null);
  protected editingPaid = false;

  /** Só os lançamentos que não são do Módulo Compras — equipamento e outras despesas gerais. */
  protected readonly expenses = computed(() =>
    this.payables()
      .filter((p) => p.category !== 'compras' && p.category !== 'investimento')
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate)),
  );

  protected readonly dateRange = signal<DateRange>(emptyDateRange());

  /** Lista exibida na tabela, filtrada pelo vencimento dentro do período selecionado. */
  protected readonly filteredExpenses = computed(() =>
    this.expenses().filter((e) => isWithinDateRange(e.dueDate, this.dateRange())),
  );

  protected readonly filteredExpensesTotal = computed(() =>
    this.filteredExpenses().reduce((sum, e) => sum + e.amount, 0),
  );

  /** Folha de hoje: quem está empregado (entre admissão e saída), com ou sem acesso ao sistema. */
  protected readonly activeEmployees = computed(() => {
    const today = todayLocalIso();
    return this.employees().filter((e) => isEmployedOn(e, today));
  });

  protected readonly totalMonthlyPayroll = computed(() =>
    this.activeEmployees().reduce((sum, e) => sum + e.salary, 0),
  );

  protected readonly openExpensesTotal = computed(() =>
    this.expenses()
      .filter((e) => e.status !== 'pago')
      .reduce((sum, e) => sum + e.amount, 0),
  );

  /** Caixa do dia (gavetas do balcão) de hoje: só o administrador vê os valores de todos os caixas. */
  protected readonly cashToday = signal<CashDaySummary | null>(null);
  protected readonly cashTodayTotals = computed(() => {
    const sessions = this.cashToday()?.sessions ?? [];
    const closed = sessions.filter((s) => s.status === 'fechado');
    return {
      salesTotal: sessions.reduce((sum, s) => sum + s.salesTotal, 0),
      salesCount: sessions.reduce((sum, s) => sum + s.salesCount, 0),
      openCount: sessions.length - closed.length,
      closedCount: closed.length,
      difference: closed.reduce((sum, s) => sum + (s.difference ?? 0), 0),
    };
  });

  protected goToCashToday(): void {
    this.router.navigateByUrl('/caixa-dia');
  }

  protected cashDifferenceClass(difference: number): string {
    if (Math.abs(difference) < 0.005) return 'text-[#2e7d32]';
    return difference > 0 ? 'text-[#b45309]' : 'text-[#ba1a1a]';
  }

  protected cashDifferenceLabel(difference: number): string {
    if (Math.abs(difference) < 0.005) return 'Bateu';
    return difference > 0 ? `Sobrou ${this.formatCurrency(difference)}` : `Faltou ${this.formatCurrency(-difference)}`;
  }

  constructor() {
    this.refresh();
    if (this.appState.isAdmin()) {
      this.api.getCashDaySummary(todayLocalIso()).subscribe({
        next: (summary) => this.cashToday.set(summary.isFullView ? summary : null),
        error: () => this.cashToday.set(null),
      });
    }
    effect(() => this.loadCash(this.cashRange()));
  }

  private refresh(): void {
    this.api.getPayables().subscribe((list) => this.payables.set(list));
    this.api.getEmployees().subscribe((list) => this.employees.set(list));
    this.api.getContributions().subscribe((list) => this.contributions.set(list));
    this.loadCash(this.cashRange());
    this.api.getCapitalOverview().subscribe({
      next: (overview) => this.capital.set(overview),
      error: (err) => this.appState.notifyLoadError(err, 'o resumo do capital'),
    });
  }

  private loadCash(range: DateRange): void {
    if (!range.from || !range.to) return;
    this.isLoadingCash.set(true);
    this.api.getCash(range.from, range.to).subscribe({
      next: (summary) => {
        this.cash.set(summary);
        this.isLoadingCash.set(false);
      },
      error: (err) => {
        this.isLoadingCash.set(false);
        this.appState.notifyLoadError(err, 'o caixa da empresa');
      },
    });
  }

  protected movementLabel(kind: CashMovement['kind']): string {
    switch (kind) {
      case 'aporte':
        return 'Aporte';
      case 'venda':
        return 'Venda';
      case 'recebimento':
        return 'Recebimento';
      case 'compra':
        return 'Compra (estoque)';
      case 'devolucao_compra':
        return 'Devolução de compra';
      case 'devolucao_venda':
        return 'Devolução a cliente';
      case 'equipamento':
        return 'Investimento na loja';
      case 'despesa':
        return 'Despesa';
    }
  }

  protected async deleteContribution(item: CapitalContribution): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.CapitalManage)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir aporte?',
      message: 'O valor sai do caixa. Essa ação não pode ser desfeita.',
      detail: `${item.description} • ${this.formatCurrency(item.amount)}`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;
    this.api.deleteContribution(item.id).subscribe({
      next: () => {
        this.refresh();
        this.appState.triggerToast('Aporte excluído.');
      },
      error: (err: HttpErrorResponse) => {
        if (err.status !== 403) this.appState.triggerToast('Não foi possível excluir o aporte.');
      },
    });
  }

  protected formatCurrency(value: number): string {
    return (Number.isFinite(value) ? value : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  protected categoryLabel(category: AccountsPayableTitle['category']): string {
    switch (category) {
      case 'equipamento':
        return 'Investimento';
      case 'investimento':
        return 'Aporte';
      case 'compras':
        return 'Compras';
      case 'outros':
        return 'Dia a dia';
    }
  }

  protected categoryBadgeClass(category: AccountsPayableTitle['category']): string {
    switch (category) {
      case 'investimento':
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
      case 'equipamento':
        return 'bg-[#0F1F3D]/10 text-[#0F1F3D] border border-[#0F1F3D]/30';
      default:
        return 'bg-[#827565]/10 text-[#827565] border border-[#827565]/30';
    }
  }

  protected statusLabel(status: AccountsPayableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'Vencido';
      case 'a_vencer':
        return 'A Vencer';
      case 'pago':
        return 'Pago';
    }
  }

  protected statusClasses(status: AccountsPayableTitle['status']): string {
    switch (status) {
      case 'vencido':
        return 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/30';
      case 'a_vencer':
        return 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
      case 'pago':
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
    }
  }

  protected readonly expenseCategories = EXPENSE_CATEGORIES;
  protected readonly today = todayIso();

  protected openEditExpense(item: AccountsPayableTitle): void {
    if (!this.appState.requirePermission(PERMISSION.PayablesEdit)) return;
    this.form = {
      kind: 'despesa',
      description: item.description,
      supplier: item.supplier,
      category: item.category === 'equipamento' ? 'equipamento' : 'outros',
      amount: item.amount,
      dueDate: item.dueDate.slice(0, 10),
      paidDate: item.paidDate ? item.paidDate.slice(0, 10) : '',
    };
    this.editingPaid = item.status === 'pago';
    this.editingId.set(item.id);
    this.isModalOpen.set(true);
  }

  protected openEditContribution(item: CapitalContribution): void {
    if (!this.appState.requirePermission(PERMISSION.CapitalManage)) return;
    this.form = {
      kind: 'aporte',
      description: item.description,
      supplier: item.source,
      category: 'outros',
      amount: item.amount,
      dueDate: item.date.slice(0, 10),
      paidDate: '',
    };
    this.editingPaid = false;
    this.editingId.set(item.id);
    this.isModalOpen.set(true);
  }

  protected openNewExpenseModal(): void {
    this.editingId.set(null);
    this.editingPaid = false;
    const kind: EntryKind = this.can(PERMISSION.CapitalManage) ? 'aporte' : 'despesa';
    if (!this.can(PERMISSION.CapitalManage) && !this.appState.requirePermission(PERMISSION.PayablesCreate)) return;
    this.form = { ...emptyExpenseForm(), kind };
    this.isModalOpen.set(true);
  }

  /** Troca entre Aporte (entra no caixa) e Despesa (sai do caixa). */
  protected setKind(kind: EntryKind): void {
    this.form.kind = kind;
    this.form.category = 'outros';
  }

  protected closeModal(): void {
    this.isModalOpen.set(false);
  }

  protected saveExpense(): void {
    if (!this.form.description.trim()) {
      this.appState.triggerToast(
        this.form.kind === 'aporte' ? 'Informe uma descrição para o aporte.' : 'Informe uma descrição para a despesa.',
      );
      return;
    }
    if (!this.form.amount || this.form.amount <= 0) {
      this.appState.triggerToast('Informe um valor maior que zero.');
      return;
    }

    const editId = this.editingId();

    if (this.form.kind === 'aporte' && editId) {
      if (!this.appState.requirePermission(PERMISSION.CapitalManage)) return;
      this.api
        .updateContribution(editId, {
          description: this.form.description.trim(),
          source: this.form.supplier.trim() || undefined,
          amount: Number(this.form.amount),
          date: this.form.dueDate || undefined,
        })
        .subscribe({
          next: () => {
            this.refresh();
            this.isModalOpen.set(false);
            this.appState.triggerToast('Aporte atualizado.');
          },
          error: (err: HttpErrorResponse) => {
            if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível atualizar o aporte.');
          },
        });
      return;
    }

    if (this.form.kind === 'despesa' && editId) {
      if (!this.appState.requirePermission(PERMISSION.PayablesEdit)) return;
      this.api
        .updatePayable(editId, {
          supplier: this.form.supplier.trim() || undefined,
          description: this.form.description.trim(),
          amount: Number(this.form.amount),
          category: this.form.category,
          dueDate: this.editingPaid ? undefined : this.form.dueDate,
          issueDate: this.editingPaid ? undefined : this.form.dueDate,
          paidDate: this.editingPaid && this.form.paidDate ? this.form.paidDate : undefined,
        })
        .subscribe({
          next: () => {
            this.refresh();
            this.isModalOpen.set(false);
            this.appState.triggerToast('Lançamento atualizado.');
          },
          error: (err: HttpErrorResponse) => {
            if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível atualizar o lançamento.');
          },
        });
      return;
    }

    if (this.form.kind === 'aporte') {
      if (!this.appState.requirePermission(PERMISSION.CapitalManage)) return;
      this.api
        .addContribution({
          description: this.form.description.trim(),
          source: this.form.supplier.trim() || undefined,
          amount: Number(this.form.amount),
          date: this.form.dueDate || undefined,
        })
        .subscribe({
          next: () => {
            this.refresh();
            this.isModalOpen.set(false);
            this.appState.triggerToast('Aporte registrado: entrou no caixa.');
          },
          error: (err: HttpErrorResponse) => {
            if (err.status === 403) return;
            this.appState.triggerToast(err.error?.message ?? 'Não foi possível registrar o aporte.');
          },
        });
      return;
    }

    if (!this.appState.requirePermission(PERMISSION.PayablesCreate)) return;

    this.api
      .addPayable({
        supplier: this.form.supplier || 'Gestão da Empresa',
        description: this.form.description,
        nfeReference: 'Doc Manual',
        dueDate: this.form.dueDate,
        dueLabel: new Date(this.form.dueDate + 'T00:00:00').toLocaleDateString('pt-BR'),
        amount: Number(this.form.amount) || 0,
        paymentMethod: 'Boleto Bancário',
        origin: 'Gestão da Empresa',
        category: this.form.category,
      })
      .subscribe({
        next: () => {
          this.refresh();
          this.isModalOpen.set(false);
          this.appState.triggerToast('Despesa registrada. Ela sai do caixa quando você der baixa.');
        },
        error: () => this.appState.triggerToast('Não foi possível salvar o lançamento. Tente novamente.'),
      });
  }

  /** Equipamento/maquinário comprado com o capital não pesa no resultado (lucro); despesa geral pesa. */
  protected async changeCategory(item: AccountsPayableTitle, category: 'equipamento' | 'outros'): Promise<void> {
    if (item.category === category) {
      this.refresh();
      return;
    }
    if (!this.appState.requirePermission(PERMISSION.PayablesCreate)) {
      this.refresh();
      return;
    }
    const confirmed = await this.confirmDialog.ask({
      title: category === 'equipamento' ? 'Mudar para equipamento?' : 'Mudar para despesa geral?',
      message:
        category === 'equipamento'
          ? 'Deixa de pesar no resultado (lucro); continua saindo do caixa.'
          : 'Passa a pesar no resultado (lucro) como despesa.',
      detail: item.description,
      confirmLabel: 'Mudar categoria',
      tone: 'warning',
      icon: 'swap_horiz',
    });
    if (!confirmed) {
      this.refresh();
      return;
    }
    this.api.changePayableCategory(item.id, category).subscribe({
      next: () => {
        this.refresh();
        this.appState.triggerToast(
          category === 'equipamento'
            ? `"${item.description}" agora é equipamento: não entra como despesa no resultado.`
            : `"${item.description}" agora é despesa geral: entra no resultado.`,
        );
      },
      error: (err: HttpErrorResponse) => {
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível mudar a categoria.');
      },
    });
  }

  protected async deleteExpense(item: AccountsPayableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.PayablesDelete)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir lançamento?',
      message:
        item.status === 'pago'
          ? 'Ele já foi pago: o valor volta para o caixa. Essa ação não pode ser desfeita.'
          : 'Essa ação não pode ser desfeita.',
      detail: `${item.description} • ${this.formatCurrency(item.amount)}`,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;

    this.api.deletePayable(item.id).subscribe({
      next: () => {
        this.refresh();
        this.appState.triggerToast('Lançamento excluído.');
      },
      error: (err: HttpErrorResponse) => {
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível excluir o lançamento.');
      },
    });
  }

  protected async settleExpense(item: AccountsPayableTitle): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.PayablesSettle)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Dar baixa neste lançamento?',
      message: 'Ele será marcado como pago hoje e sai do caixa.',
      detail: `${item.description} • ${this.formatCurrency(item.amount)}`,
      confirmLabel: 'Dar baixa',
      tone: 'warning',
      icon: 'check_circle',
    });
    if (!confirmed) return;
    this.api.settlePayable(item.id, 'Conta Padrão', 'Manual').subscribe({
      next: (updated) => {
        if (!updated) {
          this.appState.triggerToast('Não foi possível dar baixa. Tente novamente.');
          return;
        }
        this.refresh();
        this.appState.triggerToast(`"${item.description}" baixado com sucesso.`);
      },
      error: () => this.appState.triggerToast('Não foi possível dar baixa. Tente novamente.'),
    });
  }

  protected goToMonthlyClosing(): void {
    this.router.navigateByUrl('/fechamento-mensal');
  }

  protected goToEmployees(): void {
    this.router.navigateByUrl('/funcionarios');
  }

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerCash = createPager(() => this.cash()?.movements ?? []);

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerContributions = createPager(() => this.contributions());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerExpenses = createPager(() => this.filteredExpenses());
}
