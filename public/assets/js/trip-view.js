import { amountInput } from './amounts.js';
import { fuelPeriods } from './fuel-statistics.js';
import { receiptReview } from './fuel-entry.js';
import { CHOICES, TRIP_FIELDS, TRIP_PERIODS, readTrip } from './trip-computer.js';
import { escapeHtml as esc, formatDate, formatMileage, formatNumber } from './ui-format.js';

const shown = (value, unit) => value == null ? '—' : `${formatNumber(value)} ${unit}`;
const captions = { consumption: 'Calcul', distance: 'Compteur', consumed: 'Station' };
const stationLabel = (trip) => trip.reference.distance == null ? 'Station et distance de bord' : 'Station et compteur';
const estimatedRate = (trip) => trip.estimated && trip.sources.consumption === 'reference';
function originLabel(trip, key) {
  if (trip.sources[key] === 'station') return stationLabel(trip);
  if (trip.sources[key] === 'estimate' || key === 'consumption' && estimatedRate(trip)) return 'Estimation';
  return trip.sources[key] === 'reference' ? captions[key] : 'Bord';
}
const fieldName = (key) => 'trip' + key[0].toUpperCase() + key.slice(1);
const field = (form, key) => form.elements.namedItem(fieldName(key));
const dateText = (date) => formatDate(date, { day: 'numeric', month: 'short', year: 'numeric' });

const approximateKm = (value) => '≈ ' + formatMileage(Math.round(value));

export function recordMileage(record, periods) {
  if (periods?.counterConflicts.has(record.id)) return '⚠ Estimation incohérente';
  const estimate = periods?.estimates.get(record.id);
  if (record.odometer != null || !estimate) return formatMileage(record.odometer);
  return `${approximateKm(estimate.value)} · estimé (distance de bord)`;
}

function estimateInfo(trip, includeEnd = true) {
  return [[trip.start, trip.startEstimate], [trip.end, includeEnd && trip.endEstimate]]
    .filter(([, estimate]) => estimate)
    .map(([date, estimate]) => `Compteur estimé au ${dateText(date)} · ${approximateKm(estimate.value)} (distance de bord)`)
    .join(' · ');
}

export function tripPeriodLabel(trip) {
  const period = trip.record.tripComputer.period;
  const label = TRIP_PERIODS[period];
  if (!trip.end) return label;
  if (period === 'day' || !trip.start) return `${label} · ${dateText(trip.end)}`;
  return `${label} · du ${dateText(trip.start)} au ${dateText(trip.end)}`;
}

function warningsMarkup(trip) {
  if (!trip.warnings.length) return '';
  return `<div class="trip-warning"><strong>À vérifier</strong><ul>${trip.warnings.map(({ text }) => `<li>${esc(text)}</li>`).join('')}</ul></div>`;
}

function tripInfo(trip) {
  const details = [];
  if (trip.startKm != null && trip.endKm != null) details.push(`Compteur de ${formatNumber(trip.startKm)} à ${formatNumber(trip.endKm)} km`);
  if (trip.series) details.push(trip.series);
  if (trip.distanceNote) details.push(trip.distanceNote);
  if (trip.selected.distance == null && trip.impliedDistance != null) details.push(`Distance déduite des litres et de la moyenne ≈ ${shown(trip.impliedDistance, 'km')}`);
  if (trip.selected.consumed == null && trip.impliedLitres != null) details.push(`Volume déduit de la distance et de la moyenne ≈ ${shown(trip.impliedLitres, 'L')}`);
  if (trip.share != null) details.push(`${formatNumber(+trip.share.toFixed(1))} % sans consommation`);
  if (trip.hours != null) {
    const minutes = Math.round(trip.hours * 60);
    details.push(`Durée de conduite estimée à ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`);
  }
  return details.join(' · ');
}

export function tripBadge(trip) {
  if (!trip) return '';
  const value = trip.selected.consumption;
  return `<span class="trip-badge">${esc(TRIP_PERIODS[trip.record.tripComputer.period])}${value == null ? '' : ' · ' + (estimatedRate(trip) ? '≈ ' : '') + shown(value, 'L/100 km')}</span>${trip.warnings.length ? '<span class="trip-flag">⚠ À vérifier</span>' : ''}`;
}

export function tripDetail(trip) {
  if (!trip) return '';
  const rows = Object.entries(TRIP_FIELDS).map(([key, [label, unit]]) => {
    const chosen = CHOICES.includes(key) ? trip.selected[key] : trip.board[key];
    if (chosen == null && trip.board[key] == null && trip.reference[key] == null) return '';
    const board = !CHOICES.includes(key) || trip.sources[key] === 'dashboard';
    const reference = trip.reference[key];
    const other = [];
    if (!board && trip.board[key] != null) other.push('Bord · ' + shown(trip.board[key], unit));
    if (reference != null && (board || chosen !== reference)) other.push((key === 'consumption' ? stationLabel(trip) : captions[key]) + ' · ' + shown(reference, unit));
    if (key === 'consumption' && trip.calculated != null && chosen !== trip.calculated && reference !== trip.calculated) other.push((trip.estimated ? 'Estimation · ≈ ' : 'Calcul sur les valeurs retenues · ') + shown(trip.calculated, unit));
    const origin = originLabel(trip, key);
    const displayed = key === 'distance' && trip.estimated ? approximateKm(chosen) : (key === 'consumption' && estimatedRate(trip) ? '≈ ' : '') + shown(chosen, unit);
    return `<div><dt>${label}</dt><dd>${displayed} <small>${origin}</small>${other.map((line) => `<small>${line}</small>`).join('')}</dd></div>`;
  }).join('');
  return `<section class="trip-detail"><h3>Ordinateur de bord</h3><p>${esc(tripPeriodLabel(trip))}</p><dl class="detail-facts">${rows}</dl>
    <p>${esc([estimateInfo(trip), tripInfo(trip)].filter(Boolean).join(' · '))}</p>${warningsMarkup(trip)}</section>`;
}

export function tripHistoryMarkup(trips) {
  if (!trips.length) return '';
  const notes = new Set(trips.map(trip => trip.distanceNote).filter(Boolean));
  const rows = trips.map((trip) => {
    const cells = Object.entries(TRIP_FIELDS).map(([key]) => {
      const value = CHOICES.includes(key) ? trip.selected[key] : trip.board[key];
      const origin = originLabel(trip, key);
      const displayed = key === 'distance' && trip.estimated ? Math.round(value) : value;
      return `<td>${value == null ? '—' : `${origin === 'Estimation' ? '≈ ' : ''}${formatNumber(displayed)}<span class="stats-table-note">${origin}</span>`}</td>`;
    }).join('');
    return `<tr><th scope="row"><button type="button" class="text-button" data-record="${esc(trip.record.id)}">${esc(tripPeriodLabel(trip))}</button>
      ${trip.warnings.length ? '<span class="trip-flag">⚠ À vérifier</span>' : ''}</th>${cells}</tr>`;
  }).join('');
  return `<section class="trip-history"><h3>Relevés de bord</h3><p class="hint" data-help-keep>Chaque ligne indique les valeurs retenues. Ouvrez la période pour voir les écarts. Les périodes peuvent se chevaucher.</p>
    ${[...notes].map(note => `<p class="trip-estimate">≈ ${esc(note)}</p>`).join('')}
    <div class="stats-table-wrap" role="region" aria-label="Relevés de bord par période" tabindex="0"><table><thead><tr><th scope="col">Période</th>
    <th scope="col">L/100 km</th><th scope="col">Distance (km)</th><th scope="col">Consommés (L)</th><th scope="col">Vitesse (km/h)</th><th scope="col">Sans conso (km)</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function editorMarkup() {
  const metrics = Object.entries(TRIP_FIELDS).map(([key, [label, unit]]) => {
    const input = `<label>${label} (${unit})<input name="${fieldName(key)}" inputmode="decimal" placeholder="Facultatif" autocomplete="off"></label>`;
    if (!CHOICES.includes(key)) return input;
    return `<div class="trip-row full-width">${input}
      <label>Valeur retenue<select aria-label="${label} · valeur retenue" name="${fieldName(key)}Source"><option value="reference">${captions[key]}</option><option value="dashboard">Bord</option>${key === 'consumption' ? '<option value="station">Station et compteur</option>' : ''}${key === 'distance' ? '<option value="interpolation">Interpolation</option>' : ''}</select></label>
      ${key === 'distance' ? '<span class="trip-estimate full-width" data-trip-estimate hidden></span>' : ''}
      <span class="trip-delta" data-trip-delta="${key}" hidden></span></div>`;
  }).join('');
  return `<summary>Ordinateur de bord <span>Facultatif</span></summary>
    <div class="form-grid">
      <label class="full-width">Période couverte<select name="tripPeriod">${Object.entries(TRIP_PERIODS).map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>
      <label hidden>Début du relevé<input type="date" name="tripStartDate"></label>
      <label hidden>Compteur au départ (km)<input inputmode="numeric" name="tripStartOdometer" placeholder="Facultatif"></label>
      <p class="trip-scope full-width" data-trip-scope></p>
      <details class="trip-help full-width"><summary>Comment choisir les valeurs ?</summary>
        <p>Le calcul utilise les litres et la distance retenus. Vous pouvez choisir la moyenne de bord ou conserver celle de la station et du compteur. Un écart ne bloque jamais la saisie.</p>
        <p>En mode automatique, Garapp utilise les compteurs saisis aux deux pleins, puis la distance de bord si un compteur manque. Choisissez « Bord » pour conserver cette distance même après avoir complété les compteurs. Les estimations par date servent en dernier recours. Elles ne déclenchent pas d’alerte.</p>
        <p>Avec « Depuis le dernier plein complet », Garapp peut estimer le compteur du plein précédent en retirant la distance de bord du compteur actuel. Le graphique indique cette estimation par un pointillé.</p>
        <p>Pour comparer une journée ou une semaine à un plein, indiquez le compteur de départ au moment de la remise à zéro. Le départ et l’arrivée doivent correspondre à des pleins complets.</p>
        <p>Seuils de comparaison · 5 % et 2 km pour la distance, 10 % et 0,5 L pour le volume, 10 % et 0,2 L/100 km pour la moyenne. Les ajouts partiels sont inclus entre deux pleins complets.</p>
      </details>
      ${metrics}
      <div class="full-width trip-feedback" role="status" aria-live="polite"></div>
    </div>`;
}

export function mountTripEditor(form, getVehicle) {
  const panel = form.querySelector('[data-trip-panel]');
  const fuel = form.id === 'fuel-form';
  panel.innerHTML = editorMarkup();
  const feedback = panel.querySelector('.trip-feedback');
  const estimate = panel.querySelector('[data-trip-estimate]');
  const fuelEstimate = form.querySelector('[data-fuel-estimate]');
  let original;
  // A temporary gap while retyping a field can disable a source. Preserve the
  // user's choice separately from the fallback displayed in the preview.
  const preferences = {};
  function reviewReceipt() {
    if (!fuel) return;
    const output = form.querySelector('[data-receipt-review]');
    const el = form.elements;
    let messages = [];
    try {
      messages = receiptReview(getVehicle(), { id: original?.id, date: el.date.value, status: el.status.value,
        fuel: { litres: amountInput(el.litres.value) }, totalAmount: amountInput(el.totalAmount.value) });
    } catch { /* The full editor validates unfinished decimal inputs on submit. */ }
    output.textContent = messages.join(' ');
    output.hidden = !messages.length;
  }
  function read() {
    const values = { ...preferences };
    for (const key of ['period', 'startDate', 'startOdometer', ...Object.keys(TRIP_FIELDS)]) values[key] = field(form, key).value;
    return readTrip(values, original?.tripComputer);
  }
  function preview() {
    if (fuelEstimate) fuelEstimate.hidden = true;
    estimate.hidden = true;
    if (panel.hidden) return;
    if (!panel.open && (!fuel || form.elements.odometer.value || !original)) return;
    const period = field(form, 'period').value;
    field(form, 'startDate').parentElement.hidden = period !== 'custom';
    field(form, 'startOdometer').parentElement.hidden = period === 'tank';
    const scope = panel.querySelector('[data-trip-scope]');
    const vehicle = getVehicle();
    if (!vehicle) return;
    const el = form.elements;
    const type = fuel ? 'fuel' : el.type.value;
    const record = { id: original?.id ?? '@draft', type, status: el.status.value, date: el.date.value || null, odometer: el.odometer.value === '' ? null : Number(el.odometer.value) };
    try {
      const start = field(form, 'startDate').value;
      const km = field(form, 'startOdometer').value;
      record.tripComputer = read() ?? { period, startDate: start, startOdometer: period !== 'tank' && km && Number.isSafeInteger(Number(km)) ? Number(km) : null };
      if (type === 'fuel') {
        const full = (fuel ? el.fullTank : el.fuelFullTank).value;
        const litres = amountInput((fuel ? el.litres : el.fuelLitres).value);
        record.fuel = { fullTank: full === 'true', litres: Number(litres) > 0 ? litres : null };
      }
      const records = vehicle.records.filter((one) => one.id !== record.id).concat(record);
      const periods = fuelPeriods({ ...vehicle, records });
      const conflict = periods.counterConflicts.get(record.id);
      if (fuelEstimate && (conflict || periods.estimates.has(record.id))) {
        fuelEstimate.classList.toggle('trip-warning', !!conflict);
        fuelEstimate.textContent = conflict ?? 'Compteur · ' + recordMileage(record, periods);
        fuelEstimate.hidden = false;
      }
      if (!panel.open) return;
      const trip = periods.trips.get(record.id);
      estimate.textContent = estimateInfo(trip, !fuelEstimate);
      estimate.hidden = !estimate.textContent;
      const info = tripInfo(trip);
      const note = trip.match ? 'Les choix s’appliquent à ce cycle de plein à plein.' : 'Ce relevé reste séparé de la moyenne des pleins.';
      const boundary = period === 'day' ? 'Départ au compteur de la veille ou à la remise à zéro indiquée.' : period === 'week' ? 'Départ au compteur d’il y a sept jours ou à la remise à zéro indiquée.' : period === 'custom' ? 'Fin à la date de la fiche.' : !trip.start ? 'Aucun plein complet précédent identifié.' : '';
      scope.textContent = [tripPeriodLabel(trip), boundary, note].filter(Boolean).join(' · ');
      field(form, 'startOdometer').placeholder = !km && trip.startKm != null ? String(trip.startKm) : 'Facultatif';
      for (const key of CHOICES) {
        const unit = TRIP_FIELDS[key][1], select = field(form, key + 'Source');
        select.value = preferences[key + 'Source'];
        const calculated = key === 'consumption' ? trip.calculated : trip.reference[key];
        const fromBoard = trip.board[key];
        select.options[0].textContent = calculated == null && fromBoard != null ? `Auto · ${shown(fromBoard, unit)}` : `${captions[key]} · ${shown(calculated, unit)}`;
        select.options[1].textContent = `Bord · ${shown(fromBoard, unit)}`;
        select.options[1].disabled = fromBoard == null;
        if (key === 'distance') {
          if (calculated == null) {
            select.options[0].textContent = fromBoard != null ? `Auto · Bord · ${shown(fromBoard, unit)}`
              : trip.estimated ? `Estimation · ${approximateKm(trip.selected.distance)}` : 'Distance inconnue';
          }
          const option = select.options[2];
          option.disabled = option.hidden = trip.interpolatedDistance == null || fromBoard == null;
          option.textContent = option.hidden ? 'Interpolation' : `Interpolation · ${approximateKm(trip.interpolatedDistance)}`;
        }
        const independent = key === 'consumption' && trip.reference.consumption != null && trip.reference.consumption !== calculated;
        if (key === 'consumption') {
          if (trip.estimated && calculated != null) select.options[0].textContent = `Estimation · ≈ ${shown(calculated, unit)}`;
          select.options[2].textContent = `${trip.reference.distance == null ? 'Station + bord' : 'Station + compteur'} · ${shown(trip.reference.consumption, unit)}`;
          select.options[2].hidden = !independent && select.value !== 'station';
          select.options[2].disabled = trip.reference.consumption == null;
        }
        if (select.selectedOptions[0]?.disabled) select.value = 'reference';
        select.disabled = fromBoard == null && !independent && select.value === 'reference';
        const delta = trip.deltas[key];
        const description = panel.querySelector(`[data-trip-delta="${key}"]`);
        description.hidden = !delta;
        description.classList.toggle('trip-flag', trip.warnings.some(({ code }) => code === key));
        const compared = key === 'distance' ? 'compteur' : key === 'consumed' ? 'station' : stationLabel(trip).toLowerCase();
        description.textContent = delta ? `Bord − ${compared} · ${delta.delta > 0 ? '+' : ''}${shown(delta.delta, unit)}${delta.percent == null ? '' : ` (${formatNumber(+delta.percent.toFixed(1))} %)`}` : '';
      }
      feedback.innerHTML = (info ? `<p>${esc(info)}</p>` : '') + warningsMarkup(fuel ? { ...trip, warnings: trip.warnings.filter(({ code }) => code !== 'capacity') } : trip);
    } catch (error) {
      scope.textContent = '';
      for (const key of CHOICES) {
        const select = field(form, key + 'Source');
        select.disabled = true;
        for (const option of select.options) option.textContent = '—';
        panel.querySelector(`[data-trip-delta="${key}"]`).hidden = true;
      }
      feedback.textContent = error.message;
    }
  }
  function reset(record) {
    original = record;
    const data = record?.tripComputer;
    panel.open = !!data;
    panel.querySelector('.trip-help').open = false;
    for (const key of Object.keys(TRIP_FIELDS)) field(form, key).value = data?.[key]?.replace('.', ',') ?? '';
    for (const key of CHOICES) {
      const source = key + 'Source';
      preferences[source] = key === 'distance' && data?.preferInterpolation ? 'interpolation' : data?.[source] ?? 'reference';
      field(form, source).value = preferences[source];
    }
    field(form, 'period').value = data?.period ?? (fuel ? 'tank' : 'day');
    field(form, 'startDate').value = data?.startDate ?? '';
    field(form, 'startOdometer').value = data?.startOdometer ?? '';
    reviewReceipt();
    refresh();
  }
  function refresh() {
    panel.hidden = !fuel && !['reading', 'fuel'].includes(form.elements.type.value) && !original?.tripComputer;
    preview();
  }
  panel.addEventListener('toggle', () => { if (panel.open) preview(); });
  form.addEventListener('input', ({ target }) => {
    for (const key of CHOICES) {
      const source = key + 'Source';
      if (target.name === fieldName(source)) preferences[source] = target.value;
    }
    if (['date', 'litres', 'totalAmount', 'status'].includes(target.name)) reviewReceipt();
    if (panel.contains(target) || ['date', 'odometer', 'litres', 'fullTank', 'fuelLitres', 'fuelFullTank', 'status'].includes(target.name)) preview();
  });
  return { reset, refresh, apply(record) {
    if (!panel.hidden) {
      const data = read();
      if (data) record.tripComputer = data;
      else delete record.tripComputer;
    }
    return record;
  } };
}
