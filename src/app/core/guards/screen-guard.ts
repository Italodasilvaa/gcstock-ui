import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { screenForUrl } from '../navigation/screens';
import { AppStateService } from '../services/app-state';

/**
 * Só abre a tela se o usuário tiver alguma permissão dela (o menu já esconde as demais; isto cobre o endereço digitado
 * ou um link antigo). Sem acesso, volta para a tela inicial do usuário.
 */
export const screenGuard: CanActivateChildFn = (_route, state) => {
  const appState = inject(AppStateService);
  const screen = screenForUrl(state.url);
  if (!screen || appState.canAccessScreen(screen.path)) return true;
  appState.toastWarning('Você não tem acesso a esta tela.');
  return inject(Router).parseUrl(appState.homeRoute());
};
