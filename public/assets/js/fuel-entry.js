/** Small fuel editor updates only its own fields, retaining historical detail. */
import { amountInput } from './amounts.js';
import { recordCost } from './garage.js';

export function fuelUnitPrice(record) {
  const total = recordCost(record).total, litres = Number(record.fuel?.litres);
  const price = total !== null && Number(total) >= 0 && litres > 0 ? Number(total) / litres : NaN;
  return Number.isFinite(price) ? price : null;
}

/** Advisory checks on a receipt, independent of optional trip readings. */
export function receiptReview(vehicle, draft) {
  const litres = Number(draft.fuel.litres);
  if (!(litres > 0) || draft.status === 'planned') return [];
  const messages = [];
  if (Number(vehicle.fuelTankCapacity) > 0 && litres > Number(vehicle.fuelTankCapacity)) {
    messages.push('La quantité ajoutée dépasse la capacité théorique. Vérifiez le volume et la capacité du réservoir.');
  }
  const price = fuelUnitPrice(draft);
  if (price > 0 && draft.date) {
    const history = vehicle.records.filter((row) => row.type === 'fuel' && row.id !== draft.id && row.status !== 'planned'
      && row.date && row.date <= draft.date && Date.parse(draft.date) - Date.parse(row.date) <= 365 * 86400000);
    const recent = history.sort((a, b) => b.date.localeCompare(a.date)).map(fuelUnitPrice).filter((value) => value > 0).slice(0, 5).sort((a, b) => a - b);
    if (recent.length >= 2 && (price > 3 * recent.at(-1) || price < recent[0] / 3)) {
      messages.push(`${price.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} €/L s’écarte fortement des derniers achats. Vérifiez les virgules des litres et du montant payé.`);
    }
  }
  return messages;
}

export function updateFuelEntry(original, values) {
  let litres;
  try { litres = amountInput(values.litres); }
  catch { throw Error('Saisissez une quantité de carburant valide en litres, ou laissez-la inconnue.'); }
  if (litres !== null && !(Number(litres) > 0 && Number(litres) <= 10000)) throw Error('La quantité de carburant doit être positive et ne pas dépasser 10 000 L.');
  const odometer = String(values.odometer ?? '').trim();
  if (odometer && (!Number.isInteger(Number(odometer)) || Number(odometer) < 0 || Number(odometer) > 5000000)) throw Error('Saisissez un kilométrage entier valide, ou laissez-le inconnu.');
  if (!['', 'true', 'false'].includes(values.fullTank)) throw Error('Précisez si le plein est complet, partiel ou inconnu.');
  const total = amountInput(values.totalAmount);
  return {
    ...original, title: original.title || 'Plein de carburant', type: 'fuel', status: values.status ?? original.status ?? 'done',
    date: values.date || null, odometer: odometer ? Number(odometer) : null,
    totalAmount: original.totalAmount === null && total === recordCost(original).total ? null : total,
    fuel: { ...original.fuel, litres, fullTank: values.fullTank === '' ? null : values.fullTank === 'true' },
    notes: values.notes, documents: values.documents,
  };
}
