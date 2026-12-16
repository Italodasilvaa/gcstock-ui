import { lineTotal, roundMoney } from '../../core/utils/money';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { ApiDataService } from '../../core/services/api-data';
import { PERMISSION } from '../../core/models/permissions';
import { AppStateService } from '../../core/services/app-state';
import { ProductItem, PurchaseEntry } from '../../core/models/models';
import { DateRange, emptyDateRange, isWithinDateRange } from '../../core/utils/date-range';
import { DateRangeFilter } from '../../shared/date-range-filter/date-range-filter';
import { createPager } from '../../shared/pagination/pager';
import { Paginator } from '../../shared/pagination/paginator';

/** Valor especial do <select> de produto que abre o mini-formulário de cadastro rápido. */
const NEW_PRODUCT_OPTION = '__new__';

/** Hoje no fuso local (toISOString usaria UTC e viraria o dia seguinte à noite). */
function todayLocalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface PurchaseFormModel {
  /** yyyy-MM-dd — data em que a mercadoria chegou; vira a data do lote no estoque e a emissão da conta a pagar. */
  entryDate: string;
  supplierName: string;
  supplierCnpj: string;
  supplierCity: string;
  supplierSif: string;
  nfeNumber: string;
  nfeSeries: string;
  shippingCost: number;
  paymentCondition: string;
  paymentMode: PurchaseEntry['paymentMode'];
}

interface PurchaseFormItemRow {
  productId: string;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  unitCost: number;
  lotNumber: string;
  expiryDate: string;
  isPerishable: boolean;
  /** Quando true, o produto ainda não existe no catálogo e será criado automaticamente ao salvar a entrada. */
  isNewProduct: boolean;
  newCategory: string;
  newSellingPrice: number;
}

function emptyForm(): PurchaseFormModel {
  return {
    entryDate: todayLocalIso(),
    supplierName: '',
    supplierCnpj: '',
    supplierCity: '',
    supplierSif: '',
    nfeNumber: '',
    nfeSeries: 'Série 1',
    shippingCost: 0,
    paymentCondition: '',
    paymentMode: 'a_prazo',
  };
}

function emptyItemRow(): PurchaseFormItemRow {
  return {
    productId: '',
    name: '',
    code: '',
    unit: 'kg',
    quantity: 0,
    unitCost: 0,
    lotNumber: '',
    expiryDate: '',
    isPerishable: true,
    isNewProduct: false,
    newCategory: '',
    newSellingPrice: 0,
  };
}

@Component({
  selector: 'app-compras',
  imports: [FormsModule, DatePipe, DateRangeFilter, Paginator],
  templateUrl: './compras.html',
})
export class Compras {
  private readonly api = inject(ApiDataService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }

  protected readonly purchases = signal<PurchaseEntry[]>([]);
  protected readonly products = signal<ProductItem[]>([]);
  /** Sugestões para o campo Categoria ao cadastrar um produto novo pela nota. */
  protected readonly categoryNames = signal<string[]>([]);
  protected readonly today = todayLocalIso();
  protected readonly isModalOpen = signal(false);
  protected readonly isEditing = signal(false);
  /** Compra já paga: itens, valores, pagamento e data ficam travados (só fornecedor e nota podem ser corrigidos). */
  protected readonly lockedFinancials = signal(false);
  protected editingPurchaseId: string | null = null;

  // Cancelamento (motivo obrigatório) e devolução do fornecedor
  protected readonly cancelTarget = signal<PurchaseEntry | null>(null);
  protected cancelReason = '';
  protected readonly isCancelling = signal(false);
  protected readonly refundTarget = signal<PurchaseEntry | null>(null);
  protected refundAmount = 0;
  protected refundDate = todayLocalIso();
  protected refundNotes = '';
  protected readonly isRefunding = signal(false);
  protected readonly expandedPurchaseId = signal<string | null>(null);
  protected form: PurchaseFormModel = emptyForm();
  protected readonly formItems = signal<PurchaseFormItemRow[]>([]);
  protected readonly dateRange = signal<DateRange>(emptyDateRange());

  protected readonly filteredPurchases = computed(() =>
    this.purchases().filter((p) => isWithinDateRange(p.entryDate, this.dateRange())),
  );

  /** Compra cancelada continua na lista (histórico), mas não entra no total. */
  protected readonly filteredTotalAmount = computed(() =>
    roundMoney(
      this.filteredPurchases()
        .filter((p) => !p.isDeleted)
        .reduce((sum, p) => sum + this.purchaseTotal(p), 0),
    ),
  );

  /** Valor total da compra: itens + frete (o frete sai do caixa junto com a compra). */
  protected purchaseTotal(p: PurchaseEntry): number {
    return p.totalWithShipping || Math.round((p.totalAmount + (p.shippingCost || 0)) * 100) / 100;
  }

  /** Total do formulário: itens + frete. */
  protected formTotalWithShipping(): number {
    return Math.round((this.totalItemsAmount() + (Number(this.form.shippingCost) || 0)) * 100) / 100;
  }

  protected readonly totalItemsAmount = computed(() =>
    roundMoney(this.formItems().reduce((sum, item) => sum + this.itemSubtotal(item), 0)),
  );

  /** Peso total é sempre calculado a partir dos itens (soma da quantidade dos itens medidos em kg). */
  protected readonly totalWeightKg = computed(() =>
    this.formItems().reduce((sum, item) => sum + (item.unit === 'kg' ? item.quantity : 0), 0),
  );

  protected readonly paymentModeOptions: { value: PurchaseEntry['paymentMode']; label: string }[] = [
    { value: 'pix', label: 'Pix' },
    { value: 'dinheiro', label: 'Dinheiro' },
    { value: 'cartao', label: 'Cartão' },
    { value: 'a_prazo', label: 'A Prazo' },
  ];

  constructor() {
    this.refresh();
    this.api.getProducts().subscribe((list) => this.products.set(list));
    this.loadCategories();
  }

  private loadCategories(): void {
    this.api.getCategories().subscribe({
      next: (list) => this.categoryNames.set(list.map((c) => c.name)),
      error: (err) => {
        this.categoryNames.set([]);
        this.appState.notifyLoadError(err, 'as categorias');
      },
    });
  }

  private refresh(): void {
    this.api.getPurchases().subscribe((list) => this.purchases.set(list));
  }

  protected formatCurrency(value: number): string {
    return (value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  protected paymentStatusBadgeClass(status: PurchaseEntry['paymentStatus']): string {
    return status === 'pago'
      ? 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30'
      : 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
  }

  protected paymentStatusLabel(status: PurchaseEntry['paymentStatus']): string {
    return status === 'pago' ? 'Pago' : 'Pendente';
  }

  protected paymentModeLabel(mode: PurchaseEntry['paymentMode']): string {
    return this.paymentModeOptions.find((o) => o.value === mode)?.label ?? mode;
  }

  protected toggleExpand(purchase: PurchaseEntry): void {
    this.expandedPurchaseId.set(this.expandedPurchaseId() === purchase.id ? null : purchase.id);
  }

  protected openNewEntryModal(): void {
    if (!this.appState.requirePermission(PERMISSION.PurchasesCreate)) return;
    this.isEditing.set(false);
    this.lockedFinancials.set(false);
    this.editingPurchaseId = null;
    this.form = emptyForm();
    this.formItems.set([emptyItemRow()]);
    this.isModalOpen.set(true);
  }

  protected purchaseBadgeClass(purchase: PurchaseEntry): string {
    return purchase.isDeleted
      ? 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/30'
      : this.paymentStatusBadgeClass(purchase.paymentStatus);
  }

  protected purchaseBadgeLabel(purchase: PurchaseEntry): string {
    return purchase.isDeleted ? 'Cancelada' : this.paymentStatusLabel(purchase.paymentStatus);
  }

  /** Aviso sob o status de uma compra paga e cancelada: o dinheiro ainda não voltou (ou voltou só em parte). */
  protected refundLabel(purchase: PurchaseEntry): string | null {
    if (purchase.refundStatus === 'pendente') return 'Devolução pendente';
    if (purchase.refundStatus === 'parcial') return 'Devolução parcial';
    return null;
  }

  protected canRegisterRefund(purchase: PurchaseEntry): boolean {
    return (
      purchase.isDeleted &&
      (purchase.refundStatus === 'pendente' || purchase.refundStatus === 'parcial') &&
      this.appState.can(PERMISSION.PurchasesEdit)
    );
  }

  /** Compra nunca é apagada: cancelar exige a permissão "compras.excluir" e um motivo, e fica no histórico. */
  protected openCancelModal(purchase: PurchaseEntry): void {
    if (!this.appState.requirePermission(PERMISSION.PurchasesDelete)) return;
    this.cancelReason = '';
    this.cancelTarget.set(purchase);
  }

  protected closeCancelModal(): void {
    if (!this.isCancelling()) this.cancelTarget.set(null);
  }

  protected confirmCancel(): void {
    const purchase = this.cancelTarget();
    const reason = this.cancelReason.trim();
    if (!purchase || !reason) return;

    this.isCancelling.set(true);
    this.api.cancelPurchase(purchase.id, reason).subscribe({
      next: () => {
        this.isCancelling.set(false);
        this.cancelTarget.set(null);
        this.refresh();
        this.appState.triggerToast(`Pedido ${purchase.orderCode} cancelado.`);
      },
      error: (err: HttpErrorResponse) => {
        this.isCancelling.set(false);
        if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível cancelar o pedido.');
      },
    });
  }

  protected openRefundModal(purchase: PurchaseEntry): void {
    if (!this.appState.requirePermission(PERMISSION.PurchasesEdit)) return;
    this.refundAmount = Math.max(0, Math.round((this.purchaseTotal(purchase) - purchase.refundedAmount) * 100) / 100);
    this.refundDate = todayLocalIso();
    this.refundNotes = '';
    this.refundTarget.set(purchase);
  }

  protected closeRefundModal(): void {
    if (!this.isRefunding()) this.refundTarget.set(null);
  }

  protected confirmRefund(): void {
    const purchase = this.refundTarget();
    if (!purchase || !(this.refundAmount > 0)) return;

    this.isRefunding.set(true);
    this.api
      .registerPurchaseRefund(purchase.id, {
        amount: this.refundAmount,
        date: this.refundDate || null,
        notes: this.refundNotes.trim() || null,
      })
      .subscribe({
        next: () => {
          this.isRefunding.set(false);
          this.refundTarget.set(null);
          this.refresh();
          this.appState.triggerToast(`Devolução registrada na compra ${purchase.orderCode}.`);
        },
        error: (err: HttpErrorResponse) => {
          this.isRefunding.set(false);
          if (err.status !== 403) this.appState.triggerToast(err.error?.message ?? 'Não foi possível registrar a devolução.');
        },
      });
  }

  protected canEditPurchases(): boolean {
    return this.appState.can(PERMISSION.PurchasesEdit);
  }

  protected openEditEntryModal(purchase: PurchaseEntry): void {
    if (!this.canEditPurchases()) {
      this.appState.triggerToast('Você não tem permissão para editar pedidos de compra.');
      return;
    }
    this.isEditing.set(true);
    this.lockedFinancials.set(purchase.paymentStatus === 'pago');
    this.editingPurchaseId = purchase.id;
    this.form = {
      entryDate: purchase.entryDate?.slice(0, 10) || todayLocalIso(),
      supplierName: purchase.supplierName,
      supplierCnpj: purchase.supplierCnpj,
      supplierCity: purchase.supplierCity,
      supplierSif: purchase.supplierSif,
      nfeNumber: purchase.nfeNumber,
      nfeSeries: purchase.nfeSeries,
      shippingCost: purchase.shippingCost,
      paymentCondition: purchase.paymentCondition,
      paymentMode: purchase.paymentMode,
    };
    this.formItems.set(
      purchase.items.length > 0
        ? purchase.items.map((item) => ({
            productId: item.productId ?? '',
            name: item.name,
            code: item.code,
            unit: item.unit,
            quantity: item.quantity,
            unitCost: item.unitCost,
            lotNumber: item.lotNumber,
            expiryDate: item.expiryDate ?? '',
            isPerishable: item.isPerishable,
            isNewProduct: false,
            newCategory: '',
            newSellingPrice: 0,
          }))
        : [emptyItemRow()],
    );
    this.isModalOpen.set(true);
  }

  protected closeModal(): void {
    this.isModalOpen.set(false);
  }

  protected addItemRow(): void {
    this.formItems.set([...this.formItems(), emptyItemRow()]);
  }

  protected removeItemRow(index: number): void {
    this.formItems.set(this.formItems().filter((_, i) => i !== index));
  }

  protected readonly newProductOption = NEW_PRODUCT_OPTION;

  /** Ao escolher um produto do catálogo, pré-preenche nome/código/unidade/custo/perecibilidade. */
  protected onProductSelected(row: PurchaseFormItemRow, productId: string): void {
    if (productId === NEW_PRODUCT_OPTION) {
      row.productId = '';
      row.isNewProduct = true;
      row.name = '';
      row.code = '';
      this.touchItems();
      return;
    }

    row.productId = productId;
    row.isNewProduct = false;
    const product = this.products().find((p) => p.id === productId);
    if (product) {
      row.name = product.name;
      row.code = product.code;
      row.unit = product.unit;
      row.unitCost = product.costPrice;
      row.isPerishable = product.isPerishable;
    }
    this.touchItems();
  }

  /** Volta o item para o modo de busca no catálogo, descartando os dados do produto novo digitados. */
  protected cancelNewProduct(row: PurchaseFormItemRow): void {
    row.isNewProduct = false;
    row.name = '';
    row.newCategory = '';
    row.newSellingPrice = 0;
    this.touchItems();
  }

  /**
   * `formItems` é um array de objetos editados por mutação direta (via ngModel); como os `computed()`
   * de totais só reavaliam quando a referência do signal muda, isso força esse "toque" após cada edição.
   */
  protected touchItems(): void {
    this.formItems.update((items) => [...items]);
  }

  /** Mesma conta da API: quantidade × custo arredondado ao centavo (a API recalcula e não aceita o valor da tela). */
  protected itemSubtotal(row: PurchaseFormItemRow): number {
    return lineTotal(Number(row.unitCost) || 0, Number(row.quantity) || 0);
  }

  protected saveEntry(): void {
    if (!this.form.supplierName.trim()) {
      this.appState.triggerToast('Informe o nome do fornecedor antes de salvar.');
      return;
    }

    if (!this.form.entryDate) {
      this.appState.triggerToast('Informe a data da entrada da mercadoria.');
      return;
    }

    if (this.form.entryDate > todayLocalIso()) {
      this.appState.triggerToast('A data da entrada não pode ser no futuro.');
      return;
    }

    const validItems = this.formItems().filter(
      (item) => (item.productId || (item.isNewProduct && item.name.trim())) && item.quantity > 0,
    );
    if (validItems.length === 0) {
      this.appState.triggerToast('Selecione ou cadastre ao menos um produto e informe a quantidade recebida.');
      return;
    }

    const newProductRows = validItems.filter((item) => item.isNewProduct && !item.productId);
    if (newProductRows.length === 0) {
      this.submitPurchase(validItems);
      return;
    }

    // Cadastra primeiro os produtos que ainda não existem no catálogo; a compra só é enviada
    // depois que todos têm um productId real, pra somar certinho ao estoque de cada um.
    forkJoin(
      newProductRows.map((row) =>
        this.api.saveProduct({
          name: row.name.trim(),
          category: row.newCategory.trim() || undefined,
          unit: row.unit as ProductItem['unit'],
          stock: 0,
          costPrice: row.unitCost,
          sellingPrice: row.newSellingPrice || row.unitCost,
          isPerishable: row.isPerishable,
        }),
      ),
    ).subscribe({
      next: (createdProducts) => {
        createdProducts.forEach((product, i) => {
          const row = newProductRows[i];
          row.productId = product.id;
          row.code = product.code;
          row.isNewProduct = false;
        });
        this.api.getProducts().subscribe((list) => this.products.set(list));
        this.loadCategories();
        this.submitPurchase(validItems);
      },
      error: () => this.appState.triggerToast('Não foi possível cadastrar os novos produtos. Tente novamente.'),
    });
  }

  private submitPurchase(validItems: PurchaseFormItemRow[]): void {
    const payload = {
      entryDate: this.form.entryDate || todayLocalIso(),
      supplierName: this.form.supplierName,
      supplierCnpj: this.form.supplierCnpj,
      supplierCity: this.form.supplierCity,
      supplierSif: this.form.supplierSif,
      nfeNumber: this.form.nfeNumber,
      nfeSeries: this.form.nfeSeries,
      itemsCount: validItems.length,
      totalWeightKg: this.totalWeightKg(),
      totalAmount: this.totalItemsAmount(),
      shippingCost: this.form.shippingCost,
      paymentCondition: this.form.paymentCondition,
      paymentMode: this.form.paymentMode,
      items: validItems.map((item) => ({
        // O id do item é gerado pela API; não é enviado. Todos os itens chegam aqui com productId real
        // (produtos novos são cadastrados antes, em saveEntry).
        productId: item.productId,
        name: item.name,
        code: item.code,
        quantity: item.quantity,
        unit: item.unit,
        unitCost: item.unitCost,
        subtotal: this.itemSubtotal(item),
        expiryDate: item.expiryDate || null,
        lotNumber: item.lotNumber,
        isPerishable: item.isPerishable,
      })),
    };

    const request$ =
      this.isEditing() && this.editingPurchaseId
        ? this.api.updatePurchase(this.editingPurchaseId, payload)
        : this.api.savePurchase(payload);

    request$.subscribe({
      next: () => {
        this.refresh();
        this.isModalOpen.set(false);
        this.appState.triggerToast(
          this.isEditing()
            ? 'Entrada de compra atualizada e o estoque foi recalculado com sucesso.'
            : 'Entrada de compra registrada e somada ao estoque com sucesso.',
        );
      },
      error: (err: HttpErrorResponse) =>
        this.appState.triggerToast(
          err.status === 403
            ? 'Você não tem permissão para editar pedidos de compra.'
            : (err.error?.message ??
              (this.isEditing()
              ? 'Não foi possível atualizar a entrada. Tente novamente.'
              : 'Não foi possível registrar a entrada. Tente novamente.')),
        ),
    });
  }

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pager = createPager(() => this.filteredPurchases());
}
