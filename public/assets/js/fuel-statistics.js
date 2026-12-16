/** Fuel costs follow purchase dates; consumption follows complete tank-to-tank cycles. */
import { today, recordCost } from './garage.js';
import { sumAmounts } from './amounts.js';
import { mileageHistory, statisticsRange, usableMileageInterval } from './statistics.js';
import { checkTripSeries, compareTrip, distanceDiverges, tripContext } from './trip-computer.js';
import { formatDate, formatMileage } from './ui-format.js';

const inRange = (date, range) => (!range.start || date >= range.start) && date <= range.end;
const sumKnown = (values) => values.some((value) => value !== null) ? sumAmounts(values) : null;
const ratio = (litres, distance) => distance > 0 ? Number(litres) / distance * 100 : null;
const fuelPrice = (purchases) => {
  const known = purchases.map((record) => ({ cost: recordCost(record).total, litres: record.fuel?.litres ?? null }))
    .filter(({ cost, litres }) => cost !== null && Number(cost) >= 0 && Number.isFinite(Number(cost)) && litres !== null && Number(litres) > 0 && Number.isFinite(Number(litres)));
  const litres = sumAmounts(known.map((entry) => entry.litres));
  return { value: known.length ? Number(sumAmounts(known.map((entry) => entry.cost))) / Number(litres) : null, excluded: purchases.length - known.length };
};
const day = (date) => Date.parse(`${date}T12:00:00Z`) / 86400000;
const byMonth = (items, date) => {
  const grouped = new Map();
  for (const item of items) { const key = date(item).slice(0, 7); if (!grouped.has(key)) grouped.set(key, []); grouped.get(key).push(item); }
  return grouped;
};

/** Largest active, dated fuel addition used as the tank capacity reference. */
export function largestRecordedRefuel(vehicle, date = today()) {
  return vehicle.records.reduce((largest, record) => {
    if (record.type !== 'fuel' || record.status === 'planned' || !record.date || record.date > date) return largest;
    const litres = record.fuel?.litres;
    return Number(litres) > Number(largest) && Number(litres) <= 10000 ? litres : largest;
  }, null);
}

/** An undated or contradictory observation cannot support an estimated counter. */
function counterAt(record, groups, estimates) {
  if (record.odometer !== null) return { value: record.odometer, estimated: false, first: record.date, last: record.date };
  if (estimates?.has(record.id)) return estimates.get(record.id);
  let before = null, after = null;
  for (const group of groups) {
    if (group.date <= record.date) before = group;
    if (group.date >= record.date) { after = group; break; }
  }
  if (!before || !after) return { reason: 'missingOdometer' };
  if (before.values.length !== 1 || after.values.length !== 1 || after.values[0] < before.values[0]) return { reason: 'ambiguous' };
  const elapsed = day(after.date) - day(before.date);
  const portion = elapsed ? (day(record.date) - day(before.date)) / elapsed : 0;
  const value = before.values[0] + (after.values[0] - before.values[0]) * portion;
  // Reject a time interpolation that crosses a validated counter, even when
  // the conflicting fill is in a later cycle. Never interpolate from it.
  for (const estimate of estimates?.values() ?? []) {
    if (estimate.first < before.date || estimate.first > after.date) continue;
    if (estimate.first < record.date && estimate.value > value || estimate.first > record.date && estimate.value < value) {
      return { reason: 'ambiguous' };
    }
  }
  return {
    value,
    estimated: true, source: 'interpolation', first: before.date, last: after.date,
  };
}

function measureCycleDistance(from, to, groups, estimates) {
  const start = counterAt(from, groups, estimates), end = counterAt(to, groups, estimates);
  if (start.reason || end.reason) return { reason: start.reason ?? end.reason };
  const estimated = start.estimated || end.estimated;
  if (start.source === 'interpolation' || end.source === 'interpolation') {
    // Every observation used between the outermost interpolation bounds must agree.
    const first = start.first < end.first ? start.first : end.first;
    const last = start.last > end.last ? start.last : end.last;
    const span = groups.filter((group) => group.date >= first && group.date <= last);
    if (span.some((group, index) => group.values.length !== 1 || index > 0 && group.values[0] < span[index - 1].values[0])) return { reason: 'ambiguous' };
  }
  const distance = end.value - start.value;
  if (distance <= 0 && estimated) return { reason: 'ambiguous' };
  if (distance <= 0) return { reason: distance === 0 ? 'zeroDistance' : 'decrease' };
  return { distance, estimated };
}

// Only the closing fill's own observed counter can anchor the preceding fill.
// Never chain estimates or promote a time interpolation to an odometer reading.
function estimateFuelCounters({ intervals, checks }) {
  const estimates = new Map(), counterConflicts = new Map();
  for (const cycle of intervals.values()) {
    const { from, to } = cycle, trip = to.tripComputer;
    if (trip?.period !== 'tank' || trip.distance == null || from.odometer != null || to.odometer == null) continue;
    const distance = Number(trip.distance), value = to.odometer - distance;
    const conflict = counterConflict(from, to, value, checks, cycle.reason);
    if (conflict) {
      counterConflicts.set(from.id, conflict);
      continue;
    }
    if (trip.preferInterpolation && cycle.interpolatedDistance != null) continue;
    estimates.set(from.id, { value, source: 'dashboard', sourceId: to.id, estimated: true, first: from.date, last: from.date });
  }
  return { estimates, counterConflicts };
}

function counterConflict(from, to, value, groups, reason) {
  const start = formatDate(from.date), end = formatDate(to.date);
  if (value < 0) return `Le compteur estimé au ${start} serait négatif (${formatMileage(value)}). Vérifiez la distance de bord du ${end}.`;
  if (value === to.odometer) return `La distance de bord du ${end} est nulle. Impossible d’estimer le compteur du ${start}.`;
  const prior = groups.findLast(group => group.date < from.date && group.values.at(-1) > value);
  const next = groups.find(group => group.date > from.date && group.values[0] < value);
  const same = groups.find(group => group.date === from.date && group.values.some(km => km !== value));
  const other = prior ?? next ?? same;
  if (other) {
    const km = prior ? prior.values.at(-1) : next ? next.values[0] : same.values.find(km => km !== value);
    return `Le compteur estimé au ${start} (${formatMileage(value)}) est incompatible avec le relevé du ${formatDate(other.date)} (${formatMileage(km)}). Vérifiez la distance de bord du ${end} et les dates.`;
  }
  // Check all operations inside the cycle, including services and the
  // vehicle's dated reading. A plausible starting value alone is not enough.
  let previous = null;
  for (const group of groups) {
    if (group.date < from.date) continue;
    if (group.date > to.date) {
      if (group.values[0] < to.odometer) return `Le compteur du ${end} (${formatMileage(to.odometer)}) dépasse le relevé ultérieur du ${formatDate(group.date)} (${formatMileage(group.values[0])}). Vérifiez les dates.`;
      continue;
    }
    if (previous && previous.values.at(-1) > group.values[0]) {
      return `Le compteur recule entre le ${formatDate(previous.date)} (${formatMileage(previous.values.at(-1))}) et le ${formatDate(group.date)} (${formatMileage(group.values[0])}). Vérifiez les dates.`;
    }
    previous = group;
  }
  if (reason === 'decrease') return `Le compteur recule entre les pleins du ${start} et du ${end}. Vérifiez les relevés intermédiaires.`;
  return null;
}

const purchasePrice = (record) => {
  const cost = recordCost(record).total, litres = Number(record.fuel?.litres);
  const price = cost !== null && Number(cost) >= 0 && litres > 0 && Number.isFinite(litres) ? Number(cost) / litres : NaN;
  return Number.isFinite(price) ? price : null;
};

/** Rebuild the moving tank price from active history; never persist derived stock. */
function valueCycles(history, cycles, capacity, readings, intervals, estimates) {
  const byEnd = new Map(cycles.map((cycle) => [cycle.to.id, cycle]));
  let previousFull = null, tankPrice = null;
  for (let index = 0; index < history.length; index++) {
    const end = history[index];
    if (end.fuel?.fullTank !== true) continue;
    const endPrice = purchasePrice(end);
    if (previousFull === null) {
      // The existing fuel is initially valued at this first full tank's own price.
      tankPrice = endPrice;
      previousFull = index;
      continue;
    }
    // A selected zero distance cannot be averaged, but the verified receipts
    // must still carry the real tank mixture forward to the following trip.
    const raw = intervals.get(end.id);
    const cycle = byEnd.get(end.id) ?? (raw?.distance > 0 ? { ...raw, counterDistance: raw.distance } : null);
    let cost = 0, stock = capacity, price = tankPrice, valid = capacity > 0;
    if (!cycle || cycle.litres == null || cycle.from.id !== history[previousFull].id) valid = false;
    if (valid) {
      const additions = history.slice(previousFull + 1, index + 1);
      let previous = cycle.from;
      for (const addition of additions) {
        // Partial fills need an observable or admissibly interpolated distance too.
        const segment = additions.length === 1 ? { distance: cycle.distance } : measureCycleDistance(previous, addition, readings, estimates);
        // Stock follows receipts, even if the driver prefers another distance.
        const consumed = segment.reason ? NaN : additions.length === 1 ? Number(cycle.litres)
          : Number(cycle.litres) * segment.distance / (cycle.counterDistance ?? 0);
        const added = Number(addition.fuel?.litres);
        const remaining = stock - consumed;
        const tolerance = Math.max(1, capacity) * 1e-9;
        if (!Number.isFinite(consumed) || consumed < 0 || remaining < -tolerance || !(added > 0) || remaining + added > capacity + tolerance) {
          valid = false; break;
        }
        // Unknown prices propagate until no fuel from the unknown stock remains.
        if (consumed > 0 && price === null) cost = null;
        else if (cost !== null) cost += consumed * (price ?? 0);
        const left = Math.max(0, remaining), boughtPrice = purchasePrice(addition);
        stock = left + added;
        price = left <= tolerance ? boughtPrice : price === null || boughtPrice === null ? null : (left * price + added * boughtPrice) / stock;
        previous = addition;
      }
    }
    if (cycle) {
      cycle.estimatedFuelCost = valid && Number.isFinite(cost) ? cost : null;
      const value = cycle.estimatedFuelCost === null ? NaN : cycle.estimatedFuelCost / cycle.distance;
      cycle.estimatedCostPerKm = Number.isFinite(value) ? value : null;
    }
    // A complete replacement can recover a known stock after a broken cycle.
    const emptied = capacity > 0 && Math.abs(Number(end.fuel?.litres) - capacity) <= Math.max(1, capacity) * 1e-9;
    tankPrice = valid && Number.isFinite(price) ? price : emptied ? endPrice : null;
    previousFull = index;
  }
}

function estimatedCostSummary(cycles) {
  const known = cycles.filter((cycle) => Number.isFinite(cycle.estimatedCostPerKm));
  const distance = known.reduce((sum, cycle) => sum + cycle.distance, 0);
  const value = distance > 0 ? known.reduce((sum, cycle) => sum + cycle.estimatedFuelCost, 0) / distance : NaN;
  return {
    estimatedCostPerKm: Number.isFinite(value) ? value : null,
    costedCycleDistance: distance, costedCycles: known.length, uncostedCycles: cycles.length - known.length,
  };
}

// A unique reading on the fill date also brackets a consumption interval.
// Earlier and later readings only bound it. Neither becomes a new counter.
function fillBounds(record, { checks, byDate }) {
  if (record.odometer != null) return { min: record.odometer, max: record.odometer, observed: true };
  const same = byDate.get(record.date);
  if (same) return { min: same.values[0], max: same.values.at(-1), observed: same.values.length === 1 };
  // An explicit trip reset can rule out a remainder, but cannot supply one.
  const before = checks.findLast(group => group.date <= record.date);
  const after = checks.find(group => group.date >= record.date);
  if (before && before === after) return { min: before.values[0], max: before.values.at(-1) };
  return { min: before?.values.at(-1) ?? 0, max: after?.values[0] ?? Infinity };
}

// Check every continuous stretch, including shorter ones bounded by a service
// or a dated vehicle reading. Missing legs can only increase the known sum.
function distanceConflict(bounds, lengths, significant) {
  for (let from = 0; from < lengths.length; from++) {
    let km = 0, missing = false;
    for (let to = from + 1; to <= lengths.length; to++) {
      const length = lengths[to - 1];
      if (length == null) missing = true;
      else km += length;
      const max = bounds[to].max - bounds[from].min;
      const min = bounds[to].min - bounds[from].max;
      if (max < 0 || min > max) continue; // An inversion has its own diagnostic.
      const limit = km > max ? max : !missing && km < min ? min : null;
      if (limit != null && significant(km, limit, from, to)) return { from, to, km, missing, min, max, limit };
    }
  }
  return null;
}

function distanceSummary(span, { from, to, km, missing, min, max, limit }, manual) {
  const qualifier = min === max ? '' : limit === max ? 'au plus ' : 'au moins ';
  const amount = (missing ? 'au moins ' : '') + formatMileage(km);
  const source = manual ? `les distances retenues totalisent ${amount}, interpolation incluse` : `le tableau de bord indique ${amount}`;
  return `Du ${formatDate(span[from].from.date)} au ${formatDate(span[to - 1].to.date)}, ${source}. Les compteurs indiquent ${qualifier}${formatMileage(limit)}.`;
}

function reconcileSpan(span, bounds, context, trips) {
  const sources = span.map(cycle => trips.get(cycle.to.id));
  const board = sources.map(trip => trip?.match ? trip.board.distance : null);
  if (!board.some(value => value != null)) return;
  const chosen = board.map((km, i) => km == null ? null : sources[i].selected.distance);
  const automatic = span.filter((cycle, i) => board[i] == null);
  if (automatic.length) {
    const start = bounds[0], end = bounds.at(-1);
    const exact = start.observed && end.observed;
    const lengths = span.map((cycle, i) => chosen[i] ?? cycle.distance);
    // Resolve a unique remainder before judging a calendar interpolation.
    // The interpolation may already have crossed a later board estimate.
    const single = automatic.length === 1 && automatic[0];
    const residual = single && exact && single.interpolatedDistance != null
      ? end.min - start.min - chosen.reduce((sum, length) => sum + (length ?? 0), 0)
      : null;
    if (residual > 0) lengths[span.indexOf(single)] = residual;
    const conflict = distanceConflict(bounds, lengths, (a, b) => Math.abs(a - b) > 1e-7);
    for (const cycle of automatic) {
      if (conflict && cycle.estimated) {
        cycle.reason = 'ambiguous';
        cycle.distance = undefined;
        cycle.estimated = false;
      } else if (!conflict && residual > 0 && Math.abs((cycle.distance ?? 0) - residual) > 1e-7) {
        cycle.counterDistance = cycle.distance;
        cycle.distance = residual;
        cycle.reason = undefined;
        cycle.estimated = true;
      } else continue;
      if (trips.has(cycle.to.id)) trips.set(cycle.to.id, compareTrip(cycle.to, context, cycle));
    }
  }

  // A deliberate mix of calendar and dashboard values can cover more or less
  // than the observed span. Explain its effect without flagging a driver error.
  const manual = chosen.map((km, i) => km != null && sources[i].estimated);
  if (manual.includes(true)) {
    const mismatch = distanceConflict(bounds, chosen, (km, limit, from, to) =>
      distanceDiverges(km, limit) && manual.slice(from, to).includes(true));
    if (mismatch) {
      const note = distanceSummary(span, mismatch, true);
      for (const trip of sources.slice(mismatch.from, mismatch.to)) {
        if (trip?.match && trip.board.distance != null) trip.distanceNote = note;
      }
    }
  }

  // Warnings compare independent inputs only. Never use an interpolation or
  // a reconstructed counter as evidence against a dashboard reading.
  const issue = distanceConflict(bounds, board, distanceDiverges);
  if (!issue) return;
  const message = distanceSummary(span, issue, false) + ' Vérifiez les distances et les dates.';
  for (const trip of sources.slice(issue.from, issue.to)) {
    if (trip?.match && trip.board.distance != null && !trip.warnings.some(w => w.code === 'counterConflict' || w.code === 'distance')) {
      trip.warnings.push({ code: 'tankDistance', text: message });
    }
  }
}

function reconcileDistances(context, trips) {
  if (!trips.size) return;
  let span = [], bounds = [];
  const finish = () => {
    if (span.length) reconcileSpan(span, bounds, context, trips);
    span = []; bounds = [];
  };
  for (const interval of context.intervals.values()) {
    if (interval.reason === 'decrease' || span.at(-1)?.to !== interval.from) finish();
    if (interval.reason === 'decrease') continue;
    if (!span.length) bounds.push(fillBounds(interval.from, context));
    const end = fillBounds(interval.to, context);
    bounds.push(end);
    span.push(interval);
    if (end.observed) finish();
  }
  finish();
}

/** Shared by live form checks, the journal and the statistical views. */
export function fuelPeriods(vehicle, date = today()) {
  const actual = vehicle.records.filter((record) => record.type === 'fuel' && record.status !== 'planned');
  const undated = actual.filter((record) => !record.date).length;
  const future = actual.filter((record) => record.date > date).length;
  const history = actual.filter((record) => record.date && record.date <= date).sort((a, b) => a.date.localeCompare(b.date) || (a.odometer ?? Infinity) - (b.odometer ?? Infinity) || a.id.localeCompare(b.id));
  const theoreticalTankCapacity = vehicle.fuelTankCapacity ?? null;
  const effectiveTankCapacity = Math.max(Number(theoreticalTankCapacity), Number(largestRecordedRefuel(vehicle, date)));
  const intervals = new Map(), issues = [];
  const readings = mileageHistory(vehicle, { date }).groups;
  const daily = new Map();
  for (const record of history) {
    if (!daily.has(record.date)) daily.set(record.date, []);
    daily.get(record.date).push(record);
  }
  const ambiguousDays = new Set([...daily].filter(([, entries]) => {
    const seen = new Set();
    const duplicate = entries.some((entry) => {
      if (entry.odometer === null) return false;
      if (seen.has(entry.odometer)) return true;
      seen.add(entry.odometer); return false;
    });
    return duplicate || entries.length > 1 && entries.some((entry) => entry.fuel?.fullTank === true) && entries.some((entry) => entry.odometer === null);
  }).map(([entryDate]) => entryDate));
  let anchor = null, previousKnown = null, litres = '0', complete = true, decreasing = false;
  for (const record of history) {
    if (ambiguousDays.has(record.date)) {
      issues.push({ id: record.id, date: record.date, reason: 'ambiguous' });
      anchor = previousKnown = null; litres = '0'; complete = true; decreasing = false;
      continue;
    }
    if (record.odometer !== null && previousKnown !== null && record.odometer < previousKnown) {
      issues.push({ id: record.id, date: record.date, reason: 'decrease' });
      decreasing = true;
    }
    if (record.odometer !== null) previousKnown = record.odometer;
    if (anchor) {
      if (record.fuel?.litres == null) complete = false;
      else litres = sumAmounts([litres, record.fuel.litres]);
    }
    if (record.fuel?.fullTank === true) {
      if (anchor && !undated) {
        const result = decreasing ? { reason: 'decrease' } : measureCycleDistance(anchor, record, readings);
        intervals.set(record.id, { from: anchor, to: record, litres: complete ? litres : null,
          interpolatedDistance: result.estimated ? result.distance : null, ...result });
      }
      anchor = record; litres = '0'; complete = true; decreasing = false;
    }
  }
  const context = tripContext(vehicle, readings, history, date, intervals, ambiguousDays, undated), trips = new Map();
  const { estimates, counterConflicts } = estimateFuelCounters(context);
  for (const cycle of intervals.values()) {
    const { from, to } = cycle;
    if (cycle.reason === 'decrease' || !estimates.size) continue;
    if (from.odometer == null || to.odometer == null) {
      const result = measureCycleDistance(from, to, readings, estimates);
      cycle.reason = result.reason;
      cycle.distance = result.distance;
      cycle.estimated = result.estimated;
    }
  }
  context.estimates = estimates;
  context.counterConflicts = counterConflicts;
  for (const record of vehicle.records) {
    if (record.tripComputer) trips.set(record.id, compareTrip(record, context, intervals.get(record.id)));
  }
  reconcileDistances(context, trips);
  if (trips.size > 1) checkTripSeries(trips, intervals);
  const cycles = [];
  for (const interval of intervals.values()) {
    const trip = trips.get(interval.to.id);
    const selected = trip?.match ? trip.selected : null;
    const distance = selected?.distance ?? interval.distance;
    if (interval.reason && interval.reason !== 'decrease' && !(distance > 0)) {
      issues.push({ id: interval.to.id, date: interval.to.date, reason: interval.reason });
    }
    const consumption = selected?.consumption ?? (interval.litres === null ? null : ratio(interval.litres, distance));
    if (!(distance > 0) || consumption == null) continue;
    const sources = selected && trip.sources;
    const dashboard = !!sources && (sources.distance === 'dashboard' || sources.consumption === 'dashboard'
      || sources.consumption === 'station' && trip.reference.distance == null
      || sources.consumption === 'reference' && sources.consumed === 'dashboard');
    cycles.push({ ...interval, counterDistance: interval.counterDistance ?? interval.distance, distance, consumption, dashboard,
      estimated: selected ? trip.estimated : !!interval.estimated });
  }
  return { cycles, issues, history, future, undated, theoreticalTankCapacity, effectiveTankCapacity, readings, trips, estimates, counterConflicts, tankIntervals: intervals };
}

function consumptionSummary(cycles, distance) {
  const dashboardCycles = cycles.filter((cycle) => cycle.dashboard).length;
  const consumption = dashboardCycles
    ? cycles.reduce((sum, cycle) => sum + cycle.consumption * cycle.distance, 0) / distance
    : ratio(sumAmounts(cycles.map((cycle) => cycle.litres)), distance);
  return { consumption, dashboardCycles };
}

export function fuelStatistics(vehicle, { period = 'all', date = today() } = {}) {
  const range = statisticsRange(period, date);
  const { cycles, issues, history, future, undated, theoreticalTankCapacity, effectiveTankCapacity, readings, trips, estimates, counterConflicts, tankIntervals } = fuelPeriods(vehicle, date);
  const records = history.filter((record) => inRange(record.date, range));
  const selectedTrips = [...trips.values()].filter(({ record }) => record.status !== 'planned' && record.date && inRange(record.date, range))
    .sort((a, b) => b.end.localeCompare(a.end) || (b.endKm ?? 0) - (a.endKm ?? 0));
  valueCycles(history, cycles, effectiveTankCapacity, readings, tankIntervals, estimates);
  const selectedCycles = cycles.filter((cycle) => inRange(cycle.to.date, range));
  const intervals = [];
  for (let i = 1; i < readings.length; i++) {
    const from = readings[i - 1], to = readings[i];
    if (!inRange(from.date, range) || !inRange(to.date, range)) continue;
    const valid = usableMileageInterval(readings, i);
    intervals.push({ from: from.date, to: to.date, distance: valid ? to.values[0] - from.values[0] : null });
  }
  const dates = [...records.map((record) => record.date), ...intervals.map((interval) => interval.to)].sort();
  const months = [];
  if (dates.length) {
    let cursor = (range.start ?? dates[0]).slice(0, 7);
    const end = (range.period === 'all' ? dates.at(-1) : range.end).slice(0, 7);
    while (cursor <= end) {
      months.push(cursor);
      const year = Number(cursor.slice(0, 4)), month = Number(cursor.slice(5));
      cursor = `${String(month === 12 ? year + 1 : year).padStart(4, '0')}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}`;
    }
  }
  const purchasesByMonth = byMonth(records, (record) => record.date), cyclesByMonth = byMonth(selectedCycles, (cycle) => cycle.to.date), distancesByMonth = byMonth(intervals, (interval) => interval.to);
  const buckets = months.map((key) => {
    const purchases = purchasesByMonth.get(key) ?? [];
    const finished = cyclesByMonth.get(key) ?? [];
    const distances = distancesByMonth.get(key) ?? [];
    const costs = purchases.map(recordCost), known = distances.filter((interval) => interval.distance !== null);
    const cycleDistance = finished.reduce((sum, cycle) => sum + cycle.distance, 0);
    const price = fuelPrice(purchases);
    return {
      key, records: purchases, cycles: finished, intervals: distances,
      ...estimatedCostSummary(finished),
      estimatedCycles: finished.filter((cycle) => cycle.estimated).length,
      cost: sumKnown(costs.map((cost) => cost.total ?? cost.subtotal)), partialCost: costs.filter((cost) => cost.total === null).length,
      averagePricePerLitre: price.value, priceExcluded: price.excluded,
      litres: sumKnown(purchases.map((record) => record.fuel?.litres ?? null)), missingLitres: purchases.filter((record) => record.fuel?.litres == null).length,
      distance: known.length ? known.reduce((sum, interval) => sum + interval.distance, 0) : null,
      distanceIssues: distances.length - known.length,
      ...consumptionSummary(finished, cycleDistance),
    };
  });
  const costs = records.map(recordCost), knownDistances = intervals.filter((interval) => interval.distance !== null);
  const cycleDistance = selectedCycles.reduce((sum, cycle) => sum + cycle.distance, 0);
  const price = fuelPrice(records);
  return {
    range, records, buckets, cycles: selectedCycles, issues: issues.filter((issue) => inRange(issue.date, range)), undated, future,
    readings, estimates, counterConflicts,
    theoreticalTankCapacity, effectiveTankCapacity: effectiveTankCapacity || null,
    ...estimatedCostSummary(selectedCycles),
    estimatedCycles: selectedCycles.filter((cycle) => cycle.estimated).length,
    cost: sumKnown(costs.map((cost) => cost.total ?? cost.subtotal)), partialCost: costs.filter((cost) => cost.total === null).length,
    averagePricePerLitre: price.value, priceExcluded: price.excluded,
    distance: knownDistances.length ? knownDistances.reduce((sum, interval) => sum + interval.distance, 0) : null,
    distanceIssues: intervals.length - knownDistances.length,
    ...consumptionSummary(selectedCycles, cycleDistance), cycleDistance, trips: selectedTrips,
  };
}

