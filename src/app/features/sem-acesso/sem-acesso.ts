import { Component } from '@angular/core';

/** Funcionário sem acesso a nenhuma tela: avisa para pedir as permissões ao dono. */
@Component({
  selector: 'app-sem-acesso',
  template: `
    <div class="bg-white rounded-xl md:rounded-2xl border border-[#e4e2df] shadow-xs p-8 flex flex-col items-center text-center gap-3">
      <span class="w-14 h-14 rounded-full bg-[#f5f3f0] flex items-center justify-center">
        <span class="material-symbols-outlined text-[30px] text-[#827565]">lock_person</span>
      </span>
      <h1 class="text-lg font-bold text-[#1b1c1a]">Nenhuma tela liberada</h1>
      <p class="text-sm text-[#827565] max-w-md">
        Seu acesso ainda não tem permissões. Peça ao dono da empresa para liberar as telas que você usa em
        Configurações → Funcionários.
      </p>
    </div>
  `,
})
export class SemAcesso {}
