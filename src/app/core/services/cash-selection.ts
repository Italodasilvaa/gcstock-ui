import { Service, signal } from '@angular/core';

const STORAGE_KEY = 'gcstock.caixa';

/**
 * Caixa (gaveta) em que este aparelho está trabalhando. Vai em toda chamada à API no cabeçalho X-Caixa-Id, para a
 * venda, a devolução e o fiado recebido entrarem no caixa certo. Fica salvo no navegador (cada computador do balcão
 * lembra o seu caixa).
 */
@Service()
export class CashSelectionService {
  readonly selectedId = signal<string | null>(this.read());

  select(id: string | null): void {
    this.selectedId.set(id);
    try {
      if (id) localStorage.setItem(STORAGE_KEY, id);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // navegador sem armazenamento: vale só nesta aba
    }
  }

  private read(): string | null {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }
}
