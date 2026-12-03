import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CashDaySummary, CashPoint, CashRegister } from '../../core/models/models';
import { PERMISSION } from '../../core/models/permissions';
import { ApiDataService } from '../../core/services/api-data';
import { AppStateService } from '../../core/services/app-state';
import { CashSelectionService } from '../../core/services/cash-selection';
import { DateRange, todayLocalIso } from '../../core/utils/date-range';
import { DateRangeFilter } from '../../shared/date-range-filter/date-range-filter';

type MovementKind = 'sangria' | 'reforco';

const PAYMENT_LABELS: Record<string, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  debito: 'Débito',
  credito_vista: 'Crédito à vista',
  parcelado: 'Crédito parcelado',
  a_prazo: 'Fiado (a prazo)',
};

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Valor digitado ("150,50", "1.200", "80") em número; vazio ou inválido = NaN. */
function parseMoney(value: string | number | null | undefined): number {
  if (typeof value === 'number') return value;
  if (!value) return NaN;
  const text = String(value).trim().replace(/\s/g, '');
  const normalized = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  return Number(normalized);
}

/**
 * Caixa do dia por gaveta (Caixa 1, Caixa 2...). Quem tem a permissão abre o caixa com o troco, faz sangria e reforço e
 * fecha contando o dinheiro. Vários operadores vendem no mesmo caixa e tudo fica com o nome de quem fez. O administrador
 * vê os valores de todos os caixas e o resumo do dia por operador; os demais veem o que eles mesmos fizeram.
 */
@Component({
  selector: 'app-caixa-dia',
  imports: [FormsModule, DatePipe, DateRangeFilter],
  templateUrl: './caixa-dia.html',
})
export class CaixaDia {
  private readonly api = inject(ApiDataService);
  private readonly appState = inject(AppStateService);
  private readonly cashSelection = inject(CashSelectionService);
  private readonly router = inject(Router);

  protected readonly canOperate = computed(() => this.appState.can(PERMISSION.CashRegisterOperate));
  protected readonly isAdmin = computed(() => this.appState.isAdmin());
  protected readonly selectedPointId = this.cashSelection.selectedId;

  protected readonly points = signal<CashPoint[]>([]);
  protected readonly isLoading = signal(true);
  protected readonly isSaving = signal(false);
  /** Caixas que aparecem: ativos (o administrador vê também os desativados, para reativar). */
  protected readonly visiblePoints = computed(() => this.points().filter((p) => p.active || this.isAdmin()));
  protected readonly anyOpen = computed(() => this.points().some((p) => p.active && p.openSession));

  /** Troco digitado em cada caixa fechado (por id do caixa). */
  protected openingAmounts: Record<string, string> = {};

  // Detalhe de um turno (administrador)
  protected readonly detail = signal<CashRegister | null>(null);

  // Sangria / reforço
  protected readonly movement = signal<{ kind: MovementKind; point: CashPoint } | null>(null);
  protected movementAmount = '';
  protected movementReason = '';

  // Fechar
  protected readonly closing = signal<CashPoint | null>(null);
  protected countedAmount = '';
  protected closingNotes = '';
  protected readonly closedResult = signal<CashRegister | null>(null);

  // Cadastro de caixa (administrador)
  protected readonly editingPoint = signal<CashPoint | 'new' | null>(null);
  protected pointName = '';
  protected pointActive = true;

  // Resumo do dia
  protected summaryDate = todayLocalIso();
  protected readonly summary = signal<CashDaySummary | null>(null);
  protected readonly summaryTotals = computed(() => {
    const sessions = this.summary()?.sessions ?? [];
    const closed = sessions.filter((s) => s.status === 'fechado');
    return {
      salesTotal: sessions.reduce((sum, s) => sum + s.salesTotal, 0),
      salesCount: sessions.reduce((sum, s) => sum + s.salesCount, 0),
      cashSales: sessions.reduce((sum, s) => sum + s.cashSales, 0),
      withdrawals: sessions.reduce((sum, s) => sum + s.withdrawals, 0),
      reinforcements: sessions.reduce((sum, s) => sum + s.reinforcements, 0),
      difference: closed.reduce((sum, s) => sum + (s.difference ?? 0), 0),
      closedCount: closed.length,
      byMode: this.mergeModes(sessions.flatMap((s) => s.salesByMode)),
    };
  });

  // Histórico
  protected readonly historyRange = signal<DateRange>({ from: daysAgoIso(30), to: todayLocalIso() });
  protected readonly history = signal<CashRegister[]>([]);
  protected readonly closedHistory = computed(() => this.history().filter((h) => h.status === 'fechado'));

  /** Linhas da conta do dinheiro esperado na gaveta (só as que têm valor; troco e vendas sempre). */
  protected readonly drawerLines = computed(() => {
    const c = this.detail();
    if (!c) return [];
    const lines = [
      { label: 'Troco inicial', value: c.openingAmount, sign: 1, always: true },
      { label: 'Vendas em dinheiro', value: c.cashSales, sign: 1, always: true },
      { label: 'Fiado recebido em dinheiro', value: c.clientCashPayments, sign: 1, always: false },
      { label: 'Reforços de troco', value: c.reinforcements, sign: 1, always: false },
      { label: 'Sangrias (retiradas)', value: c.withdrawals, sign: -1, always: false },
      { label: 'Dinheiro devolvido a clientes', value: c.cashRefunds, sign: -1, always: false },
    ];
    return lines.filter((l) => l.always || l.value !== 0);
  });

  constructor() {
    this.loadPoints();
    this.loadSummary();
    effect(() => this.loadHistory(this.historyRange()));

    // Outro computador pode abrir ou fechar um caixa: confere a cada 30 s e ao voltar para esta aba.
    const poll = setInterval(() => this.loadPoints(), 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') this.refreshAll();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  // ---- Carregamento

  private loadPoints(): void {
    this.api.getCashPoints().subscribe({
      next: (points) => {
        this.points.set(points);
        this.isLoading.set(false);
        // Só um caixa aberto e este aparelho sem caixa escolhido: usa esse.
        const open = points.filter((p) => p.active && p.openSession);
        if (open.length === 1 && !open.some((p) => p.id === this.selectedPointId())) this.cashSelection.select(open[0].id);
        // Detalhe aberto de um caixa que foi fechado em outro aparelho: atualiza.
        const d = this.detail();
        if (d && d.status === 'aberto') this.showDetail(d.id);
      },
      error: (err) => {
        this.isLoading.set(false);
        this.appState.notifyLoadError(err, 'os caixas');
      },
    });
  }

  protected loadSummary(): void {
    if (!this.summaryDate) return;
    this.api.getCashDaySummary(this.summaryDate).subscribe({
      next: (summary) => this.summary.set(summary),
      error: (err) => this.appState.notifyLoadError(err, 'o resumo do dia'),
    });
  }

  private loadHistory(range: DateRange): void {
    if (!range.from || !range.to) return;
    this.api.getCashRegisterHistory(range.from, range.to).subscribe({
      next: (list) => this.history.set(list),
      error: (err) => this.appState.notifyLoadError(err, 'o histórico do caixa'),
    });
  }

  private refreshAll(): void {
    this.loadPoints();
    this.loadSummary();
    this.loadHistory(this.historyRange());
  }

  protected showDetail(sessionId: string): void {
    this.api.getCashSession(sessionId).subscribe({
      next: (session) => this.detail.set(session),
      error: (err) => this.appState.notifyLoadError(err, 'o caixa'),
    });
  }

  // ---- Escolher o caixa deste aparelho

  protected usePoint(point: CashPoint): void {
    this.cashSelection.select(point.id);
    this.appState.triggerToast(`Este computador agora vende no ${point.name}.`, 'success');
  }

  // ---- Abrir

  protected openPoint(point: CashPoint): void {
    if (!this.appState.requirePermission(PERMISSION.CashRegisterOperate)) return;
    const text = (this.openingAmounts[point.id] ?? '').trim();
    const amount = text === '' ? 0 : parseMoney(text);
    if (!Number.isFinite(amount) || amount < 0) {
      this.appState.toastWarning('Informe o troco inicial (pode ser zero).');
      return;
    }
    this.isSaving.set(true);
    this.api.openCashRegister(point.id, amount).subscribe({
      next: () => {
        this.isSaving.set(false);
        this.openingAmounts[point.id] = '';
        this.cashSelection.select(point.id);
        this.appState.triggerToast(`${point.name} aberto. Boas vendas!`, 'success');
        this.router.navigateByUrl('/vendas');
      },
      error: (err: HttpErrorResponse) => this.handleError(err, 'Não foi possível abrir o caixa.'),
    });
  }

  // ---- Sangria / reforço

  protected startMovement(kind: MovementKind, point: CashPoint): void {
    if (!this.appState.requirePermission(PERMISSION.CashRegisterOperate)) return;
    this.movementAmount = '';
    this.movementReason = '';
    this.movement.set({ kind, point });
  }

  protected saveMovement(): void {
    const m = this.movement();
    if (!m?.point.openSession) return;
    const amount = parseMoney(this.movementAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      this.appState.toastWarning('Informe um valor maior que zero.');
      return;
    }
    this.isSaving.set(true);
    this.api.addCashRegisterMovement(m.point.openSession.sessionId, m.kind, amount, this.movementReason.trim() || undefined).subscribe({
      next: (session) => {
        this.isSaving.set(false);
        this.movement.set(null);
        if (this.detail()?.id === session.id) this.detail.set(session);
        this.loadSummary();
        this.appState.triggerToast(m.kind === 'sangria' ? 'Sangria registrada.' : 'Reforço registrado.', 'success');
      },
      error: (err: HttpErrorResponse) => this.handleError(err, 'Não foi possível registrar o movimento.'),
    });
  }

  // ---- Fechar

  protected startClosing(point: CashPoint): void {
    if (!this.appState.requirePermission(PERMISSION.CashRegisterOperate)) return;
    this.countedAmount = '';
    this.closingNotes = '';
    this.closing.set(point);
  }

  protected closePoint(): void {
    const point = this.closing();
    if (!point?.openSession) return;
    const counted = parseMoney(this.countedAmount);
    if (!Number.isFinite(counted) || counted < 0) {
      this.appState.toastWarning('Conte o dinheiro da gaveta e informe o valor (pode ser zero).');
      return;
    }
    this.isSaving.set(true);
    this.api.closeCashRegister(point.openSession.sessionId, counted, this.closingNotes.trim() || undefined).subscribe({
      next: (session) => {
        this.isSaving.set(false);
        this.closing.set(null);
        this.closedResult.set(session);
        if (this.detail()?.id === session.id) this.detail.set(null);
        this.refreshAll();
      },
      error: (err: HttpErrorResponse) => this.handleError(err, 'Não foi possível fechar o caixa.'),
    });
  }

  // ---- Cadastro de caixas (administrador)

  protected startEditPoint(point: CashPoint | 'new'): void {
    this.pointName = point === 'new' ? `Caixa ${this.points().length + 1}` : point.name;
    this.pointActive = point === 'new' ? true : point.active;
    this.editingPoint.set(point);
  }

  protected savePoint(): void {
    const editing = this.editingPoint();
    if (!editing) return;
    const name = this.pointName.trim();
    if (!name) {
      this.appState.toastWarning('Informe o nome do caixa.');
      return;
    }
    this.isSaving.set(true);
    const request = editing === 'new' ? this.api.createCashPoint(name) : this.api.updateCashPoint(editing.id, name, this.pointActive);
    request.subscribe({
      next: () => {
        this.isSaving.set(false);
        this.editingPoint.set(null);
        this.loadPoints();
        this.appState.triggerToast('Caixa salvo.', 'success');
      },
      error: (err: HttpErrorResponse) => this.handleError(err, 'Não foi possível salvar o caixa.'),
    });
  }

  private handleError(err: HttpErrorResponse, fallback: string): void {
    this.isSaving.set(false);
    if (err.status === 403) return; // o interceptor já avisa que falta permissão
    this.appState.toastError(err.error?.message ?? fallback);
    // 409/404: alguém abriu/fechou o caixa em outro aparelho; recarrega o estado real.
    if (err.status === 409 || err.status === 404) this.loadPoints();
  }

  // ---- Exibição

  private mergeModes(modes: { mode: string; count: number; total: number }[]) {
    const byMode = new Map<string, { mode: string; count: number; total: number }>();
    for (const m of modes) {
      const acc = byMode.get(m.mode) ?? { mode: m.mode, count: 0, total: 0 };
      acc.count += m.count;
      acc.total += m.total;
      byMode.set(m.mode, acc);
    }
    return [...byMode.values()].sort((a, b) => b.total - a.total);
  }

  protected paymentLabel(mode: string): string {
    return PAYMENT_LABELS[mode] ?? mode;
  }

  protected movementLabel(kind: string): string {
    switch (kind) {
      case 'sangria':
        return 'Sangria';
      case 'reforco':
        return 'Reforço';
      case 'recebimento_fiado':
        return 'Fiado em dinheiro';
      default:
        return kind;
    }
  }

  /** "Bateu", "Sobrou R$ X" ou "Faltou R$ X". */
  protected differenceLabel(difference: number | null): string {
    if (difference === null) return '—';
    if (Math.abs(difference) < 0.005) return 'Bateu';
    return difference > 0 ? `Sobrou ${this.formatCurrency(difference)}` : `Faltou ${this.formatCurrency(-difference)}`;
  }

  protected differenceClass(difference: number | null): string {
    if (difference === null || Math.abs(difference) < 0.005) return 'bg-[#4caf50]/10 text-[#2e7d32]';
    return difference > 0 ? 'bg-[#f59e0b]/10 text-[#b45309]' : 'bg-[#ba1a1a]/10 text-[#ba1a1a]';
  }

  protected formatCurrency(value: number): string {
    return (Number.isFinite(value) ? value : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
