import { fromKopeks, toKopeks } from '../format';

interface PriceLine { price?: number; qty?: number }

function lineTotal(rows: readonly PriceLine[]) {
  return rows.reduce((amount, row) =>
    amount + toKopeks(Number(row.price ?? 0)) * Math.max(1, Number(row.qty) || 1), 0);
}

export function repairLineTotals(
  services: readonly PriceLine[],
  parts: readonly (PriceLine & { returned?: boolean })[],
  externalPartsRub = 0,
  customPartsKopeks = 0,
) {
  const active = parts.filter(line => !line.returned);
  const worksTotalK = lineTotal(services);
  const partsTotalK = lineTotal(active);
  // A legacy intake amount may already include the price of warehouse parts.
  const intakePartsOnlyK = partsTotalK === 0 && externalPartsRub > 0
    ? toKopeks(externalPartsRub) : customPartsKopeks;
  return {
    worksTotalK, partsTotalK, intakePartsOnlyK,
    linesSumK: worksTotalK + partsTotalK + intakePartsOnlyK,
    hasLines: services.length > 0 || active.length > 0 || intakePartsOnlyK > 0,
  };
}

export function repairQuote(linesSumK: number, approved: number | null | undefined, estimate: number) {
  if (linesSumK > 0) return fromKopeks(linesSumK);
  return approved != null && approved > 0 ? approved : estimate;
}
