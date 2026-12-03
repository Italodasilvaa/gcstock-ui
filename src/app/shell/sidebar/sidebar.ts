import { Component, EventEmitter, Input, Output, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { MenuSection, ScreenAccess } from '../../core/navigation/screens';
import { AppStateService } from '../../core/services/app-state';

type MenuItem = ScreenAccess;

@Component({
  selector: 'app-sidebar',
  imports: [RouterLink],
  templateUrl: './sidebar.html',
})
export class Sidebar {
  private readonly router = inject(Router);
  protected readonly appState = inject(AppStateService);

  /** Controla a visibilidade do menu off-canvas no mobile (sempre visível em telas `lg:` para cima). */
  @Input() isOpen = false;

  @Output() openApiConsole = new EventEmitter<void>();
  @Output() openCompanySwitch = new EventEmitter<void>();
  @Output() logout = new EventEmitter<void>();
  @Output() close = new EventEmitter<void>();

  protected readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  /** Só as telas em que o usuário tem alguma permissão (o dono vê todas), agrupadas; seção vazia some. */
  protected readonly menuSections = computed(() => {
    const sections: { name: MenuSection; items: MenuItem[] }[] = [];
    for (const item of this.appState.accessibleScreens()) {
      const section = sections.find((s) => s.name === item.section);
      if (section) section.items.push(item);
      else sections.push({ name: item.section, items: [item] });
    }
    return sections;
  });

  protected isActive(item: MenuItem): boolean {
    const url = this.currentUrl();
    return url === item.path || (item.matchPaths ?? []).some((p) => url === p);
  }

  protected get companyDisplayName(): string {
    return this.appState.session()?.company.tradeName || 'GC Stock';
  }

  protected get companyLocation(): string {
    const company = this.appState.session()?.company;
    return company ? `${company.city} / ${company.state}` : 'São Paulo / SP';
  }

  /** Só o dono/administrador troca de empresa — funcionário fica vinculado à empresa dele. */
  protected get isOwnerSession(): boolean {
    return !this.appState.session()?.user.employeeId;
  }
}
