import { Component, inject, signal, computed } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiDataService } from '../../core/services/api-data';
import { ConfirmService } from '../../core/services/confirm.service';
import { AppStateService } from '../../core/services/app-state';
import { PERMISSION } from '../../core/models/permissions';
import { DatePipe } from '@angular/common';
import { Client, ClientHistory } from '../../core/models/models';
import { createPager } from '../../shared/pagination/pager';
import { todayLocalIso } from '../../core/utils/date-range';
import { Paginator } from '../../shared/pagination/paginator';

interface ClientFormModel {
  id?: string;
  name: string;
  document: string;
  phone: string;
  email: string;
  type: 'pf' | 'pj';
  creditLimit: number;
  favoriteCuts: string;
  notes: string;
}

function emptyForm(): ClientFormModel {
  return {
    name: '',
    document: '',
    phone: '',
    email: '',
    type: 'pf',
    creditLimit: 0,
    favoriteCuts: '',
    notes: '',
  };
}

@Component({
  selector: 'app-clientes',
  imports: [FormsModule, DatePipe, Paginator],
  templateUrl: './clientes.html',
})
export class Clientes {
  private readonly api = inject(ApiDataService);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }

  protected readonly clients = signal<Client[]>([]);
  protected readonly searchTerm = signal('');
  protected readonly isModalOpen = signal(false);
  protected readonly isEditing = signal(false);
  protected form: ClientFormModel = emptyForm();

  protected readonly filteredClients = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    if (!term) return this.clients();
    return this.clients().filter(
      (c) => c.name.toLowerCase().includes(term) || c.document.toLowerCase().includes(term),
    );
  });

  constructor() {
    this.refresh();
  }

  protected async removeClient(client: Client): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.ClientsDelete)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir cliente?',
      message: 'O cadastro será apagado. As vendas já feitas continuam no histórico.',
      detail: client.name,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;
    this.api.deleteClient(client.id).subscribe({
      next: () => {
        this.refresh();
        this.appState.triggerToast(`Cliente "${client.name}" excluído.`);
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível excluir o cliente.');
      },
    });
  }

  private refresh(): void {
    this.api.getClients().subscribe((list) => this.clients.set(list));
  }

  protected formatCurrency(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  protected typeLabel(type: Client['type']): string {
    return type === 'pj' ? 'PJ' : 'PF';
  }

  protected typeBadgeClass(type: Client['type']): string {
    return type === 'pj'
      ? 'bg-[#0F1F3D]/10 text-[#0F1F3D] border border-[#0F1F3D]/30'
      : 'bg-[#d8a34a]/10 text-[#8a6a2e] border border-[#d8a34a]/40';
  }

  // Histórico completo do cliente (todas as compras, qualquer forma de pagamento)
  protected readonly history = signal<ClientHistory | null>(null);
  protected readonly isLoadingHistory = signal(false);

  protected openHistory(client: Client): void {
    this.history.set(null);
    this.isLoadingHistory.set(true);
    this.historyOpen.set(true);
    this.api.getClientHistory(client.id).subscribe({
      next: (result) => {
        this.history.set(result);
        this.isLoadingHistory.set(false);
      },
      error: () => {
        this.isLoadingHistory.set(false);
        this.historyOpen.set(false);
        this.appState.triggerToast('Não foi possível carregar o histórico do cliente.');
      },
    });
  }

  protected readonly historyOpen = signal(false);

  protected closeHistory(): void {
    this.historyOpen.set(false);
  }

  // ---------------------------------------------------------------- pagamento do cliente (abate a dívida)
  protected readonly paymentMethods = ['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Transferência', 'Outro'];
  protected readonly paymentClient = signal<Client | null>(null);
  protected readonly isSavingPayment = signal(false);
  protected readonly paymentError = signal<string | null>(null);
  protected readonly today = todayLocalIso();
  protected paymentForm = { amount: null as number | null, date: this.today, method: 'Dinheiro' };

  /** Quanto ainda fica devendo com o valor digitado (para mostrar antes de confirmar). */
  protected remainingAfterPayment(): number {
    const debt = this.paymentClient()?.openBalance ?? 0;
    return Math.max(0, Math.round((debt - (Number(this.paymentForm.amount) || 0)) * 100) / 100);
  }

  protected openPayment(client: Client): void {
    if (!this.appState.requirePermission(PERMISSION.ReceivablesSettle)) return;
    if ((client.openBalance ?? 0) <= 0) {
      this.appState.toastWarning(`${client.name} não tem dívida em aberto.`);
      return;
    }
    this.paymentForm = { amount: null, date: todayLocalIso(), method: 'Dinheiro' };
    this.paymentError.set(null);
    this.paymentClient.set(client);
  }

  protected closePayment(): void {
    if (!this.isSavingPayment()) this.paymentClient.set(null);
  }

  /** Preenche o valor com a dívida inteira. */
  protected payAll(): void {
    this.paymentForm.amount = this.paymentClient()?.openBalance ?? null;
  }

  protected savePayment(): void {
    // Enter repetido ou clique duplo: o primeiro envio ainda está em andamento.
    if (this.isSavingPayment()) return;
    const client = this.paymentClient();
    if (!client) return;
    const amount = Math.round((Number(this.paymentForm.amount) || 0) * 100) / 100;
    const debt = client.openBalance ?? 0;
    if (amount <= 0) {
      this.paymentError.set('Informe o valor pago.');
      return;
    }
    if (amount - debt > 0.004) {
      this.paymentError.set(`O valor passa da dívida (${this.formatCurrency(debt)}).`);
      return;
    }
    if (!this.paymentForm.date) {
      this.paymentError.set('Informe a data do pagamento.');
      return;
    }
    if (this.paymentForm.date > todayLocalIso()) {
      this.paymentError.set('A data do pagamento não pode ser no futuro.');
      return;
    }

    this.paymentError.set(null);
    this.isSavingPayment.set(true);
    this.api
      .registerClientPayment(client.id, { amount, paymentDate: this.paymentForm.date, method: this.paymentForm.method })
      .subscribe({
        next: (result) => {
          this.isSavingPayment.set(false);
          this.paymentClient.set(null);
          this.clients.update((list) => list.map((c) => (c.id === result.client.id ? result.client : c)));
          // Histórico aberto do mesmo cliente: recarrega para mostrar a dívida e o pagamento novos.
          if (this.historyOpen() && this.history()?.client.id === client.id) {
            this.api.getClientHistory(client.id).subscribe((h) => this.history.set(h));
          }
          this.appState.triggerToast(
            result.remainingDebt > 0
              ? `Pagamento de ${this.formatCurrency(result.amountApplied)} registrado. ${client.name} ainda deve ${this.formatCurrency(result.remainingDebt)}.`
              : `Pagamento de ${this.formatCurrency(result.amountApplied)} registrado. ${client.name} quitou a dívida!`,
            'success',
          );
        },
        error: (err: { status?: number; error?: { message?: string } }) => {
          this.isSavingPayment.set(false);
          if (err?.status === 403) return; // o interceptor já avisa que falta permissão
          this.paymentError.set(err?.error?.message ?? 'Não foi possível registrar o pagamento. Tente novamente.');
        },
      });
  }

  protected paymentLabel(mode: string): string {
    const labels: Record<string, string> = {
      pix: 'Pix',
      dinheiro: 'Dinheiro',
      debito: 'Débito',
      credito_vista: 'Crédito à vista',
      parcelado: 'Crédito parcelado',
      a_prazo: 'A prazo',
    };
    return labels[mode] ?? mode;
  }

  protected frequencyLabel(client: Client): string {
    return client.frequencyDays == null ? 'Poucas compras para calcular' : `A cada ${client.frequencyDays} dias, em média`;
  }

  protected openNewClientModal(): void {
    if (!this.appState.requirePermission(PERMISSION.ClientsCreate)) return;
    this.isEditing.set(false);
    this.form = emptyForm();
    this.isModalOpen.set(true);
  }

  protected openEditClientModal(client: Client): void {
    if (!this.appState.requirePermission(PERMISSION.ClientsEdit)) return;
    this.isEditing.set(true);
    this.form = {
      id: client.id,
      name: client.name,
      document: client.document,
      phone: client.phone,
      email: client.email || '',
      type: client.type,
      creditLimit: client.creditLimit,
      favoriteCuts: client.favoriteCuts,
      notes: client.notes || '',
    };
    this.isModalOpen.set(true);
  }

  protected closeModal(): void {
    this.isModalOpen.set(false);
  }

  protected saveClient(): void {
    if (!this.form.name.trim()) {
      this.appState.triggerToast('Informe o nome do cliente antes de salvar.');
      return;
    }
    if (!this.form.document.trim()) {
      this.appState.triggerToast('Informe o CPF/CNPJ do cliente antes de salvar.');
      return;
    }

    this.api
      .saveClient({
        id: this.form.id,
        name: this.form.name,
        document: this.form.document,
        phone: this.form.phone,
        email: this.form.email,
        type: this.form.type,
        creditLimit: this.form.creditLimit,
        favoriteCuts: this.form.favoriteCuts,
        notes: this.form.notes,
      })
      .subscribe({
        next: () => {
          this.refresh();
          this.isModalOpen.set(false);
          this.appState.triggerToast(
            this.isEditing() ? 'Cliente atualizado com sucesso.' : 'Cliente cadastrado com sucesso.',
          );
        },
        error: () => this.appState.triggerToast('Não foi possível salvar o cliente. Tente novamente.'),
      });
  }

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pager = createPager(() => this.filteredClients());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerPurchases = createPager(() => this.history()?.purchases ?? []);
}
