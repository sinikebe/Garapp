import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGarage } from '../public/assets/js/garage.js';
import { backupBlob, readBackupFile } from '../public/assets/js/backups.js';
import { compareGarages, mergeGarages } from '../public/assets/js/backup-merge.js';
import { moveRecordToTrash, restoreTrashedRecord } from '../public/assets/js/record-trash.js';
import { fuelPeriods, fuelStatistics } from '../public/assets/js/fuel-statistics.js';
import { graphData } from '../public/assets/js/graph-data.js';
import { fuelMarkup } from '../public/assets/js/fuel-view.js';
import { recordsMarkup } from '../public/assets/js/overview-view.js';
import { readTrip } from '../public/assets/js/trip-computer.js';
import { tripDetail } from '../public/assets/js/trip-view.js';

const date = '2026-03-31';
const fill = (id, day, odometer, litres, fullTank = true) => ({
  id, type: 'fuel', title: 'Ravitaillement fictif', date: day, odometer, fuel: { litres, fullTank }, totalAmount: '60',
});
const first = fill('a', '2026-01-01', 1000, '30');
const end = fill('b', '2026-01-08', 1500, '30');
const reading = (id, day, odometer) => ({ id, type: 'reading', title: 'Relevé fictif', date: day, odometer });
const garage = (records) => parseGarage(JSON.stringify({ version: 2, activeId: 'auto', vehicles: [
  { id: 'auto', name: 'Véhicule fictif', fuelTankCapacity: '50', components: [], records },
] }));
const car = (records) => garage(records).vehicles[0];
const withTrip = (values, record = end) => ({ ...record, tripComputer: readTrip({ period: 'tank', ...values }) });
const check = (entries) => fuelPeriods(car(entries), date).trips.get('b');
const codes = (trip) => trip.warnings.map(({ code }) => code);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
const board = { distance: '600', consumed: '48', consumption: '8', coasting: '60', speed: '60' };
const override = { consumptionSource: 'dashboard', distanceSource: 'dashboard', consumedSource: 'dashboard' };

// Synthetic history with a long drive just before an intermediate reading.
const noStart = fill('m', '2026-01-04', null, '20');
const service = reading('r', '2026-01-05', 1800);
const closure = fill('b', '2026-01-09', 2000, '30');
const tripValues = { distance: '800', consumption: '3,8', coasting: '520', distanceSource: 'reference' };
const history = (values = tripValues) => [first, noStart, service, withTrip(values, closure)];

test('a matching trip outranks interpolation and reconstructs the earlier counter without editing it', () => {
  const vehicle = car(history()), before = structuredClone(vehicle);
  const { trips, estimates, readings, issues } = fuelPeriods(vehicle, date);
  const trip = trips.get('b');
  assert.equal(estimates.get('m').value, 1200);
  assert.equal(estimates.get('m').source, 'dashboard');
  assert.equal(trip.startKm, null);
  assert.equal(trip.reference.distance, null);
  assert.equal(trip.deltas.distance, undefined);
  assert.equal(trip.interpolatedDistance, 400);
  assert.equal(trip.sources.distance, 'dashboard');
  assert.equal(trip.selected.distance, 800);
  assert.equal(trip.selected.consumption, 3.75);
  near(trip.deltas.consumption.delta, .05);
  assert.deepEqual(codes(trip), []);
  assert.deepEqual(issues, []);
  assert.equal(readings.some(group => group.date === noStart.date), false);
  const earlier = recordsMarkup([vehicle.records[1]], vehicle);
  assert.match(earlier, /≈ 1\s200 km · estimé \(distance de bord\)/);
  assert.doesNotMatch(earlier, /Kilométrage inconnu/);
  assert.doesNotMatch(recordsMarkup(vehicle.records, vehicle), /À vérifier|7,5 L/);
  assert.match(tripDetail(trip), /Compteur estimé.*1\s200 km.*distance de bord/);
  const stats = fuelStatistics(vehicle, { date });
  assert.deepEqual(stats.cycles.map(item => item.distance), [200, 800]);
  assert.equal(stats.consumption, 5);
  assert.equal(stats.estimatedCycles, 1);
  assert.equal(stats.dashboardCycles, 1);
  assert.equal(graphData(vehicle, { date }).series.consumption.points[0].values[0], 5);
  assert.deepEqual(vehicle, before);
  vehicle.records[1].odometer = 1500;
  const exact = fuelPeriods(vehicle, date);
  assert.equal(exact.estimates.size, 0);
  assert.equal(exact.trips.get('b').selected.distance, 500);
  assert.deepEqual(codes(exact.trips.get('b')), ['consumption', 'distance', 'coasting']);
});

test('deductions work in either direction without brackets and never cascade through missing counters', () => {
  const b = withTrip({ distance: '500,5' }, { ...end, odometer: null });
  const c = withTrip({ distance: '100' }, fill('c', '2026-01-09', null, '10'));
  const forward = fuelPeriods(car([first, b, c]), date);
  assert.equal(forward.estimates.get('b').value, 1500.5);
  assert.equal(forward.estimates.has('c'), false);
  assert.deepEqual(forward.cycles.map(item => item.distance), [500.5, 100]);
  assert.deepEqual(forward.issues, []);
  const back = fuelPeriods(car([noStart, withTrip({ distance: '800' }, closure)]), date);
  assert.equal(back.estimates.get('m').value, 1200);
  assert.equal(back.trips.get('b').reference.distance, null);
  assert.deepEqual(back.issues, []);
  assert.equal(fuelPeriods(car([noStart, b]), date).estimates.size, 0);
});

test('a deliberate interpolation survives backup but cannot manufacture warnings or replace a real reading', async () => {
  const source = garage(history({ ...tripValues, distanceSource: 'interpolation' }));
  const restored = await readBackupFile(backupBlob(source));
  assert.deepEqual(restored.garage, source);
  const vehicle = restored.garage.vehicles[0];
  const periods = fuelPeriods(vehicle, date), trip = periods.trips.get('b');
  assert.equal(trip.selected.distance, 400);
  assert.equal(trip.selected.consumption, 7.5);
  assert.equal(trip.reference.consumption, 3.75);
  assert.equal(trip.estimated, true);
  assert.equal(periods.estimates.get('m').source, 'interpolation');
  assert.deepEqual(codes(trip), []);
  assert.match(tripDetail(trip), /Estimation/);
  assert.match(recordsMarkup(vehicle.records, vehicle), /≈ 7,5 L/);
  vehicle.records[1].odometer = 1300;
  assert.equal(fuelPeriods(vehicle, date).trips.get('b').selected.distance, 700);
  assert.throws(() => garage([first, { ...end, tripComputer: { period: 'tank', preferInterpolation: 'yes' } }]));
});

test('the last resort is labelled and excluded from distance, speed, coasting and consumption alerts', () => {
  const trip = check(history({ consumption: '3,8', coasting: '520' }));
  assert.equal(trip.sources.distance, 'estimate');
  assert.equal(trip.selected.distance, 400);
  assert.equal(trip.reference.consumption, null);
  assert.deepEqual(trip.deltas, {});
  assert.deepEqual(codes(trip), []);
  assert.deepEqual(codes(check(history({ speed: '0' }))), []);
  assert.deepEqual(codes(check(history({ consumption: '3,8', speed: '0' }))), ['speed']);
  const real = check(history({ distance: '800', consumed: '40', consumption: '12' }));
  assert.deepEqual(codes(real), ['consumption', 'consumed', 'ratio']);
  assert.equal(real.deltas.distance, undefined);
});

test('only unambiguous cycles with compatible periods and a plausible counter support deductions', () => {
  const estimate = records => fuelPeriods(car(records), date).estimates.get('m');
  const link = (values, record = closure) => withTrip({ distance: '800', ...values }, record);
  for (const entries of [
    [noStart, link({ period: 'day' }, { ...closure, date: '2026-01-05' })],
    [noStart, link({ period: 'week' }, { ...closure, date: '2026-01-11' })],
    [noStart, link({ period: 'custom', startDate: '2026-01-03' })],
    [noStart, link({}, { ...closure, status: 'planned' })],
    [noStart, link({}, { ...closure, fuel: { ...closure.fuel, fullTank: false } })],
    [noStart, link({}, { ...closure, date: '2026-05-01' })],
    [noStart, link({ distance: '0' })], [noStart, link({ distance: '3000' })],
    [noStart, link({}), fill('dup', noStart.date, null, '10')],
    [noStart, link({}), { ...first, date: null }],
  ]) assert.equal(estimate(entries), undefined);
  assert.equal(estimate([noStart, link({ period: 'custom', startDate: noStart.date })]).value, 1200);
  const conflict = check([noStart, reading('r', '2026-01-05', 1100), link({})]);
  assert.ok(codes(conflict).includes('counterConflict'));
  assert.equal(conflict.startEstimate, undefined);
  const both = [first, link({ distance: '100' }, noStart), link({})];
  assert.notEqual(estimate(both)?.source, 'dashboard');
  assert.ok(codes(check(both)).includes('counterConflict'));
  const consistent = [first, link({ distance: '200' }, noStart), link({})];
  assert.equal(estimate(consistent).value, 1200);
  const rounded = [first, link({ distance: '200.3' }, noStart), link({})];
  assert.equal(estimate(rounded).source, 'dashboard');
  assert.deepEqual(codes(check(rounded)), []);
  const reversed = [first, link({ distance: '700' }, noStart), fill('other', '2026-01-05', null, '10'), link({})];
  assert.notEqual(estimate(reversed)?.source, 'dashboard');
  assert.ok(codes(check(reversed)).includes('counterConflict'));
});

test('a deduction supports partial fill costs and disappears when its source is removed', () => {
  const partial = fill('p', '2026-01-06', 1600, '10', false);
  const entries = [noStart, partial, withTrip({ distance: '800', consumption: '5' }, closure)];
  const source = garage(entries);
  const data = fuelStatistics(source.vehicles[0], { date });
  assert.equal(data.cycleDistance, 800);
  assert.equal(data.consumption, 5);
  assert.equal(data.cycles[0].litres, '40');
  // 20 L at 3 per litre, then 20 L at the new blend of (30 × 3 + 10 × 6) / 40.
  near(data.estimatedCostPerKm, (60 + 75) / 800);
  const trashed = moveRecordToTrash(source, 'auto', 'b', '2026-03-05T00:00:00.000Z');
  assert.equal(fuelPeriods(trashed.vehicles[0], date).estimates.size, 0);
  const restored = restoreTrashedRecord(trashed, 'auto', 'b');
  assert.equal(fuelPeriods(restored.vehicles[0], date).estimates.get('m').value, 1200);
  restored.vehicles[0].records.find(item => item.id === 'b').tripComputer = readTrip({ period: 'day', distance: '800' });
  assert.equal(fuelPeriods(restored.vehicles[0], date).estimates.size, 0);
});

test('all fields are optional, locale decimals retain precision, zero is distinct from absence', () => {
  assert.equal(readTrip({ period: 'custom' }), undefined);
  const trip = readTrip({ period: 'day', consumption: '5,120000000000000001', coasting: '0' });
  assert.equal(trip.consumption, '5.120000000000000001');
  assert.equal(trip.coasting, '0'); assert.equal(trip.distance, null);
  const zero = check([first, withTrip({ consumption: '0', consumed: '0', coasting: '0', ...override })]);
  assert.equal(zero.selected.consumption, 0); assert.equal(zero.selected.consumed, 0);
  assert.equal(zero.share, 0); assert.equal(zero.hours, null);
});

test('default estimates and their independent checks never follow the chosen override', () => {
  const values = [first, withTrip(board)];
  const trip = check(values);
  assert.deepEqual(trip.selected, { consumption: 6, distance: 500, consumed: 30 });
  assert.deepEqual(codes(trip), ['consumption', 'distance', 'consumed']);
  const chosen = check([first, withTrip({ ...board, ...override })]);
  assert.deepEqual(chosen.selected, { consumption: 8, distance: 600, consumed: 48 });
  assert.deepEqual(chosen.reference, trip.selected);
  assert.deepEqual(codes(chosen), codes(trip));
  assert.equal(chosen.share, 10); assert.equal(chosen.hours, 10);
  assert.match(tripDetail(chosen), /Station et compteur · 6 L\/100 km/);
  assert.match(tripDetail(chosen), /Compteur · 500 km/);
  assert.match(tripDetail(chosen), /Station · 30 L/);
  const mixed = check([first, withTrip({ ...board, distanceSource: 'dashboard' })]);
  assert.equal(mixed.selected.consumption, 5);
  assert.equal(mixed.reference.consumption, 6);
  assert.ok(codes(mixed).includes('selection'));
  const fixed = check([first, withTrip({ ...board, ...override, consumptionSource: 'station' })]);
  assert.equal(fixed.selected.consumption, 6);
  const originalRate = withTrip({ ...board, consumedSource: 'dashboard', consumptionSource: 'station' });
  assert.equal(fuelStatistics(car([first, originalRate]), { date }).dashboardCycles, 0);
});

test('weighted consumption, graph, journal and table use the chosen data without editing purchases or stock', () => {
  const vehicle = car([first, withTrip({ ...board, ...override }), fill('c', '2026-01-20', 1900, '20')]);
  const original = structuredClone(vehicle);
  const data = fuelStatistics(vehicle, { date });
  near(data.consumption, 6.8); near(data.buckets[0].consumption, 6.8);
  assert.equal(data.cycleDistance, 1000); assert.equal(data.cost, '180');
  assert.equal(data.dashboardCycles, 1); assert.equal(data.buckets[0].litres, '80');
  near(data.cycles[0].estimatedFuelCost, 60); near(data.cycles[1].estimatedFuelCost, 40);
  const graph = graphData(vehicle, { date });
  assert.equal(graph.series.consumption.points[0].dashboard, true);
  near(graph.series.consumption.points[0].values[0], 6.8);
  assert.equal(graph.series.litres.points[1].values[0], 30);
  assert.match(fuelMarkup(vehicle, { date }), /Relevés de bord/);
  assert.match(recordsMarkup([vehicle.records[1]], vehicle), /À vérifier/);
  assert.deepEqual(vehicle, original);
});

test('a preferred zero distance cannot divide by zero or erase the fuel blend for the next cycle', () => {
  const zero = withTrip({ distance: '0', distanceSource: 'dashboard' });
  const normal = fill('c', '2026-02-01', 1900, '20');
  const data = fuelStatistics(car([first, zero, normal]), { date });
  assert.equal(data.cycles.length, 1);
  assert.equal(data.cycles[0].to.id, 'c');
  assert.equal(data.consumption, 5);
  near(data.estimatedCostPerKm, .10);
  assert.doesNotMatch(tripDetail(data.trips[0]), /Infinity|NaN/);
  assert.match(tripDetail(data.trips[0]), /Station et compteur · 6 L\/100 km/);
});

test('daily readings compare exact counters only, even when attached to a full tank', () => {
  const daily = withTrip({ period: 'day', distance: '42,1', consumed: '2,5', consumption: '5,9', ...override });
  const prev = reading('r', '2026-01-07', 1458);
  const trip = check([first, prev, daily]);
  assert.equal(trip.startKm, 1458); assert.equal(trip.reference.distance, 42);
  assert.equal(trip.match, false); assert.equal(trip.reference.consumed, null);
  assert.deepEqual(codes(trip), []);
  assert.equal(fuelStatistics(car([first, prev, daily]), { date }).consumption, 6);
  assert.equal(check([first, daily]).reference.distance, null);
  const withStart = withTrip({ period: 'day', startOdometer: '1457', distance: '43' }, reading('b', '2026-01-08', 1500));
  assert.equal(check([withStart]).reference.distance, 43);
  assert.ok(codes(check([prev, withStart])).includes('start'));
});

test('weekly and custom trips can check several closed tanks and partial additions, without double counting', () => {
  const partial = fill('p', '2026-01-03', 1150, '5', false);
  const second = fill('s', '2026-01-04', 1250, '10');
  for (const period of ['week', 'custom']) {
    const closing = withTrip({ period, startDate: '2026-01-01', startOdometer: '1000', consumption: '13', consumptionSource: 'dashboard' });
    const data = fuelStatistics(car([first, partial, second, closing]), { date });
    assert.equal(data.trips[0].match, false);
    assert.deepEqual(data.trips[0].reference, { distance: 500, consumed: 45, consumption: 9 });
    assert.equal(data.cycles.length, 2); assert.equal(data.consumption, 9);
    assert.equal(data.trips[0].selected.consumption, 13);
    const exact = check([first, partial, closing]);
    assert.equal(exact.match, true); assert.equal(exact.reference.consumed, 35);
    assert.equal(check([first, partial, withTrip({ period, startDate: '2026-01-01', startOdometer: '1050', distance: '450' })]).reference.consumed, null);
  }
  assert.equal(check([first, withTrip(board, { ...end, fuel: { litres: '30', fullTank: false } })]).reference.consumed, null);
  const separate = withTrip({ period: 'week', startOdometer: '1000', consumed: '30' }, reading('b', end.date, end.odometer));
  const measured = fuelStatistics(car([first, { ...end, id: 'full' }, separate]), { date });
  assert.equal(measured.trips[0].reference.consumed, 30);
  assert.equal(measured.cycles.length, 1);
});

test('consecutive reset readings reconcile a full tank only with continuous, unique boundaries', () => {
  const day1 = withTrip({ period: 'day', distance: '250', consumed: '12' }, reading('d1', '2026-01-02', 1250));
  const day2 = withTrip({ period: 'day', distance: '250', consumed: '12' }, { ...end, date: '2026-01-03' });
  const trip = check([first, day1, day2]);
  assert.match(trip.series, /Cumul de 2 relevés/);
  assert.match(trip.series, /24 L d’après le véhicule, 30 L à la station/);
  assert.deepEqual(codes(trip), ['series-consumed']);
  assert.equal(trip.match, false);
  assert.equal(check([first, day2]).series, undefined);
  assert.equal(check([first, day1, { ...day1, id: 'duplicate' }, day2]).series, undefined);
  assert.equal(check([first, { ...day1, status: 'planned' }, day2]).series, undefined);
  const gap = withTrip({ period: 'day', distance: '240', consumed: '10', startOdometer: '1260' }, day2);
  assert.equal(check([first, day1, gap]).series, undefined);
});

test('calendar coincidence alone never makes a dashboard reset a full tank', () => {
  for (const [period, date] of [['week', '2026-01-08'], ['day', '2026-01-02']]) {
    const closing = { ...end, date };
    const values = { period, consumption: '12', consumptionSource: 'dashboard' };
    const independent = check([first, withTrip(values, closing)]);
    assert.equal(independent.match, false);
    assert.equal(independent.reference.consumed, null);
    assert.equal(independent.selected.consumption, 12);
    assert.equal(check([first, withTrip({ ...values, startOdometer: '1000' }, closing)]).match, true);
  }
});

test('removing a chosen reading restores the reference, without losing other measurements', () => {
  const original = readTrip({ period: 'tank', ...board, ...override });
  const edited = readTrip({ ...original, distance: '' }, original);
  assert.equal(edited.distanceSource, 'reference');
  assert.equal(edited.consumptionSource, 'dashboard');
  assert.equal(edited.consumed, '48');
});

test('cross checks remain useful without a station, tolerate display rounding and expose incompatible periods', () => {
  const row = reading('b', '2026-01-03', 1500);
  const abnormal = check([withTrip({ period: 'day', consumption: '6', consumed: '20', distance: '100', speed: '1', coasting: '101' }, row)]);
  assert.deepEqual(codes(abnormal), ['ratio', 'coasting', 'speed']);
  const input = { period: 'custom', startDate: '2026-02-01', distance: '20', coasting: '20', consumed: '2' };
  const reverse = check([first, withTrip(input, row)]);
  assert.ok(codes(reverse).includes('dates')); assert.ok(codes(reverse).includes('allCoasting'));
  assert.equal(reverse.reference.distance, null);
  const rounded = check([first, withTrip({ consumption: '5,9', consumed: '30,1', distance: '499,9', coasting: '0' })]);
  assert.deepEqual(codes(rounded), []);
  const inferred = check([withTrip({ consumption: '6', consumed: '30' }, row)]);
  assert.equal(inferred.impliedDistance, 500); assert.equal(inferred.selected.distance, null);
  assert.equal(check([withTrip({ consumption: '6', distance: '500' }, row)]).impliedLitres, 30);
});

test('a questionable counter or missing volume never vetoes the driver or fabricates a receipt', () => {
  const decrease = withTrip({ ...board, ...override }, { ...end, odometer: 100 });
  const data = fuelStatistics(car([first, decrease]), { date });
  assert.equal(data.consumption, 8);
  assert.ok(codes(data.trips[0]).includes('order'));
  assert.equal(data.trips[0].reference.distance, null);
  const missing = withTrip({ consumption: '5,5', ...override }, { ...end, fuel: { fullTank: true, litres: null } });
  const fuel = fuelStatistics(car([first, missing]), { date });
  assert.equal(fuel.consumption, 5.5); assert.equal(fuel.estimatedCostPerKm, null);
  assert.equal(fuel.buckets[0].missingLitres, 1);
  const unknown = withTrip({ distance: '600', ...override }, { ...end, odometer: null });
  assert.equal(fuelStatistics(car([first, unknown]), { date }).consumption, 5);
  const duplicate = check([first, withTrip(board), { ...end, id: 'duplicate' }]);
  assert.ok(codes(duplicate).includes('ambiguous'));
  assert.equal(duplicate.reference.consumed, null);
});

test('recalculation follows corrections, exclusions, backups, trash, restore and atomic merge choices', async () => {
  const source = garage([first, withTrip({ ...board, ...override })]);
  const restored = await readBackupFile(backupBlob(source));
  assert.deepEqual(restored.garage, source);
  const trashed = moveRecordToTrash(source, 'auto', 'b', '2026-03-05T00:00:00.000Z');
  assert.equal(fuelStatistics(trashed.vehicles[0], { date }).trips.length, 0);
  const recovered = restoreTrashedRecord(trashed, 'auto', 'b');
  assert.equal(fuelStatistics(recovered.vehicles[0], { date }).consumption, 8);
  const changed = structuredClone(source);
  changed.vehicles[0].records[1].tripComputer = readTrip({ period: 'day', speed: '70' });
  const comparison = compareGarages(source, changed);
  assert.equal(comparison.differences.length, 1);
  assert.equal(comparison.differences[0].label, 'Relevé de bord');
  const merged = mergeGarages(comparison, { [comparison.differences[0].id]: 'incoming' });
  assert.deepEqual(merged, changed);
  for (const extra of [{ date: '2026-05-01' }, { date: null }, { status: 'planned' }]) {
    const result = fuelStatistics(car([first, { ...withTrip(board), ...extra }]), { date });
    assert.equal(result.trips.length, 0); assert.equal(result.consumption, null);
  }
  const edited = structuredClone(source);
  edited.vehicles[0].records[0].odometer = 900;
  assert.equal(fuelStatistics(edited.vehicles[0], { date }).trips[0].reference.distance, 600);
});

test('malformed dates, negative numbers, unsafe sources and invalid backups are rejected', () => {
  for (const values of [{ period: 'bogus' }, { period: 'custom', startDate: '2026-02-31' }, { distance: '-1' },
    { consumption: '1e2' }, { period: 'day', startOdometer: '1e2' }, { speed: 'NaN' }, { consumedSource: 'other' }]) {
    assert.throws(() => withTrip({ ...board, ...values }));
  }
  for (const tripComputer of [null, [], { period: 'week', consumption: 6 }, { period: 'tank', speed: '-10' },
    { period: 'tank', distance: '<img>' }, { period: 'custom', startDate: '2026-13-01' }]) {
    assert.throws(() => garage([{ ...end, tripComputer }]));
  }
});
