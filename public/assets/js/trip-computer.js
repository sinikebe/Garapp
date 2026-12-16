/** Raw on-board readings belong to one interval. Derived comparisons never enter backups. */
import { amountInput, isAmount, sumAmounts } from './amounts.js';

export const TRIP_PERIODS = Object.freeze({
  tank: 'Depuis le dernier plein complet', day: 'Journée du relevé', week: '7 derniers jours', custom: 'Période personnalisée',
});
export const TRIP_FIELDS = Object.freeze({
  consumption: ['Consommation moyenne', 'L/100 km'],
  distance: ['Distance parcourue', 'km'],
  consumed: ['Carburant consommé', 'L'],
  speed: ['Vitesse moyenne', 'km/h'],
  coasting: ['Distance sans consommation', 'km'],
});
export const CHOICES = ['consumption', 'distance', 'consumed'];
const decimal = (value) => value == null ? null : Number(value);
const rate = (litres, distance) => litres != null && distance > 0 ? litres * 100 / distance : null;
const dateValid = (date) => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const dateBefore = (date, days) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);
const fmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const number = (value) => fmt.format(value);

export function validateTrip(trip) {
  if (trip === undefined) return;
  if (!trip || typeof trip !== 'object' || Array.isArray(trip) || typeof trip.period !== 'string' || !Object.hasOwn(TRIP_PERIODS, trip.period)) throw Error('Période du tableau de bord invalide.');
  if ((trip.period === 'custom' || trip.startDate != null) && !dateValid(trip.startDate)) throw Error('Indiquez la date de départ du relevé de bord.');
  if (trip.startOdometer != null && (!Number.isSafeInteger(trip.startOdometer) || trip.startOdometer < 0 || trip.startOdometer > 5000000)) throw Error('Le compteur de départ doit être un kilométrage entier entre 0 et 5 000 000.');
  if (trip.preferInterpolation !== undefined && typeof trip.preferInterpolation !== 'boolean') throw Error('Préférence de distance invalide.');
  for (const [key, [label]] of Object.entries(TRIP_FIELDS)) {
    const value = trip[key];
    if (value != null && (!isAmount(value) || Number(value) < 0 || Number(value) > 5000000)) throw Error(`${label} · indiquez une valeur positive ou nulle, ou laissez ce champ vide.`);
  }
  for (const key of CHOICES) {
    const choice = trip[key + 'Source'];
    if (choice !== undefined && !['reference', 'dashboard'].includes(choice) && !(key === 'consumption' && choice === 'station')) throw Error('Source du relevé de bord invalide.');
  }
}

export function readTrip(values, original) {
  const trip = { ...original, period: values.period };
  for (const [key, [label]] of Object.entries(TRIP_FIELDS)) {
    try { trip[key] = amountInput(values[key]); }
    catch { throw Error(`${label} · saisissez un nombre décimal valide.`); }
  }
  if (!Object.keys(TRIP_FIELDS).some((key) => trip[key] !== null)) return undefined;
  trip.startDate = trip.period === 'custom' ? values.startDate : null;
  const start = trip.period === 'tank' ? '' : String(values.startOdometer ?? '').trim();
  if (start && !/^\d+$/.test(start)) throw Error('Le compteur de départ doit être un kilométrage entier.');
  trip.startOdometer = start ? Number(start) : null;
  // Keep the existing source vocabulary readable by older garages. Only an
  // explicit opt-in can make a date interpolation outrank a trip reading.
  if (values.distanceSource === 'interpolation' && trip.distance != null) trip.preferInterpolation = true;
  else delete trip.preferInterpolation;
  for (const key of CHOICES) {
    const source = key === 'distance' && values.distanceSource === 'interpolation' ? 'reference' : values[key + 'Source'] ?? 'reference';
    trip[key + 'Source'] = source === 'dashboard' && trip[key] == null ? 'reference' : source;
  }
  validateTrip(trip);
  return trip;
}

// Ignore ordinary rounding of small readings. Always compare independent inputs,
// never an average against the same average multiplied back by the distance.
function diverges(a, b, key) {
  if (a == null || b == null) return false;
  const [relative, absolute] = key === 'distance' ? [.05, 2] : [.10, key === 'consumed' ? .5 : .2];
  return Math.abs(a - b) + 1e-9 >= Math.max(absolute, Math.abs(b) * relative);
}

export const distanceDiverges = (a, b) => diverges(a, b, 'distance');
const resetDate = (trip, end) => trip.period === 'custom' ? trip.startDate : end ? dateBefore(end, trip.period === 'day' ? 1 : 7) : null;

// Explicit reset counters are useful checks, not observations to interpolate
// from or plot. Preserve the same period boundaries as the trip comparison.
function counterChecks(vehicle, groups, date) {
  const checks = new Map(groups.map(group => [group.date, new Set(group.values)]));
  for (const record of vehicle.records) {
    const trip = record.tripComputer;
    if (trip?.startOdometer == null || trip.period === 'tank' || record.status === 'planned' || !record.date || record.date > date) continue;
    const start = resetDate(trip, record.date);
    if (!start || start > record.date) continue;
    if (!checks.has(start)) checks.set(start, new Set());
    checks.get(start).add(trip.startOdometer);
  }
  return [...checks].map(([date, values]) => ({ date, values: [...values].sort((a, b) => a - b) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function tripContext(vehicle, groups, history, date, intervals, ambiguousDays, undated) {
  const byDate = new Map(groups.map((group, index) => [group.date, { ...group, index }]));
  const fills = history.filter((record) => record.fuel?.fullTank === true);
  const fullAt = new Map(fills.filter((entry) => entry.odometer != null && !ambiguousDays.has(entry.date))
    .map((entry) => [entry.date + '/' + entry.odometer, entry]));
  const checks = counterChecks(vehicle, groups, date);
  return { groups, checks, byDate, fills, capacity: decimal(vehicle.fuelTankCapacity), date, intervals, fullAt, ambiguousDays, undated };
}

// Only a continuous chain of closed tanks measures consumption. A separate
// reading can check the same endpoints but must not count that journey twice.
function stationVolume(record, bounds, context) {
  const { start, end, startKm, endKm, match, ordered } = bounds;
  if (!ordered || record.status === 'planned' || context.undated || !bounds.explicitBounds) return null;
  if (match) return decimal(context.intervals.get(record.id).litres);
  if (startKm == null || endKm == null || endKm < startKm) return null;
  const from = context.fullAt.get(start + '/' + startKm);
  let to = context.fullAt.get(end + '/' + endKm);
  if (!from || !to || from === to) return null;
  const quantities = [];
  while (to !== from) {
    const interval = context.intervals.get(to.id);
    if (!interval || interval.litres == null || interval.from.date < start) return null;
    quantities.push(interval.litres);
    to = interval.from;
  }
  return Number(sumAmounts(quantities));
}

/** A date alone cannot identify a counter when several fills occurred that day. */
function tripBounds(record, trip, context, cycle) {
  const { groups, byDate, fills } = context;
  const end = record.date, endGroup = byDate.get(end);
  const endKm = record.odometer ?? (!cycle && endGroup?.values.length === 1 ? endGroup.values[0] : null);
  const tank = trip.period === 'tank';
  const previous = tank ? cycle?.from ?? fills.findLast((entry) => entry.id !== record.id && !context.ambiguousDays.has(entry.date)
    && (entry.date < end || entry.date === end && entry.odometer != null && endKm != null && entry.odometer < endKm)) : null;
  // Day/week readings run from the previous day's close or the close seven
  // days before. An explicit reset counter takes priority over that convention.
  const start = tank ? previous?.date : resetDate(trip, end);
  const startGroup = byDate.get(start);
  const counters = startGroup?.values.filter((value) => start !== end || endKm == null || value < endKm) ?? [];
  const startKm = (tank ? previous?.odometer : trip.startOdometer) ?? (!tank && counters.length === 1 ? counters[0] : null);
  const ordered = !!start && !!end && start <= end;
  // A fill yesterday or seven days ago need not have been the last drive
  // before the computer reset. Require confirmation of that reset counter.
  const explicitBounds = tank || trip.period === 'custom' || trip.startOdometer != null;
  const match = !!cycle && ordered && explicitBounds && (tank || start === cycle.from.date && (
    startKm != null && startKm === cycle.from.odometer ||
    trip.period === 'custom' && cycle.from.odometer == null && startKm == null && !counters.length
  ));
  const measured = ordered && startKm != null && endKm != null ? endKm - startKm : null;
  // A reconstructed counter is never independent evidence against the driver.
  const distance = measured === 0 || measured > 0 && !(match && cycle.reason) ? measured : null;
  const before = endGroup ? groups[endGroup.index - 1] : null;
  const after = endGroup ? groups[endGroup.index + 1] : null;
  const outOfOrder = endKm != null && (before && before.values.at(-1) > endKm || after && after.values[0] < endKm);
  return { start, end, startKm, endKm, measured, distance, match, ordered, outOfOrder, counters, explicitBounds };
}

export function compareTrip(record, context, cycle = null) {
  const trip = record.tripComputer;
  const bounds = tripBounds(record, trip, context, cycle);
  const { start, end, startKm, endKm, measured, distance, match, ordered } = bounds;
  const board = Object.fromEntries(Object.keys(TRIP_FIELDS).map((key) => [key, decimal(trip[key])]));
  const reference = { distance, consumed: stationVolume(record, bounds, context) };
  const interpolatedDistance = match ? cycle.interpolatedDistance : null;
  const estimatedDistance = match && cycle.estimated ? cycle.distance : null;
  // The ticket can still check the displayed average over a known trip.
  // Never feed an interpolated distance back into the discrepancy checks.
  reference.consumption = rate(reference.consumed, distance ?? board.distance);
  const sources = {};
  const pick = (key, value) => {
    const useBoard = board[key] != null && (trip[key + 'Source'] === 'dashboard' || value == null);
    sources[key] = useBoard ? 'dashboard' : 'reference';
    return useBoard ? board[key] : value;
  };
  const selected = { distance: pick('distance', distance), consumed: pick('consumed', reference.consumed) };
  if (trip.preferInterpolation && interpolatedDistance != null && board.distance != null) {
    selected.distance = interpolatedDistance;
    sources.distance = 'estimate';
  } else if (selected.distance == null && estimatedDistance != null) {
    selected.distance = estimatedDistance;
    sources.distance = 'estimate';
  }
  const calculated = rate(selected.consumed, selected.distance);
  if (trip.consumptionSource === 'station' && reference.consumption != null) {
    selected.consumption = reference.consumption;
    sources.consumption = 'station';
  } else selected.consumption = pick('consumption', calculated);
  const warnings = [], deltas = {};
  const warn = (code, text) => warnings.push({ code, text });
  for (const key of CHOICES) {
    const a = board[key], b = reference[key];
    if (a == null || b == null) continue;
    const [label, unit] = TRIP_FIELDS[key];
    const delta = a - b;
    deltas[key] = { delta, percent: b > 0 ? delta / b * 100 : null };
    if (diverges(a, b, key)) {
      const percent = b > 0 ? ` (${number(Math.abs(delta / b * 100))} %)` : '';
      warn(key, `${label} · écart de ${number(Math.abs(delta))} ${unit}${percent} entre le tableau de bord et ${key === 'distance' ? 'le compteur' : 'la station'}.`);
    }
  }
  if (!end || end > context.date) warn('end', !end ? 'Date du relevé manquante.' : 'La date du relevé est dans le futur.');
  if (context.ambiguousDays.has(end)) warn('ambiguous', 'Plusieurs ravitaillements sont indissociables à cette date. Vérifiez les compteurs et les doublons.');
  if (context.undated && record.type === 'fuel' && end) warn('undated', 'Un ravitaillement sans date empêche de vérifier les litres de la période.');
  if (match && context.counterConflicts.has(cycle.from.id)) warn('counterConflict', context.counterConflicts.get(cycle.from.id));
  if (start && end && start > end) warn('dates', 'Le départ est postérieur au relevé. Vérifiez les dates.');
  if (bounds.outOfOrder || measured < 0 || cycle?.reason === 'decrease') warn('order', 'Le compteur recule par rapport aux dates des relevés. Vérifiez le kilométrage et les dates.');
  if (bounds.counters.length > 1 && startKm == null) warn('multiple', 'Plusieurs compteurs correspondent au départ. Précisez le kilométrage de départ.');
  if (trip.period !== 'tank' && trip.startOdometer != null && bounds.counters.length && !bounds.counters.includes(trip.startOdometer)) {
    warn('start', 'Le compteur de départ diffère du relevé enregistré à cette date. Vérifiez la remise à zéro.');
  }
  if (measured === 0 && (board.distance > 0 || reference.consumed > 0)) warn('stationary', 'Le compteur n’a pas avancé. Vérifiez les kilomètres saisis.');
  if (record.fuel?.litres != null && context.capacity && Number(record.fuel.litres) > context.capacity) warn('capacity', 'La quantité ajoutée dépasse la capacité théorique du réservoir.');
  const tripKm = board.distance ?? distance;
  const used = board.consumed ?? reference.consumed;
  const implied = rate(used, tripKm);
  const independentRatio = board.consumed != null || board.distance != null && distance != null;
  if (board.consumption != null && independentRatio && diverges(board.consumption, implied, 'consumption')) {
    warn('ratio', `${number(used)} L sur ${number(tripKm)} km donnent ${number(implied)} L/100 km. Vérifiez la moyenne de bord et la période.`);
  }
  if (sources.distance !== 'estimate' && board.consumption != null && calculated != null && calculated !== implied && calculated !== reference.consumption
    && diverges(board.consumption, calculated, 'consumption')) {
    warn('selection', `Les litres et la distance retenus donnent ${number(calculated)} L/100 km. Vérifiez les sources choisies.`);
  }
  if (board.distance === 0 && (board.speed > 0 || board.consumption > 0)) warn('zero', 'La distance de bord est nulle alors qu’une moyenne de trajet est renseignée.');
  if (board.consumption === 0 && board.consumed > 0 && tripKm == null) warn('zeroMean', 'La moyenne indiquée est nulle malgré une quantité consommée positive.');
  const impliedLitres = board.consumption != null && tripKm > 0 ? board.consumption * tripKm / 100 : null;
  const impliedDistance = board.consumption > 0 && used != null ? used * 100 / board.consumption : null;
  const comparable = tripKm ?? impliedDistance;
  if (board.coasting != null && (comparable != null && board.coasting > comparable + (tripKm == null ? 1 : 0) || distance != null && board.coasting > distance + 1)) {
    warn('coasting', 'La distance sans consommation dépasse la distance parcourue. Vérifiez l’unité et la période.');
  }
  if (board.coasting > 0 && board.coasting === tripKm && (board.consumed > 0 || board.consumption > 0)) warn('allCoasting', 'Tout le trajet est indiqué sans consommation, avec du carburant consommé.');
  const hours = board.speed > 0 && selected.distance != null ? selected.distance / board.speed : null;
  const days = ordered ? (Date.parse(end) - Date.parse(start)) / 86400000 : null;
  const maxHours = days == null ? null : 24 * (days + (trip.period === 'day' || trip.period === 'week' ? 0 : 1));
  const longest = Math.max(comparable ?? 0, distance ?? 0);
  if (board.speed === 0 && longest > 0 || maxHours && board.speed > 0 && longest / board.speed > maxHours) warn('speed', 'La vitesse moyenne et la distance impliquent une durée incompatible avec la période.');
  if (board.speed > 300 || maxHours && longest > 300 * maxHours) warn('pace', 'Vitesse supérieure à 300 km/h. Vérifiez la virgule, le compteur et les dates.');
  if (board.consumption == null && board.distance != null && board.consumed != null
      && !warnings.some(({ code }) => code === 'distance' || code === 'consumed')
      && diverges(implied, reference.consumption, 'consumption')) {
    warn('combined', `Les litres et kilomètres de bord donnent ${number(implied)} L/100 km contre ${number(reference.consumption)} avec la station et le compteur.`);
  }
  return { record, start, end, startKm, endKm, match, board, reference, selected, sources, calculated, deltas, warnings, hours,
    impliedLitres, impliedDistance,
    estimated: sources.distance === 'estimate', interpolatedDistance,
    startEstimate: match ? context.estimates.get(cycle.from.id) : null,
    endEstimate: match ? context.estimates.get(cycle.to.id) : null,
    share: selected.distance > 0 && board.coasting != null && board.coasting <= selected.distance ? board.coasting / selected.distance * 100 : null };
}

/** Reconcile shorter reset periods only along one unbroken, unambiguous chain.
 * Never pool overlaps or extrapolate a partial day to a full tank. */
export function checkTripSeries(trips, intervals) {
  const at = (date, km) => date + '/' + km;
  const ending = new Map();
  for (const trip of trips.values()) {
    if (trip.record.status === 'planned' || !trip.start || !trip.end || trip.start > trip.end
      || trip.startKm == null || trip.endKm == null || trip.startKm > trip.endKm
      || trip.start === trip.end && trip.startKm === trip.endKm) continue;
    const key = at(trip.end, trip.endKm);
    ending.set(key, ending.has(key) ? null : trip);
  }
  for (const cycle of intervals.values()) {
    if (cycle.from.odometer == null || cycle.to.odometer == null || cycle.reason) continue;
    const first = at(cycle.from.date, cycle.from.odometer);
    let cursor = at(cycle.to.date, cycle.to.odometer);
    const chain = [];
    while (cursor !== first) {
      const step = ending.get(cursor);
      if (!step || step.start < cycle.from.date || step.startKm < cycle.from.odometer) break;
      chain.push(step);
      cursor = at(step.start, step.startKm);
    }
    if (cursor !== first || chain.length < 2) continue;
    const closing = chain[0];
    const total = (key) => chain.every((one) => one.board[key] != null)
      ? chain.reduce((sum, one) => sum + one.board[key], 0) : null;
    const distance = total('distance'), consumed = total('consumed');
    const measured = { distance: cycle.distance, consumed: decimal(cycle.litres) };
    const checks = [];
    for (const [key, value] of Object.entries({ distance, consumed })) {
      if (value == null || measured[key] == null) continue;
      const unit = TRIP_FIELDS[key][1];
      checks.push(`${number(value)} ${unit} d’après le véhicule, ${number(measured[key])} ${unit} ${key === 'distance' ? 'au compteur' : 'à la station'}`);
      if (diverges(value, measured[key], key)) closing.warnings.push({
        code: 'series-' + key, text: `Écart sur les ${chain.length} relevés depuis le plein complet. Vérifiez les dates de remise à zéro et les ${key === 'distance' ? 'distances' : 'litres'}.`,
      });
    }
    if (checks.length) closing.series = `Cumul de ${chain.length} relevés · ${checks.join(' · ')}`;
  }
}
