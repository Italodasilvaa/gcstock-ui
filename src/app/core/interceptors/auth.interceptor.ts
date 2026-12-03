import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { CashSelectionService } from '../services/cash-selection';
import { TokenStorageService } from '../services/token-storage';

/**
 * Anexa `Authorization: Bearer <token>` em toda chamada à GC Stock API, quando há um token salvo, e o caixa em que este
 * aparelho está trabalhando (`X-Caixa-Id`), para as vendas entrarem no caixa certo.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(TokenStorageService).getToken();
  if (!token) {
    return next(req);
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const cashRegisterId = inject(CashSelectionService).selectedId();
  if (cashRegisterId) headers['X-Caixa-Id'] = cashRegisterId;
  return next(req.clone({ setHeaders: headers }));
};
