/**
 * Arredonda ao centavo do mesmo jeito que a API (decimal, MidpointRounding.AwayFromZero).
 * `Math.round(x * 100) / 100` erra em valores como 0,350 × 39,90 = 13.964999999999998 (dá 13,96; a API dá 13,97):
 * aqui o número é primeiro fixado em 8 casas (o que já desfaz o erro do ponto flutuante) e só então arredondado.
 */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const cents = Math.round(Number(`${Math.abs(value).toFixed(8)}e2`));
  return (sign * cents) / 100 || 0;
}

/** Total da linha: quantidade × preço, arredondado ao centavo (mesma conta da API). */
export function lineTotal(price: number, quantity: number): number {
  return roundMoney(price * quantity);
}
