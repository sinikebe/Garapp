import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGarage } from '../public/assets/js/garage.js';
import { backupBlob, readBackupFile } from '../public/assets/js/backups.js';
import { mileageHistory } from '../public/assets/js/statistics.js';
import { fuelPeriods, fuelStatistics } from '../public/assets/js/fuel-statistics.js';
import { graphData, graphLayout, distanceColumns } from '../public/assets/js/graph-data.js';
import { explorerSelection, explorerSvg, graphOperationMarkers } from '../public/assets/js/graph-view.js';
import { recordsMarkup } from '../public/assets/js/overview-view.js';
import { mountTripEditor, tripDetail, tripHistoryMarkup } from '../public/assets/js/trip-view.js';

const read = name => readFileSync(new URL('./fixtures/scenarios/' + name, import.meta.url), 'utf8');
const raw = read('garage.json'), expected = JSON.parse(read('expected.json'));
const options = { date: expected.date };
const vehicle = id => parseGarage(raw).vehicles.find(item => item.id === id);
const record = (car, id) => car.records.find(item => item.id === id);
const distances = columns => Object.fromEntries(columns.map(column => [column.key, column.value]));

test('portable scenarios preserve source values through calculations and exports', async () => {
  const { garage } = await readBackupFile(new File([raw], 'garage.json'));
  const original = structuredClone(garage);
  assert.deepEqual(garage.vehicles.map(car => car.id).sort(), Object.keys(expected.vehicles).sort());
  for (const car of garage.vehicles) {
    graphData(car, options);
    recordsMarkup(car.records, car);
  }
  assert.deepEqual(garage, original);
  assert.deepEqual((await readBackupFile(backupBlob(garage))).garage, original);
  assert.equal(record(garage.vehicles[0], 'start').odometer, null);
});

for (const [id, wanted] of Object.entries(expected.vehicles)) {
  test(`scenario ${id} · derived readings, conflicts and graph stay consistent in either input order`, () => {
    const car = vehicle(id);
    for (const records of [car.records, car.records.toReversed()]) {
      const current = { ...car, records }, data = graphData(current, options);
      const periods = fuelPeriods(current, options.date);
      assert.deepEqual(Object.fromEntries([...periods.estimates].map(([key, item]) => [key, item.value])), wanted.estimates);
      assert.deepEqual([...periods.counterConflicts.keys()].sort(), wanted.conflicts);
      const points = data.series.mileage.points.filter(point => point.estimated);
      assert.deepEqual(points.map(point => point.values[0]), Object.values(wanted.estimates));
      for (const key of wanted.conflicts) {
        assert.ok(periods.trips.get('end').warnings.some(w => w.code === 'counterConflict'));
        const date = record(car, key).date;
        assert.ok(!points.some(point => point.date === date));
        assert.match(explorerSelection(data, graphLayout(data), date), /Estimation incohérente/);
        assert.match(recordsMarkup([record(car, key)], car), /Estimation incohérente/);
      }
      if (wanted.monthlyKm) assert.deepEqual(distances(distanceColumns(data, 'month')), wanted.monthlyKm);
      if (wanted.yearlyKm) assert.deepEqual(distances(distanceColumns(data)), wanted.yearlyKm);
      const stats = fuelStatistics(current, options);
      if (wanted.consumption != null) assert.equal(stats.consumption, wanted.consumption);
      if (wanted.costPerKm != null) assert.equal(stats.estimatedCostPerKm, wanted.costPerKm);
    }
  });
}

test('an estimated point has a marker, both sources, dashed segments and labelled distance columns', () => {
  const car = vehicle('cycle'), data = graphData(car, options), date = record(car, 'start').date;
  assert.ok(!mileageHistory(car, options).groups.some(group => group.date === date));
  const layout = graphLayout(data, { measures: ['mileage', 'distance'], grouping: 'month' });
  assert.deepEqual(layout.columns.map(one => one.estimated), [true, true, false]);
  assert.match(graphOperationMarkers(layout, layout.lanes[0]), /explorer-operation is-estimated[^>]+data-record="start"/);
  assert.equal(explorerSvg(layout).match(/class="explorer-line is-estimated"/g)?.length, 2);
  const detail = explorerSelection(data, layout, date);
  assert.match(detail, /≈ 20\s000 km/);
  assert.match(detail, /distance de bord/);
  assert.match(detail, /data-record="start"/);
  assert.match(detail, /data-record="end"/);
  const filtered = graphLayout(data, { measures: ['mileage'], hiddenTypes: ['fuel'] });
  assert.doesNotMatch(graphOperationMarkers(filtered, filtered.lanes[0]), /data-record="start"/);
  assert.ok(filtered.lanes[0].points.some(point => point.date === date && point.estimated));
  assert.equal(distanceColumns(data, 'year', date, '2026-01-01')[0].value, 400);
  const alone = graphLayout(data, { measures: ['distance'], grouping: 'month' });
  assert.match(explorerSvg(alone), /class="explorer-bar is-estimated"/);
});

test('only an explicit tank interval with a recorded final counter can add a graph point', () => {
  for (const change of [
    ({ tripComputer }) => { tripComputer.period = 'day'; },
    ({ tripComputer }) => { tripComputer.period = 'week'; },
    ({ tripComputer }) => { tripComputer.period = 'custom'; tripComputer.startDate = '2025-12-01'; },
    ({ tripComputer }) => { tripComputer.preferInterpolation = true; },
    end => { end.status = 'planned'; }, end => { end.odometer = null; },
    end => { end.date = '2026-04-01'; }, end => { end.fuel.fullTank = false; },
  ]) {
    const car = vehicle('cycle');
    change(record(car, 'end'));
    assert.ok(!graphData(car, options).series.mileage.points.some(point => point.estimated));
  }
  const car = vehicle('cycle');
  record(car, 'start').odometer = 20030;
  const point = graphData(car, options).series.mileage.points.find(point => point.date === '2025-12-01');
  assert.deepEqual(point.values, [20030]);
  assert.equal(point.estimated, false);
});

test('a same-day reading cannot be obscured, and fixing a conflict restores the projection', () => {
  const car = vehicle('prior'), start = record(car, 'start');
  let periods = fuelPeriods(car, options.date);
  assert.match(periods.counterConflicts.get('start'), /5\s000.*2 janv. 2026.*5\s100/);
  record(car, 'before').odometer = 4900;
  periods = fuelPeriods(car, options.date);
  assert.equal(periods.counterConflicts.size, 0);
  assert.equal(periods.estimates.get('start').value, 5000);
  car.odometerDate = start.date; car.odometer = 5010;
  assert.equal(fuelPeriods(car, options.date).estimates.size, 0);
  car.odometer = 5000;
  const points = graphData(car, options).series.mileage.points.filter(point => point.date === start.date);
  assert.equal(points.length, 1);
  assert.equal(points[0].estimated, false);
});

test('a backwards step inside the cycle or after the final counter disqualifies the projection', () => {
  const car = vehicle('cycle');
  record(car, 'service').odometer = 20500;
  const data = graphData(car, options);
  assert.equal(data.estimates.size, 0);
  assert.match(data.counterConflicts.get('start'), /20\s500.*20\s400/);
  assert.ok(distanceColumns(data, 'month').every(column => column.value == null && column.issues));
  assert.equal(fuelStatistics(car, options).distance, null);
  record(car, 'service').odometer = 20200;
  car.odometer = 20500; car.odometerDate = '2026-01-30';
  const periods = fuelPeriods(car, options.date);
  assert.equal(periods.estimates.size, 0);
  assert.match(periods.counterConflicts.get('start'), /20\s700.*20\s500/);
  assert.ok(periods.trips.get('end').warnings.some(w => w.code === 'counterConflict'));
});

test('an explicit station average stays consistent even with an interpolated distance choice', () => {
  const car = vehicle('cycle');
  record(car, 'service').odometer = 20395;
  const trip = record(car, 'end').tripComputer;
  trip.preferInterpolation = true;
  trip.consumptionSource = 'station';
  const stats = fuelStatistics(car, options);
  assert.equal(stats.cycles[0].distance, 635);
  assert.equal(stats.trips[0].selected.consumption, 6);
  assert.equal(stats.consumption, 6);
  assert.equal(stats.buckets.at(-1).consumption, 6);
  assert.deepEqual(graphData(car, options).series.consumption.points.at(-1).values, [6]);
});

test('a later trip reset is checked without adding it to the chart or interpolation history', () => {
  for (const period of ['custom', 'day', 'week']) {
    const car = vehicle('cycle');
    const service = record(car, 'service');
    service.type = 'reading';
    service.tripComputer = { period, startDate: '2025-12-10', startOdometer: 19950, distance: '250' };
    const data = graphData(car, options);
    assert.match(data.counterConflicts.get('start'), /19\s950/);
    assert.equal(data.estimates.size, 0);
    assert.ok(!data.distanceReadings.some(group => group.values.includes(19950)));
    service.status = 'planned';
    assert.equal(graphData(car, options).estimates.get('start').value, 20000);
  }
});

test('a manual interpolation retains its label when a neighbouring estimate invalidates the default', () => {
  const car = vehicle('chain');
  record(car, 'start').tripComputer.preferInterpolation = true;
  record(car, 'end').tripComputer.distance = '800';
  const stats = fuelStatistics(car, options);
  assert.equal(stats.estimatedCycles, 1);
  assert.equal(stats.buckets.at(-1).estimatedCycles, 1);
  assert.equal(graphData(car, options).series.consumption.points.at(-1).estimated, true);
});

test('a calendar interpolation cannot cross a later deduction or count a stretch twice', () => {
  const car = vehicle('chain');
  delete record(car, 'gap').tripComputer;
  delete record(car, 'start').tripComputer;
  record(car, 'end').tripComputer.distance = '800';
  const stats = fuelStatistics(car, options);
  assert.equal(stats.estimates.get('start').value, 32200);
  assert.equal(stats.estimates.has('gap'), false);
  assert.deepEqual(stats.cycles.map(cycle => cycle.to.id), ['end']);
  assert.equal(stats.cycleDistance, 800);
  assert.equal(stats.consumption, 3.75);
  assert.equal(distanceColumns(graphData(car, options))[0].value, 1000);
  assert.deepEqual(stats.issues.map(issue => issue.id), ['gap', 'start']);
  for (let distance = 25; distance <= 1000; distance += 25) {
    record(car, 'end').tripComputer.distance = String(distance);
    assert.ok(fuelStatistics(car, options).cycleDistance <= 1000 + 1e-8);
  }
});

test('one unknown trip takes only the remaining distance between real counters, without assigning another counter', () => {
  for (const id of ['gap', 'start']) for (const choice of ['reference', 'dashboard']) {
    const car = vehicle('chain');
    delete record(car, id).tripComputer;
    for (const entry of car.records) if (entry.tripComputer) entry.tripComputer.distanceSource = choice;
    const before = structuredClone(car);
    const stats = fuelStatistics(car, options);
    assert.deepEqual(stats.cycles.map(cycle => cycle.distance), [200, 300, 500]);
    assert.equal(stats.cycleDistance, 1000);
    assert.equal(stats.consumption, 6);
    assert.equal(stats.estimatedCycles, 1);
    const data = graphData(car, options);
    assert.deepEqual([...data.estimates.keys()], ['start']);
    assert.deepEqual(data.series.consumption.points.at(-1).values, [6]);
    assert.equal(data.series.consumption.points.at(-1).estimated, true);
    assert.equal(distanceColumns(data)[0].value, 1000);
    assert.deepEqual(car, before);
  }
});

test('a single remainder survives a misleading date and a separate counter on the fill date', () => {
  for (const source of ['fill', 'vehicle', 'reading']) for (const day of ['02', '06', '09', '10']) {
    const car = vehicle('chain'), first = record(car, 'before'), gap = record(car, 'gap');
    gap.date = '2026-03-' + day;
    delete gap.tripComputer;
    if (source !== 'fill') first.odometer = null;
    if (source === 'vehicle') { car.odometer = 32000; car.odometerDate = first.date; }
    if (source === 'reading') car.records.push({ type: 'reading', id: 'outside', date: first.date, odometer: 32000 });
    const stats = fuelStatistics(car, options);
    assert.deepEqual(stats.cycles.map(cycle => cycle.distance), [200, 300, 500]);
    assert.equal(stats.consumption, 6);
    assert.equal(stats.cycleDistance, 1000);
    assert.deepEqual(stats.issues, []);
    assert.deepEqual(stats.trips.flatMap(trip => trip.warnings), []);
    assert.deepEqual([...stats.estimates.keys()], ['start']);
    assert.equal(record(car, 'gap').odometer, null);
  }
});

test('outside readings bound the sum without turning a partial period into a known distance', () => {
  for (const reverse of [false, true]) {
    const car = vehicle('chain');
    delete record(car, 'gap').tripComputer;
    record(car, 'before').odometer = null;
    car.odometer = 32000; car.odometerDate = '2026-02-28';
    if (reverse) car.records.reverse();
    const stats = fuelStatistics(car, options);
    assert.equal(stats.cycleDistance, 800);
    assert.deepEqual(stats.issues.map(issue => issue.id), ['gap']);
    assert.deepEqual(stats.trips.flatMap(trip => trip.warnings), []);
    assert.equal(distanceColumns(graphData(car, options))[0].value, 1000);
    car.odometer = 31000;
    assert.ok(fuelStatistics(car, options).cycleDistance < 2000);
  }
});

test('a dashboard total that contradicts real readings is flagged without overriding the choice', () => {
  for (const km of [100, 300, 300.5, 800]) {
    const car = vehicle('chain');
    record(car, 'start').tripComputer.distance = String(km);
    const stats = fuelStatistics(car, options);
    assert.equal(stats.cycleDistance, 700 + km);
    assert.equal(distanceColumns(graphData(car, options))[0].value, 1000);
    for (const trip of stats.trips) {
      const issue = trip.warnings.find(w => w.code === 'tankDistance');
      if (Math.abs(km - 300) < 1) assert.equal(issue, undefined);
      else assert.match(issue.text, /(?:800|1\s500) km.*1\s000 km/);
    }
    if (km === 800) assert.match(recordsMarkup([record(car, 'start')], car), /À vérifier/);
  }
});

test('an intermediate reading can rule out a remainder that fits the outer counters', () => {
  const car = vehicle('chain');
  delete record(car, 'gap').tripComputer;
  car.odometerDate = '2026-03-05'; car.odometer = 32300;
  const stats = fuelStatistics(car, options);
  assert.deepEqual(stats.cycles.map(cycle => cycle.distance), [300, 500]);
  assert.deepEqual(stats.issues.map(issue => issue.id), ['gap']);
  const warning = stats.trips[0].warnings.find(w => w.code === 'tankDistance');
  assert.match(warning.text, /800 km.*au plus 700 km/);
});

test('a reset reading can veto a remainder without becoming an observation or an interpolation anchor', () => {
  for (const period of ['custom', 'day', 'week']) {
    const car = vehicle('chain'), gap = record(car, 'gap');
    gap.date = period === 'week' ? '2026-03-10' : '2026-03-06';
    gap.tripComputer = { period, startDate: '2026-03-05', startOdometer: 32300, distance: '10' };
    gap.fuel.litres = '24';
    const stats = fuelStatistics(car, options);
    assert.equal(stats.cycleDistance, 800);
    assert.equal(stats.consumption, 6);
    assert.deepEqual(stats.issues.map(issue => issue.id), ['gap']);
    assert.match(stats.trips[0].warnings.find(w => w.code === 'tankDistance').text, /800 km.*au plus 700 km/);
    assert.deepEqual([...stats.estimates.keys()], ['start']);
    assert.equal(stats.estimates.get('start').value, 32500);
    assert.equal(stats.readings.length, 2);
    assert.equal(graphData(car, options).series.mileage.points.length, 3);
    const raw = fuelPeriods(car, options.date).tankIntervals.get('gap').interpolatedDistance;
    gap.tripComputer.startOdometer = 32100;
    assert.equal(fuelPeriods(car, options.date).tankIntervals.get('gap').interpolatedDistance, raw);
    assert.equal(fuelStatistics(car, options).cycleDistance, 1000);
  }
});

test('a manual mix of distances explains a divergent total without flagging the original readings', () => {
  const car = vehicle('chain');
  record(car, 'gap').date = '2026-03-02';
  const choice = record(car, 'start').tripComputer;
  choice.preferInterpolation = true;
  const stats = fuelStatistics(car, options);
  assert.equal(stats.cycleDistance, 1300);
  assert.equal(stats.estimatedCycles, 1);
  assert.equal(distanceColumns(graphData(car, options))[0].value, 1000);
  for (const trip of stats.trips) {
    assert.deepEqual(trip.warnings, []);
    assert.match(tripDetail(trip), /1\s300 km, interpolation incluse.*1\s000 km/);
  }
  assert.equal(tripHistoryMarkup(stats.trips).match(/interpolation incluse/g).length, 1);
  assert.equal(choice.preferInterpolation, true);
  delete choice.preferInterpolation;
  const automatic = fuelStatistics(car, options);
  assert.equal(automatic.cycleDistance, 1000);
  assert.doesNotMatch(tripHistoryMarkup(automatic.trips), /interpolation incluse/);
});

test('overlapping positive stretches around a decrease cannot inflate calendar distance', () => {
  const car = vehicle('cycle');
  record(car, 'service').odometer = 20500;
  record(car, 'partial').odometer = 19910;
  car.records.push({ ...record(car, 'before'), id: 'early', date: '2025-11-25', odometer: 20200 },
    { ...record(car, 'before'), id: 'late', date: '2026-01-02', odometer: 19915 });
  assert.equal(fuelStatistics(car, options).distance, null);
  const data = graphData(car, options);
  assert.ok(distanceColumns(data, 'month').every(column => column.value == null && column.issues));
  assert.equal(data.series.mileage.points.filter(point => point.warning).length, 4);
});

test('a clipped distance retains both full tanks when the estimated starting point is outside the window', () => {
  const car = vehicle('cycle');
  record(car, 'service').odometer = null;
  record(car, 'partial').odometer = null;
  const data = graphData(car, { date: '2026-12-16', period: '12m' });
  const layout = graphLayout(data, { measures: ['distance'], grouping: 'month' });
  const detail = explorerSelection(data, layout, '2026-02-01');
  assert.ok(!data.operations.some(record => record.id === 'start'));
  assert.match(detail, /data-record="start"/);
  assert.match(detail, /data-record="end"/);
  assert.match(detail, /estimé \(distance de bord\)/);
  assert.doesNotMatch(detail, /data-record="planned"/);
});

test('temporary input gaps and unrelated edits preserve explicit sources', () => {
  const car = vehicle('cycle'), end = record(car, 'end');
  const node = () => ({ value: '', parentElement: {}, classList: { toggle() {} } });
  const panel = { ...node(), querySelector: node, contains: () => true, addEventListener() {} };
  const fields = {};
  const elements = { namedItem: name => fields[name] ??= node() };
  for (const [name, value] of Object.entries({ status: 'done', date: end.date, odometer: '20700', litres: '30', totalAmount: '60', fullTank: 'true' })) {
    elements[name] = { name, value };
  }
  for (const key of ['Consumption', 'Consumed', 'Distance']) {
    const name = 'trip' + key + 'Source';
    const options = ['reference', 'dashboard', key === 'Consumption' ? 'station' : 'interpolation'].map(value => ({ value }));
    fields[name] = { name, options, get selectedOptions() { return options.filter(option => option.value === this.value); } };
  }
  let input;
  const form = { id: 'fuel-form', elements, querySelector: key => key === '[data-trip-panel]' ? panel : node(),
    addEventListener: (name, fn) => { if (name === 'input') input = fn; } };
  const editor = mountTripEditor(form, () => car);
  const change = (target, value) => { target.value = value; input({ target }); };
  editor.reset(end);
  change(fields.tripDistanceSource, 'interpolation');
  change(elements.odometer, '');
  assert.equal(editor.apply({}).tripComputer.preferInterpolation, true);
  change(elements.odometer, '20700');
  assert.equal(fields.tripDistanceSource.value, 'interpolation');
  assert.equal(editor.apply({}).tripComputer.preferInterpolation, true);
  change(fields.tripDistanceSource, 'dashboard');
  change(fields.tripDistance, '');
  assert.equal(editor.apply({}).tripComputer.distanceSource, 'reference');
  change(fields.tripDistance, '700');
  assert.equal(fields.tripDistanceSource.value, 'dashboard');
  assert.equal(editor.apply({}).tripComputer.distanceSource, 'dashboard');
});
