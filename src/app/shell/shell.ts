import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterOutlet } from '@angular/router';
import { Sidebar } from './sidebar/sidebar';
import { Navbar } from './navbar/navbar';
import { ApiConsole } from '../features/api-console/api-console';
import { AppStateService } from '../core/services/app-state';
import { ApiDataService } from '../core/services/api-data';
import { IdleSessionService } from '../core/services/idle-session';
import { ConfirmService } from '../core/services/confirm.service';
import { CompanyTenant } from '../core/models/models';
import { COMPANY_SEGMENTS } from '../core/utils/company-segments';

@Component({
  selector: 'app-shell',
  imports: [FormsModule, RouterOutlet, Sidebar, Navbar, ApiConsole],
  templateUrl: './shell.html',
})
export class Shell implements OnDestroy {
  private readonly router = inject(Router);
  private readonly api = inject(ApiDataService);
  protected readonly appState = inject(AppStateService);
  protected readonly idleSession = inject(IdleSessionService);
  private readonly confirmDialog = inject(ConfirmService);

  protected readonly activeCompanyId = computed(() => this.appState.session()?.company.id ?? '');
  protected readonly isCompanyModalOpen = signal(false);
  protected readonly showApiConsole = signal(false);
  protected readonly isMobileMenuOpen = signal(false);
  /** Só as empresas do mesmo Administrator (dono) da sessão ativa — um funcionário só tem a sua. */
  protected readonly companies = signal<CompanyTenant[]>([]);
  protected readonly activeCompanies = computed(() => this.companies().filter((c) => c.active));
  /** Empresas desativadas ("excluídas"): o dono pode reativar. */
  protected readonly inactiveCompanies = computed(() => this.companies().filter((c) => !c.active));

  constructor() {
    this.refreshCompanies();
    this.idleSession.start();
  }

  ngOnDestroy(): void {
    this.idleSession.stop();
  }

  protected formatCountdown(): string {
    const total = this.idleSession.secondsRemaining();
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  }

  private refreshCompanies(): void {
    // O dono também recebe as desativadas, para poder reativá-las.
    this.api.getMyCompanies(this.isOwnerSession()).subscribe((companies) => this.companies.set(companies));
  }

  /** Só o dono/administrador pode trocar ou cadastrar empresas — funcionário fica vinculado à empresa dele. */
  protected readonly isOwnerSession = () => !this.appState.session()?.user.employeeId;

  protected openCompanySwitch(): void {
    if (this.isOwnerSession()) {
      this.refreshCompanies();
      this.isCompanyModalOpen.set(true);
    }
  }

  protected isCurrentCompany(company: CompanyTenant): boolean {
    return company.id === this.appState.session()?.company.id;
  }

  protected switchCompany(companyId: string): void {
    this.appState.switchCompany(companyId).subscribe({
      next: (updated) => {
        if (updated) {
          this.isCompanyModalOpen.set(false);
          this.refreshCompanies();
          this.appState.triggerToast(`Ambiente alterado para ${updated.company.tradeName}!`);
        } else {
          this.appState.triggerToast('Não foi possível trocar de empresa: só o dono pode trocar, entre empresas do mesmo grupo.');
        }
      },
      error: (err: { error?: { message?: string } }) =>
        this.appState.triggerToast(err?.error?.message ?? 'Não foi possível trocar de empresa. Tente novamente.'),
    });
  }

  // ---------------------------------------------------------------- editar / excluir (desativar) / reativar empresa (só o dono)
  protected readonly editingCompany = signal<CompanyTenant | null>(null);
  protected readonly isSavingEdit = signal(false);
  protected readonly editCompanyError = signal<string | null>(null);
  protected editForm = { corporateName: '', tradeName: '', document: '', phone: '', segment: '', city: '', state: '' };
  /** Id da empresa com ação em andamento (excluir/reativar), para travar os botões dela. */
  protected readonly busyCompanyId = signal<string | null>(null);

  /** Segmentos da lista + o da empresa em edição, caso ela tenha um que não está mais na lista. */
  protected readonly editSegmentOptions = computed(() => {
    const current = this.editingCompany()?.segment;
    return current && !COMPANY_SEGMENTS.includes(current) ? [current, ...COMPANY_SEGMENTS] : COMPANY_SEGMENTS;
  });

  protected openEditCompany(company: CompanyTenant): void {
    if (!this.isOwnerSession()) return;
    this.editForm = {
      corporateName: company.corporateName,
      tradeName: company.tradeName,
      document: company.document,
      phone: company.phone,
      segment: company.segment,
      city: company.city,
      state: company.state,
    };
    this.editCompanyError.set(null);
    this.isCompanyModalOpen.set(false);
    this.editingCompany.set(company);
  }

  protected closeEditCompany(): void {
    if (this.isSavingEdit()) return;
    this.editingCompany.set(null);
    this.isCompanyModalOpen.set(true);
  }

  protected saveEditCompany(): void {
    const company = this.editingCompany();
    const f = this.editForm;
    if (!company) return;
    if (!f.corporateName.trim() || !f.document.trim()) {
      this.editCompanyError.set('Preencha a razão social e o CNPJ/CPF.');
      return;
    }
    if (f.state.trim().length !== 2) {
      this.editCompanyError.set('Informe a UF com 2 letras.');
      return;
    }

    this.editCompanyError.set(null);
    this.isSavingEdit.set(true);
    this.appState
      .updateCompany(company.id, {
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
          this.isSavingEdit.set(false);
          this.editingCompany.set(null);
          this.refreshCompanies();
          this.isCompanyModalOpen.set(true);
          this.appState.triggerToast(`Dados de ${updated.tradeName} atualizados.`, 'success');
        },
        error: (err: { status?: number; error?: { message?: string } }) => {
          this.isSavingEdit.set(false);
          this.editCompanyError.set(err?.error?.message ?? 'Não foi possível salvar os dados da empresa. Tente novamente.');
        },
      });
  }

  /** "Excluir" = desativar: a empresa some da lista e ninguém mais entra nela, mas os dados ficam guardados. */
  protected async deactivateCompany(company: CompanyTenant): Promise<void> {
    if (!this.isOwnerSession() || this.busyCompanyId()) return;
    if (this.activeCompanies().length <= 1) {
      this.appState.toastWarning('Esta é a sua única empresa ativa e não pode ser excluída. Cadastre ou reative outra antes.');
      return;
    }

    const isCurrent = this.isCurrentCompany(company);
    const next = isCurrent ? this.activeCompanies().find((c) => c.id !== company.id) : undefined;
    const confirmed = await this.confirmDialog.ask({
      title: 'Excluir empresa',
      message:
        'A empresa sai da sua lista e os funcionários dela não conseguem mais entrar. ' +
        'Os dados (vendas, estoque, financeiro) ficam guardados e você pode reativá-la depois.' +
        (next ? ` Você será levado para ${next.tradeName}.` : ''),
      detail: `${company.tradeName} • ${company.document}`,
      confirmLabel: 'Excluir empresa',
      tone: 'danger',
      icon: 'domain_disabled',
    });
    if (!confirmed) return;

    this.busyCompanyId.set(company.id);
    // Se for a empresa ativa, primeiro troca para outra (a sessão atual deixaria de valer).
    if (next) {
      this.appState.switchCompany(next.id).subscribe({
        next: (session) => {
          if (!session) {
            this.busyCompanyId.set(null);
            this.appState.toastError('Não foi possível trocar de empresa antes de excluir. Tente novamente.');
            return;
          }
          this.runDeactivate(company);
        },
        error: (err: { error?: { message?: string } }) => {
          this.busyCompanyId.set(null);
          this.appState.toastError(err?.error?.message ?? 'Não foi possível trocar de empresa antes de excluir. Tente novamente.');
        },
      });
      return;
    }
    this.runDeactivate(company);
  }

  private runDeactivate(company: CompanyTenant): void {
    this.api.deactivateCompany(company.id).subscribe({
      next: () => {
        this.busyCompanyId.set(null);
        this.refreshCompanies();
        this.appState.triggerToast(`Empresa ${company.tradeName} excluída. Você pode reativá-la quando quiser.`, 'success');
      },
      error: (err: { error?: { message?: string } }) => {
        this.busyCompanyId.set(null);
        this.refreshCompanies();
        this.appState.toastError(err?.error?.message ?? 'Não foi possível excluir a empresa. Tente novamente.');
      },
    });
  }

  protected reactivateCompany(company: CompanyTenant): void {
    if (!this.isOwnerSession() || this.busyCompanyId()) return;
    this.busyCompanyId.set(company.id);
    this.api.reactivateCompany(company.id).subscribe({
      next: () => {
        this.busyCompanyId.set(null);
        this.refreshCompanies();
        this.appState.triggerToast(`Empresa ${company.tradeName} reativada.`, 'success');
      },
      error: (err: { error?: { message?: string } }) => {
        this.busyCompanyId.set(null);
        this.appState.toastError(err?.error?.message ?? 'Não foi possível reativar a empresa. Tente novamente.');
      },
    });
  }

  // ---------------------------------------------------------------- cadastrar nova empresa (sem sair do app)
  protected readonly segments = COMPANY_SEGMENTS;
  protected readonly isNewCompanyFormOpen = signal(false);
  protected readonly isSavingCompany = signal(false);
  protected readonly newCompanyError = signal<string | null>(null);
  protected newCompany = this.emptyNewCompany();

  private emptyNewCompany() {
    return {
      corporateName: '',
      tradeName: '',
      document: '',
      phone: '',
      segment: 'Açougue Boutique & Carnes Nobres',
      city: '',
      state: 'SP',
      ownerPassword: '',
    };
  }

  /**
   * Abre o cadastro dentro do app. Antes isto fazia logout e mandava para a tela de login.
   * A API vincula a nova empresa ao mesmo dono quando recebe o e-mail dele com a senha atual,
   * por isso pedimos a confirmação da senha.
   */
  protected registerNewCompany(): void {
    if (!this.isOwnerSession()) return;
    this.newCompany = this.emptyNewCompany();
    this.newCompanyError.set(null);
    this.isCompanyModalOpen.set(false);
    this.isNewCompanyFormOpen.set(true);
  }

  protected closeNewCompanyForm(): void {
    if (this.isSavingCompany()) return;
    this.isNewCompanyFormOpen.set(false);
  }

  protected saveNewCompany(): void {
    const session = this.appState.session();
    const form = this.newCompany;
    if (!session) return;
    if (!form.corporateName.trim() || !form.document.trim()) {
      this.newCompanyError.set('Preencha a razão social e o CNPJ/CPF.');
      return;
    }
    if (!form.ownerPassword) {
      this.newCompanyError.set('Confirme sua senha para cadastrar a empresa.');
      return;
    }

    this.newCompanyError.set(null);
    this.isSavingCompany.set(true);
    this.appState
      .registerCompany({
        corporateName: form.corporateName.trim(),
        tradeName: form.tradeName.trim() || form.corporateName.trim(),
        document: form.document.trim(),
        ownerName: session.user.name,
        email: session.user.email,
        password: form.ownerPassword,
        phone: form.phone.trim() || session.company.phone,
        segment: form.segment,
        city: form.city.trim() || session.company.city,
        state: form.state,
        employees: [],
      })
      .subscribe({
        next: (created) => {
          this.isSavingCompany.set(false);
          this.isNewCompanyFormOpen.set(false);
          this.refreshCompanies();
          this.router.navigateByUrl('/dashboard');
          this.appState.triggerToast(`Empresa ${created.company.tradeName} cadastrada. Você já está nela.`);
        },
        error: (err: { status?: number; error?: { message?: string } }) => {
          this.isSavingCompany.set(false);
          this.newCompanyError.set(
            err?.status === 403
              ? 'Senha incorreta. Informe a senha que você usa para entrar no GC Stock.'
              : err?.status === 429
                ? (err.error?.message ?? 'Muitas tentativas. Tente novamente em alguns minutos.')
                : 'Não foi possível cadastrar a empresa. Tente novamente.',
          );
        },
      });
  }

  /**
   * Sair: quem abriu um caixa que ainda está aberto precisa fechá-lo antes (conta o dinheiro da gaveta). Se a consulta
   * dos caixas falhar, deixa sair para não prender ninguém no sistema.
   */
  protected logout(): void {
    // O dono sai quando quiser, mesmo com um caixa aberto por ele.
    if (this.appState.isOwner()) {
      this.doLogout();
      return;
    }
    this.api.getCashPoints().subscribe({
      next: async (points) => {
        const mine = points.filter((p) => p.active && p.openSession?.openedByMe);
        if (mine.length === 0) {
          this.doLogout();
          return;
        }
        const names = mine.map((p) => p.name).join(', ');
        const goClose = await this.confirmDialog.ask({
          title: 'Feche o caixa antes de sair',
          message: `Você abriu ${mine.length > 1 ? 'os caixas' : 'o'} ${names} e ${mine.length > 1 ? 'eles ainda estão abertos' : 'ele ainda está aberto'}. Conte o dinheiro da gaveta e feche o caixa para poder sair.`,
          confirmLabel: 'Ir fechar o caixa',
          cancelLabel: 'Continuar no sistema',
          tone: 'warning',
        });
        if (goClose) this.router.navigateByUrl('/caixa-dia');
      },
      error: () => this.doLogout(),
    });
  }

  private doLogout(): void {
    this.appState.logout();
    this.router.navigateByUrl('/login');
  }
}
