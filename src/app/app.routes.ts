import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth-guard';
import { screenGuard } from './core/guards/screen-guard';
import { AppStateService } from './core/services/app-state';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.Login),
  },
  {
    path: '',
    loadComponent: () => import('./shell/shell').then((m) => m.Shell),
    canActivate: [authGuard],
    // Cada tela só abre para quem tem alguma permissão dela (ver core/navigation/screens.ts).
    canActivateChild: [screenGuard],
    children: [
      // Tela inicial depende do perfil: dono/Administrador → Dashboard; demais → PDV.
      { path: '', pathMatch: 'full', redirectTo: () => inject(AppStateService).homeRoute() },
      {
        path: 'dashboard',
        loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'produtos',
        loadComponent: () => import('./features/produtos/produtos').then((m) => m.Produtos),
      },
      {
        path: 'kits',
        loadComponent: () => import('./features/kits/kits').then((m) => m.Kits),
      },
      {
        path: 'estoque',
        loadComponent: () => import('./features/estoque/estoque').then((m) => m.Estoque),
      },
      {
        path: 'tabela-precos',
        loadComponent: () =>
          import('./features/tabela-precos/tabela-precos').then((m) => m.TabelaPrecos),
      },
      {
        path: 'compras',
        loadComponent: () => import('./features/compras/compras').then((m) => m.Compras),
      },
      {
        path: 'vendas',
        loadComponent: () => import('./features/vendas-pdv/vendas-pdv').then((m) => m.VendasPdv),
      },
      {
        path: 'caixa-dia',
        loadComponent: () => import('./features/caixa-dia/caixa-dia').then((m) => m.CaixaDia),
      },
      {
        path: 'historico-vendas',
        loadComponent: () => import('./features/historico-vendas/historico-vendas').then((m) => m.HistoricoVendas),
      },
      {
        path: 'financeiro',
        loadComponent: () => import('./features/financeiro/financeiro').then((m) => m.Financeiro),
        data: { initialTab: 'resultado' },
      },
      {
        path: 'contas-pagar',
        loadComponent: () => import('./features/financeiro/financeiro').then((m) => m.Financeiro),
        data: { initialTab: 'pagar' },
      },
      {
        path: 'clientes-receber',
        loadComponent: () => import('./features/financeiro/financeiro').then((m) => m.Financeiro),
        data: { initialTab: 'receber' },
      },
      {
        path: 'fechamento-mensal',
        loadComponent: () => import('./features/financeiro/financeiro').then((m) => m.Financeiro),
        data: { initialTab: 'mensal' },
      },
      {
        path: 'gestao-empresa',
        loadComponent: () =>
          import('./features/gestao-empresa/gestao-empresa').then((m) => m.GestaoEmpresa),
      },
      {
        path: 'clientes',
        loadComponent: () => import('./features/clientes/clientes').then((m) => m.Clientes),
      },
      {
        path: 'relatorios',
        loadComponent: () => import('./features/relatorios/relatorios').then((m) => m.Relatorios),
      },
      {
        path: 'configuracoes',
        loadComponent: () =>
          import('./features/configuracoes/configuracoes').then((m) => m.Configuracoes),
        data: { mode: 'config' },
      },
      {
        path: 'funcionarios',
        loadComponent: () =>
          import('./features/configuracoes/configuracoes').then((m) => m.Configuracoes),
        data: { mode: 'equipe' },
      },
      {
        path: 'sem-acesso',
        loadComponent: () => import('./features/sem-acesso/sem-acesso').then((m) => m.SemAcesso),
      },
      {
        path: 'atividades',
        loadComponent: () =>
          import('./features/atividades/atividades').then((m) => m.Atividades),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
