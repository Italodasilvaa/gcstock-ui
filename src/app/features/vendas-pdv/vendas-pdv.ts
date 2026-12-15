import { lineTotal, roundMoney } from '../../core/utils/money';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiDataService } from '../../core/services/api-data';
import { CashSelectionService } from '../../core/services/cash-selection';
import { CartBridgeService } from '../../core/services/cart-bridge';
import { AppStateService } from '../../core/services/app-state';
import { PERMISSION } from '../../core/models/permissions';
import { todayLocalIso } from '../../core/utils/date-range';
import { IconPicker } from '../../shared/icon-picker/icon-picker';
import {
  CashPoint,
  BarbecueKit,
  CartItem,
  Client,
  PaymentFeeSetting,
  ProductCategory,
  ProductItem,
  StockBatch,
} from '../../core/models/models';

/** 'todos', 'kits' ou o id de uma categoria de produto cadastrada. */
type CategoryFilter = string;
type PaymentMode = 'pix' | 'dinheiro' | 'debito' | 'credito_vista' | 'parcelado' | 'a_prazo';

interface CatalogEntry {
  id: string;
  kind: 'produto' | 'kit';
  name: string;
  price: number;
  unit: string;
  description: string;
  imageUrl: string;
  category: string;
  stockLabel: string;
  /** Saldo disponível (produto: estoque; kit: kits disponíveis). A venda não pode passar disso. */
  stock: number;
}

interface PaymentOption {
  /** Id da taxa cadastrada em Configurações. */
  id: string;
  mode: PaymentMode;
  label: string;
  subtitle: string;
  icon: string;
  feePercent: number;
  fixedFee: number;
}

interface SaleSummary {
  saleId: string;
  receiptNumber: string;
  total: number;
  netAmount: number;
  feeAmount: number;
  paymentLabel: string;
  itemsCount: number;
  clientName?: string;
  dueDateLabel?: string;
}

/** Deduz a modalidade que o backend espera a partir do nome do método cadastrado em Configurações. */
function inferPaymentMode(method: string): PaymentMode {
  const name = method
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  if (name.includes('pix')) return 'pix';
  if (name.includes('dinheiro') || name.includes('especie')) return 'dinheiro';
  if (name.includes('debito')) return 'debito';
  if (name.includes('parcel')) return 'parcelado';
  if (name.includes('credito')) return 'credito_vista';
  if (name.includes('prazo') || name.includes('fiado') || name.includes('boleto')) return 'a_prazo';
  return 'dinheiro';
}

/** Linha editável do modal de categorias; id vazio = categoria nova ainda não salva. */
interface CategoryDraft {
  id: string;
  name: string;
  icon: string;
  originalName: string;
  originalIcon: string;
}

function toPaymentOption(fee: PaymentFeeSetting): PaymentOption {
  return {
    id: fee.id,
    mode: inferPaymentMode(fee.method),
    label: fee.method,
    subtitle: fee.subtitle,
    icon: fee.icon || 'payments',
    feePercent: fee.feePercent,
    fixedFee: fee.fixedFee ?? 0,
  };
}

@Component({
  selector: 'app-vendas-pdv',
  imports: [FormsModule, IconPicker, RouterLink],
  templateUrl: './vendas-pdv.html',
})
export class VendasPdv implements OnInit {
  private readonly api = inject(ApiDataService);
  private readonly cartBridge = inject(CartBridgeService);
  private readonly appState = inject(AppStateService);
  protected readonly PERMISSION = PERMISSION;

  protected can(permission: string): boolean {
    return this.appState.can(permission);
  }

  protected readonly paymentOptions = signal<PaymentOption[]>([]);

  private readonly products = signal<ProductItem[]>([]);
  private readonly kits = signal<BarbecueKit[]>([]);
  private readonly batches = signal<StockBatch[]>([]);

  /** Lotes com saldo de um produto (só lotes de verdade, não a linha "Sem lote"), para escolher de qual sai a venda. */
  protected lotsFor(productId: string): StockBatch[] {
    return this.batches()
      // Lote vencido não pode ser vendido: não aparece para escolha (o servidor também recusa).
      .filter((b) => b.productId === productId && b.id !== b.productId && b.availableKg > 0 && b.status !== 'vencido')
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.orderCode.localeCompare(b.orderCode));
  }

  protected setItemLot(item: CartItem, lotId: string): void {
    this.cart.set(this.cart().map((i) => (i.id === item.id ? { ...i, lotId: lotId || null } : i)));
  }

  /** Lote escolhido não pode ter menos que a quantidade vendida (a API recusa, mas avisamos antes). */
  protected lotShortage(item: CartItem): boolean {
    if (!item.lotId) return false;
    const lot = this.batches().find((b) => b.id === item.lotId);
    return !!lot && item.quantity - lot.availableKg > 0.0001;
  }

  protected readonly cart = signal<CartItem[]>([]);
  protected readonly searchTerm = signal('');
  protected readonly categoryFilter = signal<CategoryFilter>('todos');
  protected readonly discount = signal<number>(0);
  protected readonly selectedPaymentId = signal<string | null>(null);
  protected readonly saleSummary = signal<SaleSummary | null>(null);
  /** No celular o carrinho abre como painel por cima do catálogo (no desktop ele fica sempre na lateral). */
  protected readonly isCartOpen = signal(false);

  /** Quanto do item já está no carrinho (0 se não está) — vira um selo no card do catálogo. */
  protected cartQuantity(id: string): number {
    return this.cart().find((item) => item.id === id)?.quantity ?? 0;
  }

  protected readonly clients = signal<Client[]>([]);
  protected readonly selectedClientId = signal<string | null>(null);
  protected readonly dueDate = signal<string>(this.defaultDueDate());
  protected readonly passFeeToCustomer = signal(true);
  protected readonly minDueDate = this.todayIso();
  /** Parcelas do cartão parcelado ou da venda a prazo (1 a 12); nos demais pagamentos vale sempre 1. */
  protected readonly installments = signal(1);
  protected readonly installmentOptions = Array.from({ length: 12 }, (_, i) => i + 1);

  private readonly productCategories = signal<ProductCategory[]>([]);

  /** "Todos" e "Kits" são fixos; o resto vem das categorias cadastradas, na ordem definida. */
  protected readonly categories = computed<{ value: CategoryFilter; label: string; icon: string }[]>(() => [
    { value: 'todos', label: 'Todos', icon: 'apps' },
    { value: 'kits', label: 'Kits', icon: 'outdoor_grill' },
    ...this.productCategories().map((c) => ({ value: c.id, label: c.name, icon: c.icon || 'category' })),
  ]);

  protected readonly isCategoryEditorOpen = signal(false);
  protected readonly isSavingCategories = signal(false);
  protected readonly categoryDrafts = signal<CategoryDraft[]>([]);  private deletedCategoryIds: string[] = [];

  /** Tudo o que existe (com ou sem saldo) — usado para conferir o estoque ao somar no carrinho. */
  private readonly allEntries = computed<CatalogEntry[]>(() => {
    const kitEntries: CatalogEntry[] = this.kits().map((kit) => ({
      id: kit.id,
      kind: 'kit',
      name: kit.name,
      price: kit.suggestedPrice,
      unit: 'combo',
      description: kit.serveLabel,
      imageUrl: kit.imageUrl,
      category: 'Kit de Churrasco',
      stockLabel: `${kit.stockAvailable} kits disponíveis`,
      stock: kit.stockAvailable,
    }));

    const productEntries: CatalogEntry[] = this.products().map((product) => ({
      id: product.id,
      kind: 'produto',
      name: product.name,
      price: product.sellingPrice,
      unit: product.unit,
      description: product.category,
      imageUrl: product.imageUrl,
      category: product.category,
      stockLabel: `${product.stock} ${product.unit} em estoque`,
      stock: product.stock,
    }));

    return [...kitEntries, ...productEntries];
  });

  /** Só entra no PDV o que tem saldo para vender; item zerado some da tela até ter estoque de novo. */
  private readonly catalog = computed<CatalogEntry[]>(() => this.allEntries().filter((entry) => entry.stock > 0.0001));

  protected readonly filteredCatalog = computed<CatalogEntry[]>(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const category = this.categoryFilter();

    return this.catalog().filter((entry) => {
      const matchesSearch = !term || entry.name.toLowerCase().includes(term);
      const matchesCategory = this.matchesCategory(entry, category);
      return matchesSearch && matchesCategory;
    });
  });

  // Mesma conta da API (SalePricing): cada linha arredondada ao centavo, depois desconto, taxa e total arredondados.
  // Antes a tela arredondava diferente e a venda podia ser recusada ("O valor da venda mudou") ou cobrar 1 centavo a mais.
  protected readonly subtotal = computed(() =>
    roundMoney(this.cart().reduce((acc, item) => acc + lineTotal(item.price, item.quantity), 0)),
  );

  protected readonly totalItems = computed(() =>
    Math.round(this.cart().reduce((acc, item) => acc + item.quantity, 0) * 1000) / 1000,
  );

  protected readonly totalAfterDiscount = computed(() => Math.max(roundMoney(this.subtotal() - this.discount()), 0));

  protected readonly activePaymentOption = computed<PaymentOption | null>(
    () =>
      this.paymentOptions().find((option) => option.id === this.selectedPaymentId()) ??
      this.paymentOptions()[0] ??
      null,
  );

  protected readonly paymentMode = computed<PaymentMode | null>(() => this.activePaymentOption()?.mode ?? null);

  protected readonly feeAmount = computed(() => {
    const option = this.activePaymentOption();
    const base = this.totalAfterDiscount();
    if (!option || base <= 0) return 0;
    return roundMoney((base * option.feePercent) / 100 + option.fixedFee);
  });

  /** Quando a taxa é repassada, o cliente paga o valor base + a taxa, e o lojista recebe o valor base integral. */
  protected readonly chargedTotal = computed(() =>
    this.passFeeToCustomer() ? roundMoney(this.totalAfterDiscount() + this.feeAmount()) : this.totalAfterDiscount(),
  );

  protected readonly netAmount = computed(() =>
    this.passFeeToCustomer() ? this.totalAfterDiscount() : roundMoney(this.totalAfterDiscount() - this.feeAmount()),
  );

  // ---- Caixa do dia: só vende com um caixa (gaveta) aberto.
  private readonly cashSelection = inject(CashSelectionService);
  private readonly destroyRef = inject(DestroyRef);
  /** undefined = ainda carregando ou API sem caixa do dia (não bloqueia). */
  protected readonly cashPoints = signal<CashPoint[] | undefined>(undefined);
  protected readonly openCashPoints = computed(() => (this.cashPoints() ?? []).filter((p) => p.active && p.openSession));
  /** Caixa em que este computador vende: o escolhido (se aberto) ou o único aberto. */
  protected readonly activeCashPoint = computed(() => {
    const open = this.openCashPoints();
    return open.find((p) => p.id === this.cashSelection.selectedId()) ?? (open.length === 1 ? open[0] : null);
  });
  protected readonly isCashClosed = computed(() => this.cashPoints() !== undefined && this.openCashPoints().length === 0);
  /** Mais de um caixa aberto e nenhum escolhido neste computador. */
  protected readonly needsCashChoice = computed(() => this.openCashPoints().length > 1 && !this.activeCashPoint());
  protected readonly canOpenCash = computed(() => this.appState.can(PERMISSION.CashRegisterOperate));
  /** Caixa que o botão "Abrir caixa" do aviso abre: o deste computador ou o primeiro ativo. */
  private readonly cashPointToOpen = computed(() => {
    const active = (this.cashPoints() ?? []).filter((p) => p.active);
    return active.find((p) => p.id === this.cashSelection.selectedId()) ?? active[0] ?? null;
  });
  protected readonly cashOpenedTime = computed(() => {
    const session = this.activeCashPoint()?.openSession;
    return session ? new Date(session.openedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  });
  protected openingAmount = '';
  protected readonly isOpeningCash = signal(false);
  private cashPoll: ReturnType<typeof setInterval> | null = null;

  private loadCashPoints(): void {
    this.api.getCashPoints().subscribe({
      next: (points) => {
        this.cashPoints.set(points);
        const active = this.activeCashPoint();
        if (active && active.id !== this.cashSelection.selectedId()) this.cashSelection.select(active.id);
        this.updateCashPolling();
      },
      // Sem resposta do caixa (ex.: API antiga): não trava o PDV.
      error: () => this.cashPoints.set(undefined),
    });
  }

  /**
   * Confere o caixa sozinho (alguém pode abrir ou fechar em outro computador): a cada 15 s com o caixa fechado, para
   * liberar a venda assim que abrirem, e a cada 30 s com ele aberto, para saber se fecharam.
   */
  private updateCashPolling(): void {
    const interval = this.isCashClosed() ? 15000 : 30000;
    if (this.cashPoll && this.cashPollInterval === interval) return;
    if (this.cashPoll) clearInterval(this.cashPoll);
    this.cashPollInterval = interval;
    this.cashPoll = setInterval(() => this.loadCashPoints(), interval);
  }

  private cashPollInterval = 0;

  /** Voltou para esta aba/janela: confere o caixa na hora. */
  private readonly onPageVisible = () => {
    if (document.visibilityState === 'visible') this.loadCashPoints();
  };

  protected chooseCashPoint(id: string): void {
    this.cashSelection.select(id);
  }

  protected openCashRegister(): void {
    if (!this.appState.requirePermission(PERMISSION.CashRegisterOperate)) return;
    const point = this.cashPointToOpen();
    if (!point) return;
    const text = this.openingAmount.trim().replace(/\s/g, '');
    const amount = text === '' ? 0 : Number(text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text);
    if (!Number.isFinite(amount) || amount < 0) {
      this.appState.toastWarning('Informe o troco inicial (pode ser zero).');
      return;
    }
    this.isOpeningCash.set(true);
    this.api.openCashRegister(point.id, amount).subscribe({
      next: () => {
        this.isOpeningCash.set(false);
        this.openingAmount = '';
        this.cashSelection.select(point.id);
        this.appState.triggerToast(`${point.name} aberto. Boas vendas!`, 'success');
        this.loadCashPoints();
      },
      error: (err: HttpErrorResponse) => {
        this.isOpeningCash.set(false);
        if (err.status === 403) return;
        this.appState.toastError(err.error?.message ?? 'Não foi possível abrir o caixa.');
        if (err.status === 409) this.loadCashPoints();
      },
    });
  }

  protected readonly selectedClient = computed(
    () => this.clients().find((c) => c.id === this.selectedClientId()) ?? null,
  );

  ngOnInit(): void {
    this.loadStock();
    this.loadCashPoints();
    document.addEventListener('visibilitychange', this.onPageVisible);
    this.destroyRef.onDestroy(() => {
      if (this.cashPoll) clearInterval(this.cashPoll);
      document.removeEventListener('visibilitychange', this.onPageVisible);
    });
    this.api.getClients().subscribe((list) => this.clients.set(list));
    this.loadCategories();
    this.api.getFees().subscribe({
      next: (fees) => this.paymentOptions.set(fees.filter((fee) => fee.active).map(toPaymentOption)),
      error: () => this.appState.triggerToast('Não foi possível carregar as formas de pagamento.'),
    });

    const pendingKit = this.cartBridge.consumeKitForSale();
    // Kit sem estoque dos componentes não entra no carrinho (a tela de kits já bloqueia; aqui é a garantia).
    if (pendingKit && pendingKit.stockAvailable < 1) {
      this.appState.toastWarning(`O kit "${pendingKit.name}" está indisponível: falta algum componente no estoque.`);
    } else if (pendingKit) {
      this.cart.set([
        {
          id: pendingKit.id,
          kind: 'kit',
          name: pendingKit.name,
          price: pendingKit.suggestedPrice,
          catalogPrice: pendingKit.suggestedPrice,
          unit: 'combo',
          description: pendingKit.serveLabel,
          quantity: 1,
        },
      ]);
      this.appState.triggerToast(`Kit "${pendingKit.name}" adicionado à venda.`);
    }
  }

  /** Produtos, kits e lotes: o saldo define o que aparece para venda. */
  private loadStock(): void {
    this.api.getProducts().subscribe((list) => this.products.set(list));
    this.api.getKits().subscribe((list) => this.kits.set(list));
    this.api.getBatches().subscribe((list) => this.batches.set(list));
  }

  private matchesCategory(entry: CatalogEntry, category: CategoryFilter): boolean {
    if (category === 'todos') return true;
    if (category === 'kits') return entry.kind === 'kit';
    if (entry.kind === 'kit') return false;

    const selected = this.productCategories().find((c) => c.id === category);
    return !!selected && entry.category.trim().toLowerCase() === selected.name.trim().toLowerCase();
  }

  private loadCategories(): void {
    this.api.getCategories().subscribe({
      next: (list) => {
        this.productCategories.set(list);
        const current = this.categoryFilter();
        if (current !== 'todos' && current !== 'kits' && !list.some((c) => c.id === current)) {
          this.categoryFilter.set('todos');
        }
      },
      error: () => this.appState.triggerToast('Não foi possível carregar as categorias.'),
    });
  }

  // ---------------------------------------------------------------------
  // Editor de categorias (ordem, nome e ícone)
  // ---------------------------------------------------------------------

  protected canManageCategories(): boolean {
    return this.appState.canAny(PERMISSION.CategoriesCreate, PERMISSION.CategoriesEdit, PERMISSION.CategoriesDelete);
  }

  protected openCategoryEditor(): void {
    if (!this.canManageCategories()) {
      this.appState.triggerToast('Você não tem permissão para gerenciar categorias.');
      return;
    }
    this.deletedCategoryIds = [];
    this.categoryDrafts.set(
      this.productCategories().map((c) => ({
        id: c.id,
        name: c.name,
        icon: c.icon,
        originalName: c.name,
        originalIcon: c.icon,
      })),
    );
    this.isCategoryEditorOpen.set(true);
  }

  protected closeCategoryEditor(): void {
    if (this.isSavingCategories()) return;
    this.isCategoryEditorOpen.set(false);
  }

  protected moveCategory(index: number, delta: -1 | 1): void {
    const list = [...this.categoryDrafts()];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    this.categoryDrafts.set(list);  }

  protected updateCategoryDraft(index: number, patch: Partial<Pick<CategoryDraft, 'name' | 'icon'>>): void {
    this.categoryDrafts.set(this.categoryDrafts().map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  protected addCategoryDraft(): void {
    this.categoryDrafts.set([
      ...this.categoryDrafts(),
      { id: '', name: '', icon: 'category', originalName: '', originalIcon: '' },
    ]);  }

  protected removeCategoryDraft(index: number): void {
    const draft = this.categoryDrafts()[index];
    if (draft.id) {
      const inUse = this.products().filter((p) => p.category === draft.originalName).length;
      if (inUse > 0) {
        this.appState.triggerToast(
          `"${draft.originalName}" está em ${inUse} produto(s). Troque a categoria deles antes de excluir.`,
        );
        return;
      }
      this.deletedCategoryIds.push(draft.id);
    }
    this.categoryDrafts.set(this.categoryDrafts().filter((_, i) => i !== index));  }

  protected async saveCategories(): Promise<void> {
    const drafts = this.categoryDrafts().map((d) => ({ ...d, name: d.name.trim(), icon: d.icon.trim() || 'category' }));

    if (drafts.some((d) => !d.name)) {
      this.appState.triggerToast('Toda categoria precisa de um nome.');
      return;
    }
    const lowerNames = drafts.map((d) => d.name.toLowerCase());
    if (new Set(lowerNames).size !== lowerNames.length) {
      this.appState.triggerToast('Existem categorias com o mesmo nome.');
      return;
    }

    this.isSavingCategories.set(true);
    try {
      for (const id of this.deletedCategoryIds) {
        await firstValueFrom(this.api.deleteCategory(id));
      }

      const orderedIds: string[] = [];
      for (const draft of drafts) {
        if (!draft.id) {
          const created = await firstValueFrom(this.api.createCategory({ name: draft.name, icon: draft.icon }));
          orderedIds.push(created.id);
          continue;
        }
        if (draft.name !== draft.originalName || draft.icon !== draft.originalIcon) {
          await firstValueFrom(this.api.updateCategory(draft.id, { name: draft.name, icon: draft.icon }));
        }
        orderedIds.push(draft.id);
      }

      const saved = await firstValueFrom(this.api.reorderCategories(orderedIds));
      this.productCategories.set(saved);
      // Renomear altera a categoria dos produtos no backend; recarrega para o filtro continuar batendo.
      this.api.getProducts().subscribe((list) => this.products.set(list));
      this.isCategoryEditorOpen.set(false);
      this.appState.triggerToast('Categorias atualizadas com sucesso.');
    } catch (err) {
      const message = err instanceof HttpErrorResponse ? err.error?.message : undefined;
      this.appState.triggerToast(message ?? 'Não foi possível salvar as categorias. Tente novamente.');
      this.loadCategories();
    } finally {
      this.isSavingCategories.set(false);
    }
  }

  protected quantityStep(unit: string): number {
    return unit === 'kg' ? 0.5 : 1;
  }

  /**
   * Ajusta a quantidade ao saldo (a API recusa vendas acima do estoque). Enquanto houver saldo, a venda é
   * possível: se o passo (ex.: 0,5 kg) passa do que sobrou, vende só o que sobrou e avisa.
   * Devolve null quando não há nada a acrescentar (sem estoque ou carrinho já no limite).
   */
  private fitToStock(id: string, name: string, unit: string, quantity: number, current: number): number | null {
    const entry = this.allEntries().find((e) => e.id === id);
    if (!entry || quantity - entry.stock <= 0.0001) return quantity;

    const available = Math.max(0, Math.round(entry.stock * 1000) / 1000);
    const unitLabel = entry.kind === 'kit' ? 'kit(s)' : unit;
    if (available === 0) {
      this.appState.triggerToast(`"${name}" está sem estoque.`);
      return null;
    }
    if (available - current <= 0.0001) {
      this.appState.triggerToast(`Estoque insuficiente: "${name}" tem apenas ${available} ${unitLabel} disponível(is).`);
      return null;
    }
    this.appState.triggerToast(`Quantidade ajustada: "${name}" tem apenas ${available} ${unitLabel} disponível(is).`);
    return available;
  }

  /** Alterar o preço de um item na venda exige a permissão "vendas.alterar-preco" (o dono sempre tem). */
  protected canEditPrice(): boolean {
    return this.appState.can(PERMISSION.SalesEditPrice);
  }

  protected isPriceEdited(item: CartItem): boolean {
    return Math.abs(item.price - item.catalogPrice) > 0.004;
  }

  /** Muda o preço unitário de um item no carrinho (só nesta venda; o cadastro do produto não é alterado). */
  protected setItemPrice(item: CartItem, value: number | string | null): void {
    if (!this.appState.requirePermission(PERMISSION.SalesEditPrice)) return;
    const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(',', '.'));
    const price = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
    this.cart.set(this.cart().map((i) => (i.id === item.id ? { ...i, price } : i)));
  }

  protected resetItemPrice(item: CartItem): void {
    this.setItemPrice(item, item.catalogPrice);
  }

  protected addToCart(entry: CatalogEntry): void {
    const step = this.quantityStep(entry.unit);
    const existing = this.cart().find((item) => item.id === entry.id);

    const current = existing?.quantity ?? 0;
    const quantity = this.fitToStock(entry.id, entry.name, entry.unit, current + step, current);
    if (quantity === null) return;

    if (existing) {
      this.cart.set(this.cart().map((item) => (item.id === entry.id ? { ...item, quantity } : item)));
      return;
    }

    this.cart.set([
      ...this.cart(),
      {
        id: entry.id,
        kind: entry.kind,
        name: entry.name,
        price: entry.price,
        catalogPrice: entry.price,
        unit: entry.unit,
        description: entry.description,
        quantity,
      },
    ]);
  }

  protected incrementQuantity(item: CartItem): void {
    const step = this.quantityStep(item.unit);
    const next = Math.round((item.quantity + step) * 1000) / 1000;
    const quantity = this.fitToStock(item.id, item.name, item.unit, next, item.quantity);
    if (quantity === null) return;
    this.cart.set(this.cart().map((i) => (i.id === item.id ? { ...i, quantity } : i)));
  }

  /**
   * Digitar a quantidade direto no carrinho: kg aceita até 3 casas decimais (ex.: 1,298); unidade, pacote e kit são inteiros.
   * Se a quantidade passar do estoque, avisa e o campo volta ao valor anterior.
   */
  protected onQuantityInput(item: CartItem, input: HTMLInputElement): void {
    const parsed = parseFloat(String(input.value).replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      input.value = String(item.quantity);
      return;
    }

    const factor = item.unit === 'kg' ? 1000 : 1;
    const typed = Math.round(parsed * factor) / factor;
    if (typed <= 0) {
      this.removeFromCart(item);
      return;
    }
    // Digitou além do saldo: usa o máximo disponível (current 0 para nunca recusar enquanto houver saldo).
    const quantity = this.fitToStock(item.id, item.name, item.unit, typed, 0);
    if (quantity === null) {
      input.value = String(item.quantity);
      return;
    }

    input.value = String(quantity);
    this.cart.set(this.cart().map((i) => (i.id === item.id ? { ...i, quantity } : i)));
  }

  protected decrementQuantity(item: CartItem): void {
    const step = this.quantityStep(item.unit);
    const nextQty = Math.round((item.quantity - step) * 1000) / 1000;

    if (nextQty <= 0) {
      this.removeFromCart(item);
      return;
    }

    this.cart.set(this.cart().map((i) => (i.id === item.id ? { ...i, quantity: nextQty } : i)));
  }

  protected removeFromCart(item: CartItem): void {
    this.cart.set(this.cart().filter((i) => i.id !== item.id));
  }

  protected clearCart(): void {
    this.cart.set([]);
    this.discount.set(0);
    this.selectedClientId.set(null);
    this.dueDate.set(this.defaultDueDate());
    this.passFeeToCustomer.set(true);
    this.installments.set(1);
  }

  protected selectPaymentOption(option: PaymentOption): void {
    this.selectedPaymentId.set(option.id);
    this.passFeeToCustomer.set(true);
    this.installments.set(1);
    // O cliente escolhido continua valendo ao trocar a forma de pagamento (entra no histórico dele em qualquer uma).
    if (option.mode !== 'a_prazo') {
      this.dueDate.set(this.defaultDueDate());
    }
  }

  private todayIso(): string {
    return todayLocalIso();
  }

  private defaultDueDate(): string {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  protected togglePassFeeToCustomer(): void {
    this.passFeeToCustomer.set(!this.passFeeToCustomer());
  }

  protected setDiscount(value: number | string): void {
    const numeric = typeof value === 'number' ? value : parseFloat(value);
    this.discount.set(Number.isFinite(numeric) && numeric > 0 ? numeric : 0);
  }

  protected finalizeSale(): void {
    if (!this.appState.requirePermission(PERMISSION.SalesCreate)) return;
    if (this.isCashClosed()) {
      this.isCartOpen.set(false);
      this.appState.toastWarning(
        this.canOpenCash()
          ? 'O caixa está fechado. Abra o caixa com o troco da gaveta para vender.'
          : 'O caixa está fechado. Chame o responsável para abrir o caixa.',
      );
      return;
    }
    if (this.needsCashChoice()) {
      this.isCartOpen.set(false);
      this.appState.toastWarning('Escolha em qual caixa você está vendendo (no topo da tela).');
      return;
    }
    if (this.cart().length === 0) {
      this.appState.triggerToast('Adicione ao menos um item ao carrinho antes de finalizar.');
      return;
    }

    const option = this.activePaymentOption();

    if (!option) {
      this.appState.triggerToast('Cadastre uma forma de pagamento ativa em Configurações antes de vender.');
      return;
    }

    if (option.mode === 'a_prazo' && !this.selectedClientId()) {
      this.appState.triggerToast('Selecione o cliente para registrar a venda a prazo.');
      return;
    }

    const short = this.cart().find((item) => this.lotShortage(item));
    if (short) {
      this.appState.triggerToast(`O lote escolhido para "${short.name}" não tem a quantidade pedida. Escolha outro lote ou reduza a quantidade.`);
      return;
    }

    if (option.mode === 'a_prazo' && !this.dueDate()) {
      this.appState.triggerToast('Informe a data de vencimento da cobrança.');
      return;
    }

    const items = this.cart().map((item) => ({
      name: item.name,
      qty: item.quantity,
      unit: item.unit,
      price: item.price,
      productId: item.kind === 'produto' ? item.id : undefined,
      kitId: item.kind === 'kit' ? item.id : undefined,
      stockBatchId: item.kind === 'produto' && item.lotId ? item.lotId : undefined,
    }));

    const client = this.selectedClient();
    const chargedTotal = this.chargedTotal();
    const netAmount = this.netAmount();
    const feeAmount = this.feeAmount();
    const itemsCount = this.totalItems();
    const dueDate = this.dueDate();

    this.api
      .processPosSale({
        total: chargedTotal,
        paymentMode: option.mode,
        cardFlag: option.mode === 'debito' || option.mode === 'credito_vista' || option.mode === 'parcelado'
          ? 'Visa/Mastercard'
          : undefined,
        clientId: client?.id,
        clientName: client?.name,
        dueDate: option.mode === 'a_prazo' ? dueDate : undefined,
        feeAmount,
        netAmount,
        // O servidor recalcula tudo a partir do desconto, da forma de pagamento e dos itens; estes valores só são conferidos.
        discount: this.discount(),
        paymentOptionId: option.id,
        passFeeToCustomer: this.passFeeToCustomer(),
        installments: option.mode === 'parcelado' || option.mode === 'a_prazo' ? this.installments() : 1,
        items,
      })
      .subscribe({
        next: (result) => {
          // Valores definitivos vêm do servidor (o que ficou gravado na venda).
          this.saleSummary.set({
            saleId: result.saleId,
            receiptNumber: result.receiptNumber,
            total: result.total,
            netAmount: result.netAmount,
            feeAmount: result.feeAmount,
            paymentLabel: option.label,
            itemsCount,
            clientName: client?.name,
            dueDateLabel:
              option.mode === 'a_prazo' ? new Date(dueDate + 'T00:00:00').toLocaleDateString('pt-BR') : undefined,
          });

          this.clearCart();
          this.isCartOpen.set(false);
          // A venda baixou o estoque: recarrega para tirar da tela o que zerou.
          this.loadStock();
          // Saldo em aberto e crédito disponível mudaram com a venda.
          this.api.getClients().subscribe((list) => this.clients.set(list));
          this.appState.triggerToast(`Venda ${result.saleId} finalizada com sucesso!`);
        },
        error: (err: HttpErrorResponse) => {
          if (err.status === 403) return; // o interceptor já avisa que falta permissão
          if (err.error?.code === 'caixa_fechado') {
            // O caixa foi fechado (ou mudou) em outro computador: atualiza o aviso no topo.
            this.isCartOpen.set(false);
            this.loadCashPoints();
            this.appState.toastWarning(err.error.message);
            return;
          }
          this.appState.triggerToast(err.error?.message ?? 'Não foi possível finalizar a venda. Tente novamente.');
        },
      });
  }

  protected closeSuccessModal(): void {
    this.saleSummary.set(null);
  }

  protected formatCurrency(value: number): string {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
