import { Component, computed, input, signal } from '@angular/core';

const STORAGE_PREFIX = 'gcstock.section.';

/**
 * Cartão de seção que recolhe e expande pela seta do título. O estado (aberto/fechado) fica salvo no navegador
 * por `key`, então cada pessoa encontra a página do jeito que deixou.
 *
 * Uso:
 *   <app-section key="gestao.caixa" heading="Caixa da Empresa">
 *     <p subtitle>Explicação curta (só aparece com a seção aberta)</p>
 *     <button actions>Ação do cabeçalho</button>
 *     ...conteúdo...
 *   </app-section>
 */
@Component({
  selector: 'app-section',
  template: `
    <section class="bg-white rounded-xl md:rounded-2xl border border-[#e4e2df] shadow-xs" [class.overflow-hidden]="clip()">
      <div class="p-4 md:p-6 flex items-start justify-between gap-3 flex-wrap" [class.pb-0]="isOpen()">
        <button
          type="button"
          (click)="toggle()"
          class="flex items-start gap-2 text-left cursor-pointer group min-w-0 flex-1"
          [attr.aria-expanded]="isOpen()"
          [title]="isOpen() ? 'Recolher' : 'Expandir'"
        >
          <span
            class="material-symbols-outlined text-[22px] text-[#827565] group-hover:text-[#1b1c1a] transition-transform duration-200 shrink-0"
            [class.-rotate-90]="!isOpen()"
            aria-hidden="true"
          >
            expand_more
          </span>
          <span class="min-w-0">
            <span class="flex items-center gap-2 text-base font-bold text-[#1b1c1a]">
              @if (icon()) {
                <span class="material-symbols-outlined text-[#d8a34a] text-[20px]">{{ icon() }}</span>
              }
              {{ heading() }}
            </span>
            <span class="block text-xs text-[#827565] mt-0.5" [class.hidden]="!isOpen()">
              <ng-content select="[subtitle]" />
            </span>
          </span>
        </button>
        <div class="flex items-center gap-2 shrink-0" [class.hidden]="!isOpen()">
          <ng-content select="[actions]" />
        </div>
      </div>
      <div [class.hidden]="!isOpen()">
        <ng-content />
      </div>
    </section>
  `,
})
export class Section {
  /** Identificador único da seção, usado para lembrar se ela ficou aberta. Ex.: "gestao.caixa". */
  readonly key = input.required<string>();
  readonly heading = input.required<string>();
  readonly icon = input<string>('');
  /** Começa recolhida quando a pessoa ainda não abriu/fechou esta seção. */
  readonly startCollapsed = input(false);
  /** Corta o conteúdo nas bordas arredondadas (tabelas largas). Desligue se houver menus que saem do cartão. */
  readonly clip = input(false);

  /** Escolha da pessoa nesta sessão; null = ainda não mexeu (vale o salvo ou o padrão). */
  private readonly choice = signal<boolean | null>(null);

  protected readonly isOpen = computed(() => {
    const chosen = this.choice();
    if (chosen !== null) return chosen;
    const saved = readSaved(this.key());
    return saved ?? !this.startCollapsed();
  });

  protected toggle(): void {
    const next = !this.isOpen();
    this.choice.set(next);
    try {
      localStorage.setItem(STORAGE_PREFIX + this.key(), next ? '1' : '0');
    } catch {
      // Navegador sem localStorage (modo privado): só não lembra.
    }
  }
}

function readSaved(key: string): boolean | null {
  try {
    const value = localStorage.getItem(STORAGE_PREFIX + key);
    return value === null ? null : value === '1';
  } catch {
    return null;
  }
}
