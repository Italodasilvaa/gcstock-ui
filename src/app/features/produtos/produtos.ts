import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiDataService } from '../../core/services/api-data';
import { ConfirmService } from '../../core/services/confirm.service';
import { AppStateService } from '../../core/services/app-state';
import { PERMISSION } from '../../core/models/permissions';
import { ProductCategory, ProductCostHistoryEntry, ProductItem, priceFromMarkup } from '../../core/models/models';
import { resizeImageToJpeg } from '../../core/utils/image-resize';
import { createPager } from '../../shared/pagination/pager';
import { Paginator } from '../../shared/pagination/paginator';

interface ProductFormModel {
  id?: string;
  name: string;
  sku: string;
  category: string;
  unit: ProductItem['unit'];
  stock: number;
  minStock: number;
  costPrice: number;
  sellingPrice: number;
  /** Margem sobre o custo (%): preenchida, o preço de venda sai sozinho do custo (e se atualiza a cada nota). */
  markupPercent: number | null;
  isPerishable: boolean;
  alertDays: number;
  storageTemp: string;
  nearestExpiry: string;
  lotNumber: string;
  supplier: string;
  imageUrl: string;
}

/** Maior lado da foto enviada ao storage — reduz o tamanho sem perder qualidade nos cards. */
const MAX_IMAGE_SIDE = 800;

/** Saldo e custo como estavam ao abrir a edição: só vão para a API se a pessoa mudar (senão vendas e compras feitas nesse meio-tempo seriam desfeitas). */
interface OriginalValues {
  stock: number;
  costPrice: number;
}

function emptyForm(): ProductFormModel {
  return {
    name: '',
    sku: '',
    category: 'Carnes Bovinas',
    unit: 'kg',
    stock: 0,
    minStock: 0,
    costPrice: 0,
    sellingPrice: 0,
    markupPercent: null,
    isPerishable: true,
    alertDays: 3,
    storageTemp: '-2°C a 2°C',
    nearestExpiry: '',
    lotNumber: '',
    supplier: '',
    imageUrl: '',
  };
}

@Component({
  selector: 'app-produtos',
  imports: [FormsModule, DatePipe, Paginator],
  templateUrl: './produtos.html',
})
export class Produtos {
  private readonly api = inject(ApiDataService);
  private readonly confirmDialog = inject(ConfirmService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }

  /** Custo e margem ficam só para quem cadastra/edita produtos (e o administrador); a consulta é livre a todos. */
  protected readonly canSeeCost = computed(
    () => this.appState.isAdmin() || this.appState.canAny(PERMISSION.ProductsCreate, PERMISSION.ProductsEdit),
  );

  protected readonly products = signal<ProductItem[]>([]);
  protected readonly isUploadingImage = signal(false);
  protected readonly searchTerm = signal('');
  protected readonly categoryFilter = signal('todas');

  constructor() {
    this.refresh();
  }

  protected readonly isModalOpen = signal(false);
  protected readonly isEditing = signal(false);
  protected form: ProductFormModel = emptyForm();
  private original: OriginalValues | null = null;

  // Histórico de custo médio do produto
  protected readonly costHistoryProduct = signal<ProductItem | null>(null);
  protected readonly costHistory = signal<ProductCostHistoryEntry[]>([]);
  protected readonly isLoadingCostHistory = signal(false);

  protected openCostHistory(product: ProductItem): void {
    this.costHistoryProduct.set(product);
    this.costHistory.set([]);
    this.isLoadingCostHistory.set(true);
    this.api.getProductCostHistory(product.id).subscribe({
      next: (rows) => {
        this.costHistory.set(rows);
        this.isLoadingCostHistory.set(false);
      },
      error: () => {
        this.isLoadingCostHistory.set(false);
        this.appState.triggerToast('Não foi possível carregar o histórico de custo.');
      },
    });
  }

  protected closeCostHistory(): void {
    this.costHistoryProduct.set(null);
  }

  /** Custo unitário com até 4 casas (o custo médio é guardado com 4), sem zeros à direita desnecessários além dos centavos. */
  protected formatCost(value: number): string {
    return (value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  protected costSourceLabel(source: ProductCostHistoryEntry['source']): string {
    switch (source) {
      case 'compra':
        return 'Compra';
      case 'edicao_compra':
        return 'Edição de compra';
      case 'cancelamento_compra':
        return 'Cancelamento de compra';
      case 'ajuste_manual':
        return 'Ajuste manual';
    }
  }

  private readonly registeredCategories = signal<ProductCategory[]>([]);

  /** Categorias cadastradas (na ordem definida no PDV) + qualquer categoria de produto ainda não cadastrada. */
  protected readonly categories = computed(() => {
    const names = this.registeredCategories().map((c) => c.name);
    const extras = this.products()
      .map((p) => p.category)
      .filter((name) => name && !names.includes(name));
    return Array.from(new Set([...names, ...extras.sort((a, b) => a.localeCompare(b))]));
  });

  protected readonly filteredProducts = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const category = this.categoryFilter();

    return this.products().filter((p) => {
      const matchesTerm =
        !term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term) || p.code.toLowerCase().includes(term);
      const matchesCategory = category === 'todas' || p.category === category;
      return matchesTerm && matchesCategory;
    });
  });

  private refresh(): void {
    this.api.getProducts().subscribe((list) => this.products.set(list));
    this.api.getCategories().subscribe((list) => this.registeredCategories.set(list));
  }

  protected formatCurrency(value: number): string {
    return (value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  protected isLowStock(product: ProductItem): boolean {
    return product.stock < product.minStock;
  }

  protected expiryBadgeClass(status: ProductItem['expiryStatus']): string {
    switch (status) {
      case 'vencido':
        return 'bg-[#ba1a1a]/10 text-[#ba1a1a] border border-[#ba1a1a]/30';
      case 'critico':
        return 'bg-[#f59e0b]/10 text-[#f59e0b] border border-[#f59e0b]/30';
      default:
        return 'bg-[#4caf50]/10 text-[#4caf50] border border-[#4caf50]/30';
    }
  }

  protected expiryStatusLabel(status: ProductItem['expiryStatus']): string {
    switch (status) {
      case 'vencido':
        return 'Vencido';
      case 'critico':
        return 'Crítico';
      case 'longo':
        return 'Longo prazo';
      default:
        return 'Normal';
    }
  }

  protected openNewProductModal(): void {
    if (!this.appState.requirePermission(PERMISSION.ProductsCreate)) return;
    this.isEditing.set(false);
    this.original = null;
    this.form = emptyForm();
    this.isModalOpen.set(true);
  }

  protected openEditProductModal(product: ProductItem): void {
    if (!this.appState.requirePermission(PERMISSION.ProductsEdit)) return;
    this.isEditing.set(true);
    this.original = { stock: product.stock, costPrice: product.costPrice };
    this.form = {
      id: product.id,
      name: product.name,
      sku: product.sku,
      category: product.category,
      unit: product.unit,
      stock: product.stock,
      minStock: product.minStock,
      costPrice: product.costPrice,
      sellingPrice: product.sellingPrice,
      markupPercent: product.markupPercent ?? null,
      isPerishable: product.isPerishable,
      alertDays: product.alertDays,
      storageTemp: product.storageTemp,
      nearestExpiry: product.nearestExpiry,
      lotNumber: product.lotNumber,
      supplier: product.supplier,
      imageUrl: product.imageUrl ?? '',
    };
    this.isModalOpen.set(true);
  }

  /** Reduz a foto no navegador e envia ao storage (R2) pela API; o formulário guarda só a URL pública. */
  protected async onImageFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.appState.triggerToast('Selecione um arquivo de imagem (JPG, PNG, etc.).');
      return;
    }

    this.isUploadingImage.set(true);
    try {
      const resized = await resizeImageToJpeg(file, MAX_IMAGE_SIDE);
      this.api.uploadFile(resized, 'produtos').subscribe({
        next: (uploaded) => {
          this.form.imageUrl = uploaded.url;
          this.isUploadingImage.set(false);
        },
        error: (err) => {
          this.isUploadingImage.set(false);
          // Mostra o motivo que a API devolve (armazenamento recusou, sem permissão, arquivo inválido...).
          this.appState.triggerToast(err?.error?.message ?? `Não foi possível enviar a imagem (erro ${err?.status ?? '?'}). Tente novamente.`);
        },
      });
    } catch {
      this.isUploadingImage.set(false);
      this.appState.triggerToast('Não foi possível ler essa imagem.');
    }
  }

  protected closeModal(): void {
    this.isModalOpen.set(false);
  }

  /**
   * Calcula dias restantes e status de validade a partir da data informada
   * no formulário, mantendo os badges da listagem coerentes com o cadastro.
   */
  private computeExpiryMeta(dateStr: string): {
    expiryDaysRemaining: number;
    expiryStatus: ProductItem['expiryStatus'];
  } {
    const parsed = new Date(dateStr);
    if (!dateStr || isNaN(parsed.getTime())) {
      return { expiryDaysRemaining: 999, expiryStatus: 'longo' };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    parsed.setHours(0, 0, 0, 0);
    const diffDays = Math.round((parsed.getTime() - today.getTime()) / 86400000);

    let status: ProductItem['expiryStatus'];
    if (diffDays < 0) status = 'vencido';
    else if (diffDays <= 7) status = 'critico';
    else if (diffDays <= 180) status = 'normal';
    else status = 'longo';

    return { expiryDaysRemaining: diffDays, expiryStatus: status };
  }

  /** O produto calcula o preço pela margem (campo preenchido com valor acima de zero). */
  protected usesMarkup(): boolean {
    return Number(this.form.markupPercent) > 0;
  }

  /** Preço que a margem dá com o custo do formulário (o mesmo cálculo da API). */
  protected markupPreview(): number {
    return priceFromMarkup(Number(this.form.costPrice) || 0, Number(this.form.markupPercent) || 0);
  }

  protected saveProduct(): void {
    if (this.isUploadingImage()) {
      this.appState.triggerToast('Aguarde o envio da imagem terminar.');
      return;
    }
    if (!this.form.name.trim() || !this.form.sku.trim()) {
      this.appState.triggerToast('Informe nome e SKU do produto antes de salvar.');
      return;
    }

    // Validade é opcional: normalmente vem dos lotes lançados em Compras. Vazia = não envia (a API mantém/define).
    const stock = Number(this.form.stock) || 0;
    const costPrice = Number(this.form.costPrice) || 0;
    const original = this.original;
    // Na edição, saldo e custo só seguem se mudaram. O saldo leva junto o que a tela mostrava: se mudou nesse meio-tempo, a API recusa.
    const stockFields = !original
      ? { stock }
      : stock !== original.stock
        ? { stock, expectedStock: original.stock }
        : {};
    const costFields = !original || costPrice !== original.costPrice ? { costPrice } : {};

    const expiryFields = this.form.nearestExpiry
      ? { nearestExpiry: this.form.nearestExpiry, ...this.computeExpiryMeta(this.form.nearestExpiry) }
      : {};

    this.api
      .saveProduct({
        id: this.form.id,
        name: this.form.name.trim(),
        sku: this.form.sku.trim().toUpperCase(),
        category: this.form.category.trim() || 'Carnes Bovinas',
        unit: this.form.unit,
        ...stockFields,
        minStock: Number(this.form.minStock) || 0,
        ...costFields,
        // Com margem, a API calcula o preço pelo custo; 0 = preço à mão.
        sellingPrice: (this.usesMarkup() && this.markupPreview()) || Number(this.form.sellingPrice) || 0,
        markupPercent: this.usesMarkup() ? Number(this.form.markupPercent) : 0,
        isPerishable: this.form.isPerishable,
        alertDays: Number(this.form.alertDays) || 0,
        storageTemp: this.form.storageTemp.trim(),
        ...expiryFields,
        lotNumber: this.form.lotNumber.trim(),
        supplier: this.form.supplier.trim(),
        imageUrl: this.form.imageUrl.trim(),
      })
      .subscribe({
        next: () => {
          this.refresh();
          this.isModalOpen.set(false);
          this.appState.triggerToast(
            this.isEditing() ? 'Produto atualizado com sucesso.' : 'Produto cadastrado com sucesso.',
          );
        },
        error: (err: { error?: { message?: string } }) =>
          this.appState.triggerToast(err.error?.message ?? 'Não foi possível salvar o produto. Tente novamente.'),
      });
  }

  protected async removeProduct(product: ProductItem): Promise<void> {
    if (!this.appState.requirePermission(PERMISSION.ProductsDelete)) return;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir produto?',
      message: 'O produto e os lotes dele saem do estoque. Esta ação não pode ser desfeita.',
      detail: product.name,
      confirmLabel: 'Excluir',
      tone: 'danger',
    });
    if (!confirmed) return;

    this.api.deleteProduct(product.id).subscribe({
      next: () => {
        this.refresh();
        this.appState.triggerToast('Produto excluído com sucesso.');
      },
      error: () => this.appState.triggerToast('Não foi possível excluir o produto. Tente novamente.'),
    });
  }

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pager = createPager(() => this.filteredProducts());

  /** Paginação da lista (15, 30, 50 ou 100 por página). Declarada por último: depende dos filtros acima. */
  protected readonly pagerHistory = createPager(() => this.costHistory());
}
