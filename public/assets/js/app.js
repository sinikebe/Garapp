import { escapeHtml as esc, formatNumber as number, formatMileage as mileage, formatDate as dateText, icon } from './ui-format.js';
import { pill, remaining, empty, recordsMarkup, dashboardMarkup, expensesMarkup } from './overview-view.js';
import { commitImport, commitMerge, commitVehicleRemoval } from './workspace-transactions.js';
import { compareGarages, mergeGarages } from './backup-merge.js';
import { MergeComparisonView } from './backup-merge-view.js';
import { RecoveryPanel } from './recovery-panel.js';
import { VehicleRemovalPanel } from './vehicle-removal-panel.js';
import { visualKind, validateVisualDocument, mountVehicleModel } from './vehicle-visual.js';
import { initHelpTips } from './help-tips.js';
import { componentLayout, ENGINE_POSITIONS, placementLabel } from './component-layout.js';
import { TYPES, LINE_TYPES, EFFECTS, VERSION, MAX_DOCUMENT_BYTES, today, uid, chronological, lineComponentIds, associatedComponentIds, replacementHistory, componentHistory, componentLife, recordCost, exampleGarage, parseGarage, storageKey, typeLabel, validateDocument } from './garage.js';
import { amountInput, formatAmount as euros, formatExactAmount, sumAmounts, cents } from './amounts.js';
import { WorkspaceStorage } from './storage.js';
import { suiteLinks } from './app-switcher.js';
import { deploymentFor } from './deployment-config.js';
import { navigationKey, defaultFilters, normalizeFilters, normalizeNavigation, readNavigation, writeNavigation, resolveSection } from './navigation.js';
import { initHeaderMenus } from './header-menus.js';
import { initHeaderVehicle } from './header-vehicle.js';
import { maintenanceSummary, saveMaintenanceCheck, completeMaintenanceCheck } from './maintenance.js';
import { maintenanceMarkup, notificationStatus } from './maintenance-view.js';
import { MaintenanceNotifications } from './maintenance-notifications.js';
import { ensureMaintenanceDefaults } from './maintenance-defaults.js';
import { BackupPanel } from './backup-panel.js';
import { readBackupFile, fingerprint, backupErrorMessage } from './backups.js';
import { DrivePanel } from './drive-panel.js';
import { renderStatistics } from './statistics-view.js';
import { renderGraphs } from './graph-view.js';
import { largestRecordedRefuel, fuelPeriods } from './fuel-statistics.js';
import { mountTripEditor, recordMileage, tripDetail } from './trip-view.js';
import { updateFuelEntry, fuelUnitPrice } from './fuel-entry.js';
import { eventProfile, eventEditorLayout } from './event-profiles.js';
import { COMPONENT_KINDS, COMPONENT_ZONES, COMPONENT_SIDES, componentSpatial, spatialLabel, inferSpatial, detectComponents } from './component-catalog.js';
import { knownComponents, proposedDiscoveries, applyDiscoveries } from './component-knowledge.js';
import { renderComponentView, newSceneState } from './component-view.js';
import { moveRecordToTrash, restoreTrashedRecord, discardTrashedRecord } from './record-trash.js';
import { reconcileInsurance, changeInsurancePayment, insuranceRows, dueDate, premiumAt, contractLabel } from './insurance.js';
import { renderInsurance, insuranceMonthText } from './insurance-view.js';
import { lineComponentPicker, newLineComponentEditor, readLineComponentIds } from './line-components-view.js';

const $ = (id) => document.getElementById(id);
const base = new URL('../../', import.meta.url);
const development = deploymentFor(base).development;
const key = storageKey(base);
const preferenceKey = key.replace('workspace', 'preferences');
const navigationStorageKey = navigationKey(base);
let navigation = normalizeNavigation(null, today().slice(0, 4));
try { navigation = readNavigation(localStorage, navigationStorageKey, today().slice(0, 4)); } catch { /* Navigation remains usable without storage access. */ }
const repository = new WorkspaceStorage(key);
let garage;
let unsaved = false;
let pendingImport = null;
let importGeneration = 0;
let editingVehicle = null;
let editingRecord = null;
let editingFuel = null;
let editingComponent = null;
let editingInsurance = null;
let editingInsurancePayment = null;
let editingEvidenceSources = [];
let discoveryCandidates = [];
let disposeComponentView = null;
let disposeVehicleModel = null;
let visualUploadGeneration = 0;
const sceneStates = new Map();
let editingLines = [];
let toastTimer;
let saving = false;
let localConflict = false;
let applyingRemote = false;
let changingRecord = false;
let pendingDiscard = null;
let editingMaintenanceCheck = null;
let maintenanceVehicleId = null;
let completingMaintenanceCheck = null;
let preferences = { layout: 'horizon', theme: 'auto' };
const documentDrafts = new Map();
const documentExtraDrafts = new Map();
const downloadableDocuments = new Map();
let commandReturnFocus = null;
const openDialogs = () => [...document.querySelectorAll('dialog[open]')];
const vehicle = () => garage.vehicles.find((one) => one.id === garage.activeId);
const fuelTrip = mountTripEditor($('fuel-form'), vehicle);
const readingTrip = mountTripEditor($('record-form'), vehicle);
const closeMenus = initHeaderMenus(document);
initHeaderVehicle(document);
const maintenanceNotifications = new MaintenanceNotifications({ key, base,
  storage: { getItem: (name) => localStorage.getItem(name), setItem: (name, value) => localStorage.setItem(name, value) },
  onOpen: openMaintenanceFromNotification,
});
initHelpTips();
const announce = (message) => { clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000); };
function storageWarning(message) { $('storage-warning').hidden = false; $('storage-message').textContent = message; $('save-status').textContent = 'Modifications non enregistrées'; }
try {
  garage = await repository.load() ?? exampleGarage();
  if (!garage.vehicles.some((one) => one.example)) $('save-status').textContent = 'Enregistré sur cet appareil';
} catch {
  garage = exampleGarage();
  unsaved = true;
  storageWarning('Le garage enregistré est illisible ou inaccessible. Son contenu est conservé. Exportez les données conservées avant de réessayer.');
  $('storage-export-original').hidden = false;
}
try {
  const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
  if (['horizon', 'atelier', 'parcours'].includes(saved?.layout)) preferences.layout = saved.layout;
  if (['auto', 'light', 'dark'].includes(saved?.theme)) preferences.theme = saved.theme;
} catch { /* Appearance preferences are independent of garage data. */ }

const backups = new BackupPanel({
  key, development, getGarage: () => garage,
  canAutoSave: () => !unsaved && !saving && !localConflict && !repository.invalid,
  download, announce, showDialog, openFile: prepareImport,
});
await backups.restore();
const recoveries = new RecoveryPanel({ repository, download, showDialog, openFile: (file, isCurrent) => prepareImport(file, null, isCurrent) });
const importComparison = new MergeComparisonView({ container: $('import-differences'), incomingLabel: 'Sauvegarde', onChange: ({ complete, hasDifferences }) => {
  $('import-merge').dataset.ready = String(complete && hasDifferences);
  backups.render();
} });

const canDriveSync = () => !unsaved && !saving && !localConflict && !repository.invalid && !backups.files.busy && !backups.picking && !$('import-confirm').dataset.importing && !openDialogs().some((dialog) => dialog.querySelector('form') || dialog.id === 'import-dialog');
const canDriveApply = (explicit = false) => canDriveSync() && document.hasFocus() && !openDialogs().some((dialog) => dialog.id === 'drive-preview-dialog' && !explicit);
const drive = new DrivePanel({
  key, base, development, getGarage: () => garage,
  canSync: canDriveSync, canApply: canDriveApply, applyRemote: applyDriveGarage,
  download, announce, showDialog, openBackups: () => backups.open(),
});
try { await drive.restore(); }
catch { drive.problem = 'La synchronisation Drive nécessite un navigateur récent, HTTPS et le stockage local. Les sauvegardes JSON restent disponibles.'; drive.render(); }

const vehicleRemoval = new VehicleRemovalPanel({
  dialog: $('vehicle-delete-dialog'), getGarage: () => garage, showDialog,
  remove: removeVehicleFromGarage,
  onRemoved: () => {
    disposeComponentView?.(); disposeComponentView = null;
    for (const id of sceneStates.keys()) if (!garage.vehicles.some((one) => one.id === id)) sceneStates.delete(id);
    $('detail-content').replaceChildren();
    if (!garage.vehicles.length) { section = 'garage'; location.hash = 'garage'; }
    render(); void backups.update(); drive.changed();
    $('view-title').focus({ preventScroll: true });
    announce('Véhicule supprimé. Pour le récupérer : Sauvegardes → Récupérer une ancienne copie.');
  },
});

/** Keep the visible garage intact until its recovery copy and removal are durable. */
async function removeVehicleFromGarage(expected, vehicleId) {
  if (garage !== expected || localConflict) throw Error('Le garage a changé. Rouvrez la fiche du véhicule avant de réessayer.');
  if (unsaved || repository.invalid) throw Error('Le garage doit être enregistré sans erreur avant de supprimer un véhicule.');
  if (saving || drive.busy() || backups.files.busy || backups.picking || $('import-confirm').dataset.importing) throw Error('Une sauvegarde est en cours. Attendez sa fin avant de réessayer.');
  saving = true; applyingRemote = true;
  try {
    garage = await commitVehicleRemoval(repository, expected, vehicleId, () => garage === expected && !localConflict);
    if (!localConflict) { $('storage-warning').hidden = true; $('save-status').textContent = 'Enregistré sur cet appareil'; }
  } finally { saving = false; applyingRemote = false; }
}

/** Persist a verified remote copy before changing the garage visible in the UI. */
async function applyDriveGarage(incoming, expected, explicit) {
  if (garage !== expected || !canDriveApply(explicit)) throw Error('Le garage est occupé ou a changé. La copie locale est conservée ; relancer la synchronisation.');
  const next = parseGarage(JSON.stringify(incoming));
  if (next.vehicles.some((one) => one.id === garage.activeId)) next.activeId = garage.activeId;
  saving = true; applyingRemote = true;
  try {
    await repository.save(next);
    garage = next; unsaved = false;
    if (!localConflict) { $('storage-warning').hidden = true; $('save-status').textContent = 'Enregistré sur cet appareil'; }
  } catch (error) { throw Error(`La version Drive est conservée, mais son enregistrement sur cet appareil a échoué. Le garage ouvert reste inchangé. ${error.message}`); }
  finally { saving = false; applyingRemote = false; }
  render(); void backups.update();
}

// Block new edits only during the atomic local commit of an incoming copy.
for (const type of ['click', 'change', 'input', 'submit', 'keydown']) document.addEventListener(type, (event) => {
  if (applyingRemote) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);

async function save(next) {
  if (saving) throw Error('Un enregistrement est déjà en cours.');
  next = parseGarage(JSON.stringify(next));
  const defaults = ensureMaintenanceDefaults(next, today());
  if (defaults.changed) next = parseGarage(JSON.stringify(defaults.garage));
  const insurance = reconcileInsurance(next);
  if (insurance.changed) next = parseGarage(JSON.stringify(insurance.garage));
  saving = true;
  garage = next;
  unsaved = true;
  try {
    await repository.save(next);
    unsaved = false;
    localConflict = false;
    $('storage-warning').hidden = true;
    $('save-status').textContent = 'Enregistré sur cet appareil';
  } catch (error) { storageWarning(error.message.includes('onglet') || error.message.includes('illisible') ? error.message : 'L’enregistrement local a échoué. La copie ouverte contient les modifications et les documents ; exportez-la avant de quitter.'); }
  finally { saving = false; }
  render();
  if (unsaved) backups.suspend();
  void backups.update(!unsaved);
  drive.changed();
}

/** Catch up while idle, including after a suspended tab; never compete with an open edit or sync. */
async function refreshInsurance() {
  if (unsaved || saving || localConflict || repository.invalid || drive.busy() || backups.files.busy || backups.picking || $('import-confirm').dataset.importing || openDialogs().length || document.visibilityState === 'hidden') return;
  try {
    const result = reconcileInsurance(garage);
    $('insurance-error').hidden = true;
    if (result.changed) await save(result.garage);
  } catch (error) { $('insurance-error').textContent = error.message; $('insurance-error').hidden = false; }
}
async function refreshMaintenanceDefaults() {
  if (unsaved || saving || localConflict || repository.invalid || drive.busy() || backups.files.busy || backups.picking || $('import-confirm').dataset.importing || openDialogs().some((dialog) => dialog.querySelector('form')) || document.visibilityState === 'hidden') return;
  const defaults = ensureMaintenanceDefaults(garage, today());
  if (!defaults.changed) return;
  try { await save(defaults.garage); }
  catch (error) { announce(`Rappels par défaut non préparés : ${error.message}`); }
}
function applyPreferences() {
  document.body.dataset.layout = preferences.layout;
  if (preferences.theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = preferences.theme;
  $('layout-select').value = preferences.layout;
  const names = { auto: 'automatique', light: 'claire', dark: 'sombre' };
  const next = { auto: 'claire', light: 'sombre', dark: 'automatique' };
  $('appearance-value').textContent = { auto: 'Auto', light: 'Clair', dark: 'Sombre' }[preferences.theme];
  $('theme-toggle').setAttribute('aria-label', `Apparence ${names[preferences.theme]}. Passer à l’apparence ${next[preferences.theme]}.`);
  const descriptions = {
    horizon: 'Horizon : tableau de bord aéré et composants en grille sur grand écran.',
    atelier: 'Atelier : cartes plus rapprochées et composants en deux colonnes sur grand écran.',
    parcours: 'Panorama : espace centré et navigation en haut sur grand écran, sans étapes imposées.',
  };
  $('presentation-description').textContent = descriptions[preferences.layout];
  try { localStorage.setItem(preferenceKey, JSON.stringify(preferences)); } catch { /* Optional preferences. */ }
}
function renderDashboard(current) {
  $('dashboard').innerHTML = dashboardMarkup(current);
  if (section === 'garage') disposeVehicleModel = mountVehicleModel($('dashboard'), current);
}
function renderNotificationSettings() {
  $('maintenance-notification-status').textContent = notificationStatus(maintenanceNotifications);
  const button = $('maintenance-notification-toggle');
  button.textContent = maintenanceNotifications.enabled ? 'Désactiver sur cet appareil' : 'Activer les notifications';
  button.disabled = !maintenanceNotifications.supported || maintenanceNotifications.permission === 'denied';
}
function refreshMaintenance(redraw = true) {
  const current = vehicle(), summary = maintenanceSummary(current);
  const count = summary.alerts.length;
  $('maintenance-count').hidden = !count; $('maintenance-count').textContent = count > 99 ? '99+' : String(count);
  $('maintenance-open').setAttribute('aria-label', `Alertes d’entretien${current ? ` · ${current.name}` : ''} · ${count} alerte(s)`);
  if (redraw && $('maintenance-dialog').open) renderMaintenance();
  if (!unsaved && !saving && !localConflict && !repository.invalid) void maintenanceNotifications.notify(current, summary.alerts).then(renderNotificationSettings);
}
function renderMaintenance() {
  $('maintenance-vehicle').textContent = vehicle()?.name ?? 'Aucun véhicule sélectionné';
  $('maintenance-content').innerHTML = maintenanceMarkup(vehicle());
  renderNotificationSettings();
}
function openMaintenance() { renderMaintenance(); showDialog('maintenance-dialog'); }
function openMaintenanceFromNotification() {
  if (openDialogs().some((dialog) => dialog.querySelector('form'))) return announce('Les alertes sont disponibles dans la cloche, après la saisie en cours.');
  openMaintenance();
}
function openMaintenanceCheck(id = null) {
  if (!vehicle()) return openVehicle();
  const check = vehicle().maintenanceChecks?.find((one) => one.id === id);
  if (id && !check) return announce('Ce contrôle a changé. Rouvrez les alertes.');
  editingMaintenanceCheck = id; maintenanceVehicleId = garage.activeId;
  const form = $('maintenance-check-form'); form.reset(); form.querySelector('.form-error').hidden = true;
  form.elements.name.value = check?.name ?? '';
  form.elements.intervalUnit.value = check?.intervalKm ? 'km' : check?.intervalMonths ? 'months' : 'days';
  form.elements.frequency.value = check?.intervalKm ?? check?.intervalMonths ?? check?.intervalDays ?? '';
  updateMaintenanceFrequency();
  form.elements.firstDate.value = check?.firstDate ?? today(); form.elements.notes.value = check?.notes ?? '';
  form.elements.enabled.checked = check?.enabled !== false;
  $('maintenance-check-title').textContent = check ? 'Modifier le contrôle régulier' : 'Ajouter un contrôle régulier';
  showDialog('maintenance-check-dialog');
}
function openMaintenanceDone(id) {
  const check = vehicle()?.maintenanceChecks?.find((one) => one.id === id);
  if (!check || check.enabled === false) return announce('Ce contrôle a changé ou est en pause. Rouvrez les alertes.');
  completingMaintenanceCheck = id; maintenanceVehicleId = garage.activeId;
  const form = $('maintenance-done-form'); form.reset(); form.querySelector('.form-error').hidden = true;
  form.elements.date.value = today(); form.elements.date.max = today();
  form.elements.odometer.required = !!check.intervalKm;
  $('maintenance-done-odometer-label').textContent = check.intervalKm ? 'Kilométrage au contrôle' : 'Kilométrage (facultatif)';
  $('maintenance-done-name').textContent = check.name; showDialog('maintenance-done-dialog');
}
function updateMaintenanceFrequency() {
  const form = $('maintenance-check-form');
  form.elements.frequency.max = { days: 36500, months: 1200, km: 1000000 }[form.elements.intervalUnit.value];
}
$('maintenance-check-form').elements.intervalUnit.addEventListener('change', updateMaintenanceFrequency);
$('maintenance-notification-toggle').addEventListener('click', async (event) => {
  event.currentTarget.disabled = true;
  try {
    if (maintenanceNotifications.enabled) maintenanceNotifications.disable(); else await maintenanceNotifications.enable();
    refreshMaintenance();
  } catch { maintenanceNotifications.problem = 'Activation impossible dans ce navigateur. Les alertes restent disponibles ici.'; }
  finally { renderNotificationSettings(); }
});
const searchText = (text) => text.toLocaleLowerCase('fr').normalize('NFD').replace(/\p{Diacritic}/gu, '');
function renderRecords() {
  const current = vehicle();
  if (!current) return;
  const query = searchText($('record-search').value);
  const type = $('record-type').value;
  const records = current.records.filter((record) => (type === 'all' || record.type === type) && searchText(`${record.title} ${record.notes} ${record.content} ${record.lines.map((line) => `${line.label} ${line.description}`).join(' ')} ${associatedComponentIds(record).map((id) => current.components.find((part) => part.id === id)?.name ?? '').join(' ')}`).includes(query));
  $('records-list').innerHTML = `<section class="panel"><div class="panel-heading"><h2>${records.length} fiche(s)</h2><span class="hint">Les fiches sans date restent accessibles en fin de liste</span></div>${recordsMarkup(records, current)}</section>`;
}
function renderComponents() {
  disposeComponentView?.(); disposeComponentView = null;
  const current = vehicle();
  if (!current) return;
  const mode = $('component-view-mode').value;
  $('component-scene-content').hidden = mode !== 'exploded';
  $('components-list').hidden = mode === 'exploded';
  if (section !== 'composants') { $('component-scene-content').replaceChildren(); return; }
  const query = searchText($('component-search').value), filter = $('component-status').value;
  const known = knownComponents(current);
  const configuration = componentLayout(current.componentLayout,known);
  const rows = known.filter((part) => {
    const life = componentLife(current, part);
    return searchText(`${part.name} ${part.group} ${part.description} ${part.notes}`).includes(query) && (filter === 'all' || (filter === 'attention' ? ['soon', 'due'].includes(life.status) : life.status === filter));
  });
  if (mode === 'exploded') {
    if (!sceneStates.has(current.id)) sceneStates.set(current.id, newSceneState());
    disposeComponentView = renderComponentView($('component-scene-content'), rows, current, sceneStates.get(current.id),configuration);
    return;
  }
  $('component-scene-content').replaceChildren();
  $('components-list').innerHTML = rows.length ? rows.map((part) => {
    const life = componentLife(current, part);
    return `<article class="panel component-card"><div class="component-top"><div><p class="component-category">${esc(part.group || 'Non classé')}</p><button type="button" class="component-name" data-component="${part.id}">${esc(part.name)}</button></div>${icon('parts')}</div>${pill(life)}<p class="hint">${esc(placementLabel(part,configuration))}</p>${!part.stored ? '<p class="component-inferred">Repéré dans l’historique</p>' : ''}<div class="reference-track"${life.percent === null ? '' : ` role="meter" aria-label="Repère restant pour ${esc(part.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${life.percent}"`}><span style="width:${life.percent ?? 0}%"></span></div><p class="component-reading">${esc(remaining(life))}</p><div class="component-last">Dernier remplacement${life.last ? `<button type="button" data-record="${life.last.id}">${esc(dateText(life.last.date))} · ${mileage(life.last.odometer)}<br>${esc(life.last.title)} ↗</button>` : '<p>Non renseigné</p>'}</div></article>`;
  }).join('') : empty('Aucun composant dans cette sélection', 'Ajoutez une pièce ou ajustez les filtres.', 'new-component', 'Ajouter un composant');
}
function renderExpenses() {
  const current = vehicle();
  if (current) $('expense-content').innerHTML = expensesMarkup(current, {
    period: $('expense-year').value || today().slice(0, 4),
    scope: $('expense-scope').value,
  });
}
const views = {
  garage: ['Vue d’ensemble', 'L’essentiel aujourd’hui. L’historique quand vous en avez besoin.'],
  interventions: ['Journal', 'Interventions, documents et événements, reliés au véhicule.'],
  composants: ['Composants', 'Retrouvez les remplacements, les contrôles et les repères d’entretien.'],
  assurance: ['Assurance', 'Les contrats, les cotisations et les prélèvements du véhicule.'],
  depenses: ['Dépenses', 'Les dépenses connues et les montants à compléter.'],
  statistiques: ['Statistiques', 'Kilométrage, rythme de roulage et dépenses, à partir des informations enregistrées.'],
  graphiques: ['Graphiques', 'Mesures et opérations à explorer, avec des échelles indépendantes.'],
};
let section = resolveSection(location.hash, navigation.section);

function rememberNavigation() {
  navigation.section = section;
  if (garage.activeId) navigation.filters[garage.activeId] = normalizeFilters({
    recordSearch: $('record-search').value, recordType: $('record-type').value,
    componentSearch: $('component-search').value, componentStatus: $('component-status').value, componentView: $('component-view-mode').value,
    expenseYear: $('expense-year').value, expenseScope: $('expense-scope').value,
    insuranceYear: $('insurance-year').value,
    statisticsPeriod: $('statistics-period').value, statisticsScope: $('statistics-scope').value,
    graphPeriod: $('graphs-period').value, graphScope: $('graphs-scope').value,
  }, today().slice(0, 4));
  try { writeNavigation(localStorage, navigationStorageKey, navigation); } catch { /* Optional UI context. */ }
}
function render() {
  downloadableDocuments.clear();
  disposeVehicleModel?.(); disposeVehicleModel = null;
  const current = vehicle();
  document.body.dataset.section = section;
  $('view-title').textContent = views[section][0];
  $('view-description').textContent = views[section][1];
  for (const id of Object.keys(views)) $(`${id}-view`).hidden = id !== section;
  document.querySelectorAll('.workspace-nav a').forEach((link) => { if (link.hash === `#${section}`) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
  $('vehicle-select').innerHTML = garage.vehicles.length ? garage.vehicles.map((one) => `<option value="${one.id}">${esc(one.name)}${one.example ? ' · exemple' : ''}</option>`).join('') : '<option value="">Aucun véhicule</option>';
  $('vehicle-select').value = garage.activeId ?? '';
  $('vehicle-select').disabled = !garage.vehicles.length;
  refreshMaintenance();
  $('example-banner').hidden = !current?.example;
  $('trash-open').textContent = `Corbeille (${current?.trashedRecords?.length ?? 0})`;
  if ($('trash-dialog').open) renderTrash();
  if (!current) {
    for (const id of Object.keys(views)) $(`${id}-view`).hidden = true;
    $('garage-view').hidden = false;
    $('dashboard').innerHTML = empty('Votre garage commence ici.', 'Ajoutez un véhicule, puis ses interventions et ses composants.', 'new-vehicle', 'Ajouter un véhicule');
    return;
  }
  const filters = normalizeFilters(Object.hasOwn(navigation.filters, current.id) ? navigation.filters[current.id] : null, today().slice(0, 4));
  $('record-search').value = filters.recordSearch;
  $('component-search').value = filters.componentSearch;
  $('component-status').value = filters.componentStatus;
  $('component-view-mode').value = filters.componentView;
  $('expense-scope').value = filters.expenseScope;
  $('statistics-period').value = filters.statisticsPeriod;
  $('statistics-scope').value = filters.statisticsScope;
  $('graphs-period').value = filters.graphPeriod;
  $('graphs-scope').value = filters.graphScope;
  const previousType = filters.recordType;
  const types = [...new Set([...Object.keys(TYPES), ...current.records.map((record) => record.type)])];
  $('record-type').innerHTML = '<option value="all">Tous les types</option>' + types.map((type) => `<option value="${esc(type)}">${esc(typeLabel(type))}</option>`).join('');
  $('record-type').value = types.includes(previousType) ? previousType : 'all';
  const previousYear = filters.expenseYear;
  const years = [...new Set([today().slice(0, 4), ...(/^(?:19|20|21)\d{2}$/.test(previousYear) ? [previousYear] : []), ...current.records.map((record) => record.date?.slice(0, 4)).filter(Boolean)])].sort().reverse();
  $('expense-year').innerHTML = years.map((year) => `<option value="${year}">${year}</option>`).join('') + '<option value="undated">Sans date</option><option value="all">Tout l’historique</option>';
  $('expense-year').value = ['all', 'undated', ...years].includes(previousYear) ? previousYear : today().slice(0, 4);
  const insuranceYears = new Set([Number(today().slice(0, 4)), Number(today().slice(0, 4)) + 1, Number(filters.insuranceYear)]);
  for (const contract of current.insurances ?? []) {
    const first = Number(contract.firstDate.slice(0, 4)), last = Number((contract.endDate ?? today()).slice(0, 4));
    for (let year = first; year <= Math.max(first, last) + 1 && year <= 2199; year++) insuranceYears.add(year);
  }
  for (const record of [...current.records, ...(current.trashedRecords ?? []).map((entry) => entry.record)]) if (record.insurance) insuranceYears.add(Number(record.insurance.period.slice(0, 4)));
  $('insurance-year').innerHTML = [...insuranceYears].filter((year) => year >= 1900 && year <= 2199).sort((a, b) => b - a).map((year) => `<option value="${year}">${year}</option>`).join('');
  $('insurance-year').value = filters.insuranceYear;
  if (section === 'garage') renderDashboard(current);
  else $('dashboard').replaceChildren();
  if (section === 'interventions') renderRecords();
  else $('records-list').replaceChildren();
  renderComponents();
  if (section === 'depenses') renderExpenses();
  else $('expense-content').replaceChildren();
  if (section === 'assurance') renderInsurance($('insurance-content'), current, filters.insuranceYear, { documentsMarkup, textMarkup, extraMarkup });
  else $('insurance-content').replaceChildren();
  if (section === 'statistiques') renderStatistics($('statistics-content'), current, { period: filters.statisticsPeriod, scope: filters.statisticsScope });
  else $('statistics-content').replaceChildren();
  if (section === 'graphiques') renderGraphs($('graphs-content'), current, { period: filters.graphPeriod, scope: filters.graphScope });
  else $('graphs-content').replaceChildren();
  rememberNavigation();
}

const CORE = {
  garage: ['version', 'activeId', 'vehicles', 'documents'],
  document: ['id', 'name', 'mimeType', 'dataUrl', 'size', 'description'],
  vehicle: ['id', 'name', 'year', 'engine', 'odometer', 'odometerDate', 'fuelTankCapacity', 'example', 'notes', 'content', 'documents', 'components', 'records', 'trashedRecords', 'coverDocumentId', 'componentLayout', 'insurances', 'maintenanceChecks', 'maintenanceDefaultsVersion'],
  insurance: ['id', 'provider', 'reference', 'firstDate', 'debitDay', 'endDate', 'tariffs', 'skippedPeriods', 'notes', 'content', 'documents'],
  layout: ['wheelCount', 'doorCount', 'enginePosition'],
  component: ['id', 'name', 'group', 'description', 'intervalKm', 'intervalMonths', 'notes', 'content', 'documents', 'spatial'],
  record: ['id', 'title', 'type', 'status', 'date', 'odometer', 'partsAmount', 'laborAmount', 'totalAmount', 'componentIds', 'observedComponentIds', 'lines', 'notes', 'content', 'documents', 'fuel', 'tripComputer', 'insurance', 'maintenanceCheckId'],
  spatial: ['kind', 'zone', 'side', 'presenceOrigin'],
  fuel: ['litres', 'fullTank'],
  line: ['id', 'label', 'kind', 'amount', 'componentId', 'componentIds', 'effect', 'description', 'notes', 'content', 'documents'],
};
const extrasOf = (entity, kind) => Object.fromEntries(Object.entries(entity ?? {}).filter(([name]) => !CORE[kind].includes(name)));
function extrasInput(input, kind) {
  let value;
  try { value = JSON.parse(input.value || '{}'); } catch { throw Error('Les données complémentaires doivent contenir un objet JSON valide.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((name) => CORE[kind].includes(name))) throw Error('Les données complémentaires doivent être un objet JSON sans champ réservé.');
  return value;
}
const editableBase = (entity, kind, extras) => ({ ...Object.fromEntries(Object.entries(entity ?? {}).filter(([name]) => CORE[kind].includes(name))), ...extras });
function extraMarkup(entity, kind) {
  const extra = extrasOf(entity, kind);
  return Object.keys(extra).length ? `<details class="supplemental"><summary>Autres informations conservées</summary><pre class="raw-data">${esc(JSON.stringify(extra, null, 2))}</pre></details>` : '';
}
function textMarkup(entity) {
  return `${entity.description ? `<h3>Description</h3><p class="detail-notes">${esc(entity.description)}</p>` : ''}${entity.notes ? `<h3>Notes</h3><p class="detail-notes">${esc(entity.notes)}</p>` : ''}${entity.content ? `<h3>Contenu de la fiche</h3><p class="detail-notes">${esc(entity.content)}</p>` : ''}`;
}
function lineComponentSummary(line) {
  const names = lineComponentIds(line).map((id) => vehicle().components.find((part) => part.id === id)?.name).filter(Boolean);
  return names.length ? ` · ${names.map(esc).join(' · ')} · ${EFFECTS[line.effect]}` : '';
}
function documentsMarkup(documents) {
  if (!documents?.length) return '';
  return `<div class="document-list">${documents.map((doc) => {
    const token = uid(); downloadableDocuments.set(token, doc);
    const image = /^image\/(jpeg|png|gif|webp|avif)$/.test(doc.mimeType);
    return `<article class="document-card">${image ? `<img loading="lazy" src="${esc(doc.dataUrl)}" alt="${esc(doc.name)}">` : icon('parts')}<div><strong>${esc(doc.name)}</strong><p class="hint">${number(Math.ceil(doc.size / 1024))} Kio · ${esc(doc.mimeType)}</p>${doc.description ? `<p class="detail-notes">${esc(doc.description)}</p>` : ''}${extraMarkup(doc, 'document')}<button type="button" class="text-button" data-download="${token}">Télécharger le document</button></div></article>`;
  }).join('')}</div>`;
}
function showDialog(id) {
  closeMenus();
  for (const dialog of openDialogs()) if (dialog.id !== id) dialog.close();
  if (id === 'commands-dialog') { $('command-search').value = ''; filterCommands(); }
  if (!$(id).open) $(id).showModal();
  else { const heading = $(id).querySelector('h2'); heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}
function openCommands() {
  if (!$('commands-dialog').open) {
    const active = document.activeElement;
    commandReturnFocus = active?.closest('.tools-menu') ? document.querySelector('.tools-menu > summary') : active;
  }
  showDialog('commands-dialog');
  $('command-search').focus({ preventScroll: true });
}
$('commands-dialog').addEventListener('close', () => {
  if (openDialogs().length) return;
  const target = commandReturnFocus?.isConnected && commandReturnFocus.getClientRects().length ? commandReturnFocus : document.querySelector('.tools-menu > summary');
  target?.focus({ preventScroll: true });
});
function detailRecord(id, trashed = false) {
  const current = vehicle();
  const entry = trashed ? current?.trashedRecords?.find((one) => one.record.id === id) : null;
  const record = trashed ? entry?.record : current?.records.find((one) => one.id === id);
  if (!record) return;
  const cost = recordCost(record);
  const insuranceDetail = record.insurance ? `<p class="insurance-calendar">Cotisation de ${esc(insuranceMonthText(record.insurance.period))}</p>${!trashed ? `<button type="button" class="ghost-button" data-insurance-payment="${record.insurance.contractId}" data-insurance-period="${record.insurance.period}">Modifier le prélèvement ou le tarif futur</button>` : ''}` : '';
  const isFuel = record.type === 'fuel', pricePerLitre = fuelUnitPrice(record);
  const profile = eventProfile(record.type);
  const showCost = record.type !== 'reading' || cost.total !== null || cost.subtotal !== null;
  const fuelDetail = isFuel || record.fuel ? `<dl class="detail-facts"><div><dt>Carburant ajouté</dt><dd>${record.fuel?.litres == null ? 'Non renseigné' : esc(record.fuel.litres.replace('.', ',')) + ' L'}</dd></div><div><dt>Remplissage</dt><dd>${record.fuel?.fullTank == null ? 'Non renseigné' : record.fuel.fullTank ? 'Plein complet' : 'Ajout partiel'}</dd></div><div><dt>Prix du litre</dt><dd>${pricePerLitre === null ? 'Non renseigné' : pricePerLitre.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' €/L'}</dd></div></dl>${extraMarkup(record.fuel ?? {}, 'fuel')}` : '';
  const periods = record.tripComputer || isFuel && record.odometer == null
    ? fuelPeriods(trashed ? { ...current, records: [...current.records, { ...record, status: 'planned' }] } : current) : null;
  const trip = periods?.trips.get(record.id);
  const counterConflict = periods?.counterConflicts.get(record.id);
  $('detail-title').textContent = record.title;
  $('detail-eyebrow').textContent = `${typeLabel(record.type)}${record.status === 'done' ? '' : ' · ' + (record.status === 'planned' ? 'Prévu' : 'À compléter')}`;
  $('detail-content').innerHTML = `${trashed ? `<p class="reference-note">Dans la corbeille depuis le ${esc(new Date(entry.deletedAt).toLocaleString('fr-FR'))}. Cette fiche ne participe plus aux calculs.</p>` : ''}${insuranceDetail}${fuelDetail}${tripDetail(trip)}<dl class="detail-facts"><div><dt>Date</dt><dd>${esc(dateText(record.date))}</dd></div><div><dt>Kilométrage</dt><dd>${recordMileage(record, periods)}</dd></div></dl>${counterConflict ? `<p class="trip-warning">${esc(counterConflict)}</p>` : ''}${showCost ? `<div class="detail-total"><span>${isFuel ? cost.incomplete ? 'Montant payé inconnu' : 'Montant payé' : cost.incomplete ? 'Total inconnu' : 'Total'}</span><strong>${euros(cost.total)}</strong></div>` : ''}${cost.incomplete && cost.subtotal !== null ? `<p class="hint">Sous-total connu : ${formatExactAmount(cost.subtotal)}</p>` : ''}${record.totalAmount !== null ? `<p class="hint">${record.insurance ? 'Montant enregistré pour cette échéance' : 'Montant indiqué sur le justificatif'} : ${formatExactAmount(record.totalAmount)}.${record.insurance ? '' : ' Le détail peut être incomplet ou arrondi.'}</p>` : ''}${record.lines.length ? `<h3>Lignes de l’intervention</h3><div class="detail-lines">${record.lines.map((line) => `<article class="detail-line"><div class="bar-heading"><strong>${esc(line.label)}</strong><span>${formatExactAmount(line.amount)}</span></div><p class="line-meta">${LINE_TYPES[line.kind]}${lineComponentSummary(line)}</p>${textMarkup(line)}${documentsMarkup(line.documents)}${extraMarkup(line, 'line')}</article>`).join('')}</div>` : !profile.maintenance && record.partsAmount === null && record.laborAmount === null ? '' : `<dl class="detail-facts"><div><dt>Pièces</dt><dd>${formatExactAmount(record.partsAmount)}</dd></div><div><dt>Main-d’œuvre / prestation</dt><dd>${formatExactAmount(record.laborAmount)}</dd></div></dl>`}${!profile.maintenance && !associatedComponentIds(record).length ? '' : `<h3>Composants associés</h3><div class="part-links">${associatedComponentIds(record).map((partId) => `<button type="button" class="ghost-button" data-component="${partId}">${esc(current.components.find((part) => part.id === partId)?.name)}</button>`).join('') || '<p class="hint">Aucun composant associé.</p>'}</div>`}${textMarkup(record)}${documentsMarkup(record.documents)}${extraMarkup(record, 'record')}<div class="dialog-actions record-detail-actions">${trashed ? `<button class="ghost-button" type="button" data-action="trash">Retour à la corbeille</button><button class="primary-button" type="button" data-restore-record="${record.id}">Restaurer la fiche</button>` : `<button class="ghost-button danger-text" type="button" data-trash-record="${record.id}">Mettre à la corbeille</button><button class="primary-button" type="button" data-edit-record="${record.id}">Modifier la fiche</button>`}</div>`;
  showDialog('detail-dialog');
}

function renderTrash() {
  const current = vehicle();
  const entries = [...current?.trashedRecords ?? []].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  $('trash-description').textContent = `${current?.name ?? 'Aucun véhicule'} · ${entries.length} fiche(s) dans la corbeille`;
  $('trash-list').innerHTML = entries.length ? entries.map(({ record, deletedAt }) => `<article class="trash-record"><h3><button type="button" class="record-title" data-trashed-record="${record.id}">${esc(record.title)}</button></h3><p class="hint">${esc(typeLabel(record.type))} · ${esc(dateText(record.date))} · ${mileage(record.odometer)}</p><p class="hint">Mis à la corbeille le ${esc(new Date(deletedAt).toLocaleString('fr-FR'))}</p><div class="trash-record-actions"><button type="button" class="primary-button" data-restore-record="${record.id}">Restaurer</button><button type="button" class="text-button danger-text" data-discard-record="${record.id}">Supprimer définitivement</button></div></article>`).join('') : '<div class="trash-empty"><h3>La corbeille est vide.</h3><p class="hint">Les fiches supprimées apparaîtront ici avec leurs lignes et documents.</p></div>';
}
function openTrash() { renderTrash(); showDialog('trash-dialog'); }
async function changeRecord(id, restore = false) {
  if (changingRecord || saving) return;
  changingRecord = true;
  const inDetail = $('detail-dialog').open;
  try {
    await save((restore ? restoreTrashedRecord : moveRecordToTrash)(garage, garage.activeId, id));
    if (inDetail) {
      if (restore) detailRecord(id);
      else { $('detail-dialog').close(); downloadableDocuments.clear(); (section === 'interventions' ? $('trash-open') : $('view-title')).focus(); }
    }
    if (restore && !inDetail && $('trash-dialog').open) { $('trash-title').tabIndex = -1; $('trash-title').focus(); }
    announce(unsaved ? 'La copie ouverte a été modifiée. Exportez-la avant de quitter : l’enregistrement local a échoué.' : restore ? 'Fiche restaurée avec ses lignes et documents.' : 'Fiche placée dans la corbeille. Elle peut être restaurée depuis Interventions → Corbeille.');
  } catch (error) { announce(error.message); }
  finally { changingRecord = false; }
}
function confirmDiscard(id) {
  const record = vehicle()?.trashedRecords?.find((entry) => entry.record.id === id)?.record;
  if (!record || saving || changingRecord) return;
  pendingDiscard = { vehicleId: garage.activeId, recordId: id };
  $('discard-description').textContent = `« ${record.title} » et ses documents seront retirés de ce garage. Cette action ne peut pas être annulée dans Garapp. Les copies JSON et les anciennes versions Drive déjà conservées ne sont pas modifiées.`;
  $('discard-error').hidden = true;
  showDialog('discard-dialog');
  $('discard-cancel').focus();
}
$('discard-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingDiscard || changingRecord || saving) return;
  const target = pendingDiscard;
  changingRecord = true; $('discard-confirm').disabled = true;
  try {
    await save(discardTrashedRecord(garage, target.vehicleId, target.recordId));
    $('discard-dialog').close(); pendingDiscard = null;
    downloadableDocuments.clear(); $('detail-content').replaceChildren();
    openTrash();
    announce(unsaved ? 'Suppression dans la copie ouverte uniquement. L’enregistrement local a échoué ; exportez la copie avant de quitter.' : 'Fiche supprimée définitivement de ce garage.');
  } catch (error) { $('discard-error').textContent = error.message; $('discard-error').hidden = false; }
  finally { changingRecord = false; $('discard-confirm').disabled = false; }
});
$('discard-dialog').addEventListener('close', () => { pendingDiscard = null; });
function detailComponent(id) {
  const current = vehicle(); const part = current && (knownComponents(current).find((one) => one.id === id) ?? current.components.find((one) => one.id === id));
  if (!part) return;
  const life = componentLife(current, part);
  $('detail-title').textContent = part.name;
  $('detail-eyebrow').textContent = part.group || 'Non classé';
  $('detail-content').innerHTML = `<p class="hint">${esc(COMPONENT_KINDS[componentSpatial(part).kind])} · ${esc(placementLabel(part,componentLayout(current.componentLayout,knownComponents(current))))}</p>${pill(life)}<p class="hint">${esc(remaining(life))}</p><dl class="detail-facts"><div><dt>Intervalle choisi</dt><dd>${[part.intervalKm ? `${number(part.intervalKm)} km` : '', part.intervalMonths ? `${part.intervalMonths} mois` : ''].filter(Boolean).join(' ou ') || 'Non renseigné'}</dd></div><div><dt>Dernier remplacement</dt><dd>${life.last ? esc(dateText(life.last.date)) : 'Non renseigné'}</dd></div></dl>${textMarkup(part)}${documentsMarkup(part.documents)}${extraMarkup(current.components.find((one)=>one.id===id) ?? {}, 'component')}${extraMarkup(part.spatial ?? {}, 'spatial')}<h3>Interventions et contrôles associés</h3>${recordsMarkup([...new Map([...(part.sources ?? []), ...componentHistory(current, id)].map((record) => [record.id, record])).values()], current)}<div class="dialog-actions"><button class="ghost-button" type="button" data-edit-component="${part.id}">${current.components.some((one)=>one.id===id) ? 'Modifier le composant' : 'Enregistrer et préciser'}</button>${current.components.some((one)=>one.id===id) ? `<button class="primary-button" type="button" data-replace="${part.id}">Enregistrer un remplacement</button>` : ''}</div>`;
  showDialog('detail-dialog');
}
function detailVehicle() {
  const current = vehicle(); if (!current) return openVehicle();
  const largestRefuel = largestRecordedRefuel(current);
  $('detail-title').textContent = current.name;
  $('detail-eyebrow').textContent = 'VÉHICULE';
  $('detail-content').innerHTML = `<dl class="detail-facts"><div><dt>Motorisation</dt><dd>${esc(current.engine || 'Non renseignée')}</dd></div><div><dt>Année</dt><dd>${current.year ?? 'Non renseignée'}</dd></div><div><dt>Kilométrage courant</dt><dd>${mileage(current.odometer)}</dd></div><div><dt>Date du relevé</dt><dd>${esc(dateText(current.odometerDate))}</dd></div><div><dt>Capacité théorique du réservoir</dt><dd>${current.fuelTankCapacity == null ? 'Non renseignée' : esc(current.fuelTankCapacity.replace('.', ',')) + ' L'}</dd></div><div><dt>Plus gros ravitaillement enregistré</dt><dd>${largestRefuel == null ? 'Non renseigné' : esc(largestRefuel.replace('.', ',')) + ' L'} <span data-help data-help-label="Plus gros ravitaillement enregistré">Volume maximal ajouté en une seule fois parmi les ravitaillements datés jusqu’à aujourd’hui, hors prévisions et corbeille. Pour estimer le coût au km, la plus grande valeur entre ce volume et la capacité théorique est retenue, sans modifier la capacité saisie. Ce volume ne prouve pas que le réservoir était vide avant le plein. Il est recalculé après une correction ou une suppression.</span></dd></div></dl>${textMarkup(current)}${documentsMarkup(current.documents)}${extraMarkup(current, 'vehicle')}<p class="hint">Les relevés historiques sont conservés dans l’historique, sous le type « Relevé kilométrique ».</p><div class="dialog-actions"><button class="text-button danger-text" type="button" data-action="delete-vehicle">Supprimer le véhicule</button><button class="primary-button" type="button" data-action="edit-vehicle">Modifier le véhicule</button></div>`;
  showDialog('detail-dialog');
}

function setDocumentDraft(owner, documents = []) {
  for (const key of documentExtraDrafts.keys()) if (key.startsWith(owner + '/')) documentExtraDrafts.delete(key);
  documentDrafts.set(owner, { documents: structuredClone(documents) });
}
function documentEditor(owner) {
  const draft = documentDrafts.get(owner);
  return `<fieldset class="document-editor"><legend>Documents</legend><label>Ajouter des fichiers<input type="file" multiple data-document-owner="${owner}"></label><p class="hint">Fichiers intégrés à la sauvegarde, jusqu’à 64 Mio par fichier.</p><div class="draft-documents">${draft.documents.map((doc) => `<article class="draft-document"><label>Nom du fichier<input data-doc-name="${doc.id}" data-owner="${owner}" value="${esc(doc.name)}" required></label><label>Description<textarea rows="2" data-doc-description="${doc.id}" data-owner="${owner}">${esc(doc.description)}</textarea></label><p class="hint">${number(Math.ceil(doc.size / 1024))} Kio · ${esc(doc.mimeType)}</p><button type="button" class="text-button" data-draft-download="${doc.id}" data-owner="${owner}">Télécharger ce fichier</button><details class="supplemental"><summary>Autres données du document</summary><label>Données du document (JSON)<textarea data-doc-extras="${doc.id}" data-owner="${owner}" rows="3" spellcheck="false">${esc(documentExtraDrafts.get(owner + '/' + doc.id) ?? JSON.stringify(extrasOf(doc, 'document'), null, 2))}</textarea></label></details><button type="button" class="text-button" data-remove-document="${doc.id}" data-owner="${owner}">Retirer ce fichier</button></article>`).join('')}</div></fieldset>`;
}
function refreshDocuments(owner) {
  const container = owner.startsWith('line-') ? document.querySelector(`[data-line-id="${owner.slice(5)}"] .line-documents`) : $(`${owner}-documents`);
  if (container) container.innerHTML = documentEditor(owner);
  if (owner === 'vehicle') refreshVehicleVisualOptions();
}
function collectDocuments(owner) {
  const docs = documentDrafts.get(owner).documents;
  return docs.map((doc) => {
    const input = document.querySelector(`[data-doc-extras="${doc.id}"][data-owner="${owner}"]`);
    return input ? { ...editableBase(doc, 'document', extrasInput(input, 'document')) } : doc;
  });
}
function readCommon(form, kind) {
  return { notes: form.elements.notes.value, content: form.elements.content.value, documents: collectDocuments(kind) };
}
function prepareForm(kind, entity, defaults = {}) {
  const form = $(`${kind}-form`);
  form.reset();
  form.querySelector('.form-error').hidden = true;
  form.querySelectorAll('input').forEach((input) => input.setCustomValidity(''));
  for (const [name, value] of Object.entries({ ...defaults, ...entity })) {
    const input = form.elements.namedItem(name);
    if (input && !['componentIds', 'lines', 'documents'].includes(name)) input.value = value ?? '';
  }
  form.elements.extras.value = JSON.stringify(extrasOf(entity, kind), null, 2);
  setDocumentDraft(kind, entity?.documents);
  refreshDocuments(kind);
  return form;
}
function openInsurance(id = null) {
  const current = vehicle();
  if (!current) return openVehicle();
  const contract = current.insurances?.find((one) => one.id === id);
  editingInsurance = contract?.id ?? null;
  const form = prepareForm('insurance', contract ?? {}, { provider: '', reference: '', firstDate: today(), debitDay: Number(today().slice(8)), endDate: '', notes: '', content: '' });
  form.elements.initialAmount.value = contract?.tariffs[0]?.amount ?? '';
  for (const field of ['firstDate', 'debitDay', 'initialAmount']) form.elements[field].readOnly = !!contract;
  $('insurance-dialog-title').textContent = contract ? 'Modifier le contrat' : 'Ajouter une assurance';
  showDialog('insurance-dialog');
}
function fillInsurancePayment() {
  const form = $('insurance-payment-form'), contract = vehicle()?.insurances?.find((one) => one.id === editingInsurancePayment.contractId);
  if (!contract) return;
  const period = form.elements.period.value;
  const record = vehicle().records.find((one) => one.insurance?.contractId === contract.id && one.insurance.period === period);
  form.elements.date.value = record ? record.date ?? '' : dueDate(contract, period) ?? '';
  form.elements.date.required = !record || record.date !== null;
  form.elements.amount.value = record ? recordCost(record).total ?? '' : premiumAt(contract, period) ?? '';
  form.elements.notes.value = record?.notes ?? '';
  editingInsurancePayment.initialDate = form.elements.date.value;
  editingInsurancePayment.initialNotes = form.elements.notes.value;
}
function openInsurancePayment(contractId, period = null) {
  const current = vehicle(), contract = current?.insurances?.find((one) => one.id === contractId);
  if (!contract) return;
  const rate = period === null;
  if (rate) {
    const years = new Set([today().slice(0, 4), String(Number(today().slice(0, 4)) + 1), contract.firstDate.slice(0, 4), contract.endDate?.slice(0, 4)].filter(Boolean));
    const rows = [...years].flatMap((year) => insuranceRows(current, year).filter((row) => row.contract.id === contractId && !row.trash && !['Exclu', 'Hors calendrier'].includes(row.state))).sort((a, b) => a.period.localeCompare(b.period));
    period = (rows.find((row) => row.date >= today()) ?? rows.at(-1))?.period;
    if (!period) return announce('Ce contrat ne comporte aucune échéance modifiable.');
  }
  editingInsurancePayment = { contractId };
  const form = $('insurance-payment-form'); form.reset();
  form.querySelector('.form-error').hidden = true;
  form.elements.period.value = period; form.elements.period.readOnly = !rate;
  form.elements.scope.value = rate ? 'forward' : 'one';
  fillInsurancePayment();
  $('insurance-payment-contract').textContent = contractLabel(contract);
  $('insurance-payment-dialog-title').textContent = rate ? 'Changer la cotisation' : `Prélèvement de ${insuranceMonthText(period)}`;
  showDialog('insurance-payment-dialog');
}
$('insurance-form').elements.firstDate.addEventListener('change', (event) => {
  if (!editingInsurance && event.target.value) $('insurance-form').elements.debitDay.value = Number(event.target.value.slice(8));
});
$('insurance-payment-form').elements.period.addEventListener('change', fillInsurancePayment);
function openVehicle(edit = false) {
  const current = edit ? vehicle() : null;
  editingVehicle = current?.id ?? null;
  visualUploadGeneration++; $('vehicle-visual-error').hidden = true;
  prepareForm('vehicle', current ?? {}, { year: '', name: '', engine: '', odometer: '', odometerDate: '', fuelTankCapacity: '', notes: '', content: '' });
  refreshVehicleVisualOptions(current?.coverDocumentId ?? '');
  const form = $('vehicle-form'), layout = componentLayout(current?.componentLayout,current ? knownComponents(current) : []);
  for (const [field,min,max,value] of [['layoutWheelCount',2,12,layout.wheelCount],['layoutDoorCount',1,8,layout.doorCount]]) form.elements[field].innerHTML = Array.from({length:max-min+1},(_,index)=>`<option value="${index+min}"${value===index+min?' selected':''}>${index+min}</option>`).join('');
  form.elements.layoutEnginePosition.innerHTML = Object.entries(ENGINE_POSITIONS).map(([value,label])=>`<option value="${value}"${layout.enginePosition===value?' selected':''}>${label}</option>`).join('');
  form.elements.layoutExtras.value = JSON.stringify(extrasOf(current?.componentLayout,'layout'),null,2);
  delete form.dataset.layoutEdited; $('vehicle-layout-options').open = false;
  $('vehicle-form').querySelector('.vehicle-visual-editor').open = Boolean(current?.coverDocumentId);
  $('vehicle-dialog-title').textContent = current ? 'Modifier le véhicule' : 'Ajouter un véhicule';
  showDialog('vehicle-dialog');
}
$('vehicle-form').addEventListener('input',(event)=>{if(event.target.name?.startsWith('layout'))$('vehicle-form').dataset.layoutEdited='true';});
$('vehicle-form').addEventListener('change',(event)=>{if(event.target.name?.startsWith('layout'))$('vehicle-form').dataset.layoutEdited='true';});
function refreshVehicleVisualOptions(selected = $('vehicle-visual-select').value) {
  const documents = documentDrafts.get('vehicle')?.documents ?? [];
  $('vehicle-visual-select').innerHTML = '<option value="">Aucun visuel</option>' + documents.filter(visualKind).map((doc) => `<option value="${doc.id}">${esc(doc.name)} · ${visualKind(doc) === 'image' ? 'Photo' : 'Modèle 3D'}</option>`).join('');
  $('vehicle-visual-select').value = documents.some((doc) => doc.id === selected && visualKind(doc)) ? selected : '';
  previewVehicleVisual();
}
function previewVehicleVisual() {
  const doc = documentDrafts.get('vehicle')?.documents.find((doc) => doc.id === $('vehicle-visual-select').value);
  $('vehicle-visual-preview').replaceChildren(); $('vehicle-visual-error').hidden = true;
  if (!doc) return;
  try {
    validateVisualDocument(doc);
    $('vehicle-visual-preview').innerHTML = visualKind(doc) === 'image' ? `<img src="${esc(doc.dataUrl)}" alt="Aperçu du visuel du véhicule">` : `<p class="hint">${esc(doc.name)} · Le modèle pourra être manipulé sur l’accueil après enregistrement.</p>`;
  } catch (error) { $('vehicle-visual-error').textContent = error.message; $('vehicle-visual-error').hidden = false; }
}
$('vehicle-visual-select').addEventListener('change', previewVehicleVisual);
$('vehicle-visual-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  const form = $('vehicle-form'), button = form.querySelector('[type="submit"]');
  const draft = documentDrafts.get('vehicle'), generation = ++visualUploadGeneration;
  form.dataset.loadingDocuments = String(Number(form.dataset.loadingDocuments || 0) + 1); button.disabled = true;
  $('vehicle-visual-error').hidden = true;
  try {
    const inferredType = /\.glb$/i.test(file.name) ? 'model/gltf-binary' : file.type || ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[file.name.split('.').pop().toLowerCase()] ?? 'application/octet-stream');
    const doc = await readDocument(file,inferredType); validateVisualDocument(doc);
    if (visualKind(doc) === 'image') { const image = new Image(); image.src = doc.dataUrl; await image.decode().catch(() => { throw Error('La photo ne peut pas être lue. Choisir un fichier JPEG, PNG ou WebP valide.'); }); }
    if (documentDrafts.get('vehicle') !== draft || visualUploadGeneration !== generation || !$('vehicle-dialog').open) return;
    draft.documents.push(doc); refreshDocuments('vehicle'); refreshVehicleVisualOptions(doc.id);
  } catch (error) {
    if (documentDrafts.get('vehicle') === draft && visualUploadGeneration === generation) { $('vehicle-visual-error').textContent = error.message; $('vehicle-visual-error').hidden = false; }
  } finally {
    const count = Number(form.dataset.loadingDocuments) - 1;
    if (count > 0) form.dataset.loadingDocuments = String(count); else { delete form.dataset.loadingDocuments; button.disabled = false; }
  }
});
function lineEditor(line) {
  const options = (entries, selected) => Object.entries(entries).map(([value, label]) => `<option value="${value}"${selected === value ? ' selected' : ''}>${label}</option>`).join('');
  return `<article class="line-editor" data-line-id="${line.id}">
    <div class="form-grid">
      <label class="full-width">Libellé de la ligne<input data-line-field="label" required value="${esc(line.label)}"></label>
      <label>Nature<select data-line-field="kind">${options(LINE_TYPES, line.kind)}</select></label>
      <label>Montant TTC de la ligne (€)<input data-line-field="amount" inputmode="decimal" placeholder="Inconnu" value="${esc(line.amount)}"></label>
      ${lineComponentPicker(line, vehicle().components)}
      <label class="full-width">Action sur les composants de la ligne<select data-line-field="effect">${options(EFFECTS, line.effect)}</select><span class="hint">Cette action s’applique à tous les composants de la ligne.</span></label>
      <label class="full-width">Description de la ligne<textarea data-line-field="description" rows="2">${esc(line.description)}</textarea></label>
      <details class="full-width supplemental">
        <summary>Notes, documents et autres informations de la ligne</summary>
        <div class="form-grid">
          <label class="full-width">Notes de la ligne<textarea data-line-field="notes" rows="2">${esc(line.notes)}</textarea></label>
          <label class="full-width">Contenu de la fiche de ligne<textarea data-line-field="content" rows="2">${esc(line.content)}</textarea></label>
          <div class="full-width line-documents">${documentEditor('line-' + line.id)}</div>
          <label class="full-width">Autres données de la ligne (JSON)<textarea data-line-field="extras" rows="3" spellcheck="false">${esc(JSON.stringify(extrasOf(line, 'line'), null, 2))}</textarea></label>
        </div>
      </details>
    </div>
    <button type="button" class="text-button" data-remove-line="${line.id}">Retirer cette ligne</button>
  </article>`;
}

function lineFields(line) {
  return { id: line.id ?? uid(), label: '', kind: 'unclassified', amount: null, componentId: null, effect: 'none', description: '', notes: '', content: '', documents: [], ...line, componentIds: lineComponentIds(line) };
}
function appendLine(line = {}) {
  const value = lineFields(line);
  editingLines.push(value);
  setDocumentDraft('line-' + value.id, value.documents);
  $('line-editors').insertAdjacentHTML('beforeend', lineEditor(value));
  $('summary-costs').hidden = true;
  $('record-lines-details').open = true;
}
function refreshDiscoveries() {
  if (!vehicle()) return;
  const remembered = new Map([...$('record-discoveries').querySelectorAll('[data-discovery-key]')].map((row) => [row.dataset.discoveryKey, { checked: row.querySelector('input').checked, effect: row.dataset.effectEdited ? row.querySelector('[data-discovery-effect]').value : null, target: row.querySelector('[data-discovery-target]').value }]));
  const form = $('record-form'), pendingComponents = [];
  const lines = [...$('line-editors').querySelectorAll('[data-line-id]')].map((row) => {
    const componentIds = readLineComponentIds(row);
    const pending = [...row.querySelectorAll('[data-new-line-component]')];
    for (const entry of pending) {
      const name = entry.querySelector('[data-line-component-name]').value.trim();
      if (!name) continue;
      const id = `pending-${entry.dataset.newLineComponent}`;
      pendingComponents.push({ id, name, spatial: inferSpatial(name) }); componentIds.push(id);
    }
    return { label: pending.length ? '' : row.querySelector('[data-line-field="label"]').value, kind: row.querySelector('[data-line-field="kind"]').value, effect: row.querySelector('[data-line-field="effect"]').value, componentIds };
  });
  const draft = { title: form.elements.title.value, componentIds: new FormData(form).getAll('componentIds'), observedComponentIds: new FormData(form).getAll('observedComponentIds'), lines };
  discoveryCandidates = !eventProfile(form.elements.type.value).maintenance ? [] : proposedDiscoveries({ ...vehicle(), components: [...vehicle().components, ...pendingComponents] }, draft);
  $('record-maintenance-summary').textContent = `Détail des coûts et composants${discoveryCandidates.length ? ` · ${discoveryCandidates.length} proposition(s) à vérifier` : ' (facultatif)'}`;
  $('record-discoveries').innerHTML = discoveryCandidates.map((candidate, index) => {
    const previous = remembered.get(candidate.key), checked = previous?.checked ?? false;
    const target = previous?.target ?? candidate.targetId ?? (candidate.ambiguous ? '' : '__new__');
    return `<div class="component-discovery" data-discovery-key="${candidate.key}"${previous?.effect != null ? ' data-effect-edited="true"' : ''}><input id="discovery-${index}" type="checkbox"${checked ? ' checked' : ''}><label for="discovery-${index}">${esc(candidate.name)}<small>${esc(spatialLabel(candidate.spatial))}${candidate.ambiguous ? ' · correspondance à préciser' : candidate.targetId ? ' · composant existant' : ' · nouveau composant'}</small></label><div><label class="sr-only" for="discovery-target-${index}">Composant pour ${esc(candidate.name)}</label><select id="discovery-target-${index}" data-discovery-target><option value="">Choisir un composant</option>${vehicle().components.map((part) => `<option value="${part.id}"${part.id === target ? ' selected' : ''}>${esc(part.name)}</option>`).join('')}<option value="__new__"${target === '__new__' ? ' selected' : ''}>Créer un composant</option></select><label class="sr-only" for="discovery-effect-${index}">Action sur ${esc(candidate.name)}</label><select id="discovery-effect-${index}" data-discovery-effect>${Object.entries(EFFECTS).map(([value, label]) => `<option value="${value}"${value === (previous?.effect ?? candidate.effect) ? ' selected' : ''}>${label}</option>`).join('')}</select></div></div>`;
  }).join('') || '<p class="hint">Aucun nouveau composant reconnu. Les lignes permettent aussi de créer un composant avec un nom libre.</p>';
}
function readDiscoveryChoices() {
  const choices = [...$('record-discoveries').querySelectorAll('[data-discovery-key]')].filter((row) => row.querySelector('input').checked).map((row) => {
    const candidate = discoveryCandidates.find((candidate) => candidate.key === row.dataset.discoveryKey);
    const target = row.querySelector('[data-discovery-target]').value;
    if (!target) throw Error(`Choisir le composant correspondant à « ${candidate.name} », ou décocher cette proposition.`);
    return { ...candidate, targetId: target === '__new__' ? null : target, forceNew: target === '__new__', effect: row.querySelector('[data-discovery-effect]').value };
  });
  for (const row of $('line-editors').querySelectorAll('[data-line-id]')) {
    for (const input of row.querySelectorAll('[data-line-component-name]')) {
      const name = input.value.trim();
      if (!name) throw Error('Renseigner le nom de chaque nouveau composant.');
      const detected = detectComponents(name)[0];
      choices.push({ name, group: detected?.group ?? '', spatial: inferSpatial(name), effect: row.querySelector('[data-line-field="effect"]').value, lineId: row.dataset.lineId, forceNew: true });
    }
  }
  return choices;
}
$('record-form').addEventListener('input', (event) => { if (event.target.name === 'title' || event.target.dataset.lineField === 'label' || event.target.hasAttribute('data-line-component-name')) refreshDiscoveries(); });
$('record-form').addEventListener('change', (event) => {
  if (event.target.hasAttribute('data-discovery-effect')) event.target.closest('[data-discovery-key]').dataset.effectEdited = 'true';
  if (event.target.name === 'componentIds' || event.target.name === 'observedComponentIds' || event.target.name === 'type' || event.target.hasAttribute('data-line-component') || ['kind', 'effect'].includes(event.target.dataset.lineField)) refreshDiscoveries();
});
function openRecord(componentId = null, id = null) {
  if (!vehicle()) return openVehicle();
  const record = vehicle().records.find((one) => one.id === id);
  if (record?.type === 'fuel') return openFuel(id);
  editingRecord = record?.id ?? null;
  $('record-discoveries').replaceChildren(); discoveryCandidates = [];
  const types = [...new Set([...Object.keys(TYPES).filter((type) => type !== 'fuel' || record), ...(record ? [record.type] : [])])];
  $('record-form-type').innerHTML = types.map((type) => `<option value="${esc(type)}">${esc(typeLabel(type))}</option>`).join('');
  const form = prepareForm('record', record ?? {}, { title: '', type: 'revision', status: 'done', date: today(), odometer: '', partsAmount: '', laborAmount: '', totalAmount: '', notes: '', content: '' });
  form.elements.title.dataset.autoTitle = '';
  form.elements.type.disabled = !!record?.insurance;
  $('record-dialog-title').textContent = record ? 'Modifier la fiche' : 'Ajouter une intervention ou un événement';
  const selected = record?.componentIds ?? (componentId ? [componentId] : []);
  $('record-components').innerHTML = vehicle().components.length ? vehicle().components.map((part) => `<label><input type="checkbox" name="componentIds" value="${part.id}"${selected.includes(part.id) ? ' checked' : ''}>${esc(part.name)}</label>`).join('') : '<p class="hint">Aucun composant renseigné.</p>';
  const observed = record?.observedComponentIds ?? [];
  $('record-observed-components').innerHTML = vehicle().components.map((part) => `<label><input type="checkbox" name="observedComponentIds" value="${part.id}"${observed.includes(part.id) ? ' checked' : ''}>${esc(part.name)}</label>`).join('') || '<p class="hint">Les composants repérés ci-dessous seront ajoutés à l’enregistrement.</p>';
  editingLines = []; $('line-editors').innerHTML = '';
  for (const owner of [...documentDrafts.keys()]) if (owner.startsWith('line-')) documentDrafts.delete(owner);
  $('summary-costs').hidden = false;
  $('record-lines-details').open = false;
  for (const line of record?.lines ?? []) appendLine(line);
  form.elements.fuelLitres.value = record?.fuel?.litres ?? '';
  form.elements.fuelFullTank.value = record?.fuel?.fullTank == null ? '' : String(record.fuel.fullTank);
  form.elements.fuelExtras.value = JSON.stringify(extrasOf(record?.fuel, 'fuel'), null, 2);
  $('record-maintenance-details').open = !!componentId;
  $('record-options').open = false;
  readingTrip.reset(record);
  updateRecordFields();
  refreshDiscoveries();
  showDialog('record-dialog');
}
function openFuel(id = null) {
  const current = vehicle(); if (!current) return openVehicle();
  const record = current.records.find((one) => one.id === id);
  if (id !== null && !record) return;
  editingFuel = record?.id ?? null;
  const form = $('fuel-form'); form.reset();
  form.querySelector('.form-error').hidden = true;
  form.elements.date.value = record ? record.date ?? '' : today();
  form.elements.odometer.value = record?.odometer ?? '';
  form.elements.litres.value = record?.fuel?.litres ?? '';
  form.elements.totalAmount.value = record ? recordCost(record).total ?? '' : '';
  form.elements.fullTank.value = record?.fuel?.fullTank == null ? '' : String(record.fuel.fullTank);
  form.elements.notes.value = record?.notes ?? '';
  form.elements.status.value = record?.status ?? 'done';
  $('fuel-status-field').hidden = !record;
  $('fuel-dialog-title').textContent = record ? 'Modifier le ravitaillement' : 'Ajouter du carburant';
  $('fuel-entry-status').hidden = !record || record.status === 'done';
  $('fuel-entry-status').textContent = record?.status === 'planned' ? 'Ravitaillement prévu · exclu des statistiques.' : 'Ravitaillement à compléter.';
  $('fuel-optional').open = false;
  fuelTrip.reset(record);
  setDocumentDraft('fuel', record?.documents); refreshDocuments('fuel');
  showDialog('fuel-dialog'); form.elements.litres.focus();
}
function updateRecordFields() {
  const form = $('record-form'), fuel = form.elements.type.value === 'fuel';
  const profile = eventProfile(form.elements.type.value), title = form.elements.title;
  if (editingRecord === null && title.value === title.dataset.autoTitle) {
    title.value = profile.defaultTitle; title.dataset.autoTitle = profile.defaultTitle;
  }
  const layout = eventEditorLayout(form.elements.type.value, {
    title: title.value, partsAmount: form.elements.partsAmount.value, laborAmount: form.elements.laborAmount.value,
    totalAmount: form.elements.totalAmount.value, lines: editingLines,
    componentIds: new FormData(form).getAll('componentIds'), observedComponentIds: new FormData(form).getAll('observedComponentIds'),
  });
  form.dataset.eventKind = profile.kind;
  $('record-form-kind').textContent = typeLabel(form.elements.type.value);
  $('record-dialog-title').textContent = `${editingRecord ? 'Modifier' : 'Ajouter'} · ${typeLabel(form.elements.type.value)}`;
  $('record-form-guidance').textContent = profile.help;
  $('record-title-label').textContent = profile.title; title.placeholder = profile.example ?? '';
  $('record-title-field').hidden = !layout.showTitle;
  $('record-date-label').textContent = profile.date;
  $('record-amount-label').textContent = profile.amount ?? 'Montant historique associé (€)';
  $('record-amount-field').hidden = !layout.showAmount;
  $('record-maintenance-details').hidden = !layout.showDetail;
  $('record-form-state').hidden = form.elements.status.value === 'done';
  $('record-form-state').textContent = form.elements.status.value === 'planned' ? 'Événement prévu · exclu des dépenses enregistrées.' : 'Événement à compléter.';
  form.querySelector('[type="submit"]').textContent = form.elements.type.value === 'reading' ? 'Enregistrer le relevé' : 'Enregistrer l’événement';
  $('record-fuel').hidden = !fuel;
  readingTrip.refresh();
  $('summary-costs').hidden = editingLines.length > 0 || fuel && form.elements.partsAmount.value === '' && form.elements.laborAmount.value === '';
  $('record-components-fieldset').hidden = fuel && !form.querySelector('[name="componentIds"]:checked');
}
$('record-form-type').addEventListener('change', updateRecordFields);
$('record-form').elements.status.addEventListener('change', updateRecordFields);
function readFuel(form, original) {
  if (form.elements.type.value !== 'fuel' && original.fuel === undefined) return {};
  let litres;
  try { litres = amountInput(form.elements.fuelLitres.value); }
  catch { throw Error('Saisissez une quantité décimale en litres, ou laissez-la inconnue.'); }
  if (litres !== null && (Number(litres) <= 0 || Number(litres) > 10000)) throw Error('La quantité de carburant doit être positive et ne pas dépasser 10 000 litres.');
  return { fuel: { ...extrasInput(form.elements.fuelExtras, 'fuel'), litres, fullTank: form.elements.fuelFullTank.value === '' ? null : form.elements.fuelFullTank.value === 'true' } };
}
function readLines() {
  return [...$('line-editors').querySelectorAll('[data-line-id]')].map((element) => {
    const original = editingLines.find((line) => line.id === element.dataset.lineId);
    const field = (name) => element.querySelector(`[data-line-field="${name}"]`);
    const componentIds = readLineComponentIds(element);
    return { ...editableBase(original, 'line', extrasInput(field('extras'), 'line')), id: original.id, label: field('label').value, kind: field('kind').value, amount: amountInput(field('amount').value), componentIds, componentId: componentIds[0] ?? null, effect: field('effect').value, description: field('description').value, notes: field('notes').value, content: field('content').value, documents: collectDocuments('line-' + original.id) };
  });
}
function openComponent(id = null) {
  if (!vehicle()) return openVehicle();
  const stored = vehicle().components.find((one) => one.id === id);
  const inferred = id ? knownComponents(vehicle()).find((one) => one.id === id) : null;
  const part = stored ?? (inferred ? { name: inferred.name, group: inferred.group, spatial: inferred.spatial, notes: '', content: '', documents: [], description: '', intervalKm: null, intervalMonths: null } : null);
  editingComponent = stored?.id ?? null;
  editingEvidenceSources = inferred?.sources.map((record) => record.id) ?? [];
  const form = prepareForm('component', part ?? {}, { name: '', group: '', intervalKm: '', intervalMonths: '', description: '', notes: '', content: '' });
  for (const [field, key, entries] of [['spatialKind','kind',COMPONENT_KINDS], ['spatialZone','zone',COMPONENT_ZONES], ['spatialSide','side',COMPONENT_SIDES]]) {
    const value = part?.spatial?.[key] ?? 'auto';
    form.elements[field].innerHTML = `<option value="auto"${value==='auto'?' selected':''}>Selon le nom</option>` + Object.entries(entries).map(([key, label]) => `<option value="${key}"${key === value ? ' selected' : ''}>${label}</option>`).join('');
  }
  form.elements.spatialExtras.value = JSON.stringify(extrasOf(part?.spatial, 'spatial'), null, 2);
  $('component-dialog-title').textContent = stored ? 'Modifier le composant' : inferred ? 'Enregistrer le composant repéré' : 'Ajouter un composant';
  showDialog('component-dialog');
}
function openGarage() {
  const form = $('garage-form');
  form.reset(); form.querySelector('.form-error').hidden = true;
  form.elements.extras.value = JSON.stringify(extrasOf(garage, 'garage'), null, 2);
  setDocumentDraft('garage', garage.documents); refreshDocuments('garage');
  showDialog('garage-dialog');
}
function download(blob, name) {
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = name; link.hidden = true; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function exportGarage(options) { backups.export(options); }
async function exportStoredGarage() {
  const button = $('storage-export-original');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const raw = await repository.readStoredRaw();
    if (typeof raw !== 'string') throw Error('Aucune donnée enregistrée n’a été trouvée.');
    download(new Blob([raw], { type: 'application/json' }), 'garapp-donnees-conservees.json');
    announce('Le téléchargement des données conservées a été demandé. Le fichier contient leur version originale.');
  } catch (error) { announce(`Export impossible : ${error.message}`); }
  finally { button.disabled = false; }
}
function downloadDocument(token, draftDocument = null) {
  const doc = draftDocument ?? downloadableDocuments.get(token); if (!doc) return;
  const binary = atob(doc.dataUrl.slice(doc.dataUrl.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  download(new Blob([bytes], { type: doc.mimeType }), doc.name.replace(/[\\/]/g, '_'));
}
const nullableNumber = (value) => value === '' ? null : Number(value);
async function submitForm(form, build) {
  if (form.dataset.saving || form.dataset.loadingDocuments) return;
  if (!form.reportValidity()) return;
  form.dataset.saving = 'true';
  const button = form.querySelector('[type="submit"]'); button.disabled = true;
  const errorBox = form.querySelector('.form-error'); errorBox.hidden = true;
  try { await save(build()); form.closest('dialog').close(); announce(unsaved ? 'La copie ouverte a été modifiée. Exportez-la avant de quitter.' : 'Modifications enregistrées sur cet appareil.'); return true; }
  catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; return false; }
  finally { delete form.dataset.saving; button.disabled = false; }
}
$('maintenance-check-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget;
  if (await submitForm(form, () => saveMaintenanceCheck(garage, maintenanceVehicleId, {
    ...(editingMaintenanceCheck ? {} : { id: form.dataset.newId ??= uid() }), name: form.elements.name.value.trim(),
    intervalDays: form.elements.intervalUnit.value === 'days' ? Number(form.elements.frequency.value) : null,
    intervalMonths: form.elements.intervalUnit.value === 'months' ? Number(form.elements.frequency.value) : null,
    intervalKm: form.elements.intervalUnit.value === 'km' ? Number(form.elements.frequency.value) : null,
    firstDate: form.elements.firstDate.value,
    notes: form.elements.notes.value, enabled: form.elements.enabled.checked,
  }, editingMaintenanceCheck ?? form.dataset.newId))) { delete form.dataset.newId; openMaintenance(); }
});
$('maintenance-done-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget;
  if (await submitForm(form, () => completeMaintenanceCheck(garage, maintenanceVehicleId, completingMaintenanceCheck, {
    id: form.dataset.newId ??= uid(), date: form.elements.date.value, odometer: nullableNumber(form.elements.odometer.value), notes: form.elements.notes.value,
  }))) { delete form.dataset.newId; openMaintenance(); }
});
$('insurance-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => {
    const next = structuredClone(garage), current = next.vehicles.find((one) => one.id === next.activeId);
    const index = current.insurances?.findIndex((one) => one.id === editingInsurance) ?? -1;
    const firstDate = form.elements.firstDate.value;
    const original = current.insurances?.[index] ?? { id: uid(), firstDate, debitDay: Number(form.elements.debitDay.value), tariffs: [{ from: firstDate.slice(0, 7), amount: amountInput(form.elements.initialAmount.value) }] };
    const updated = { ...editableBase(original, 'insurance', extrasInput(form.elements.extras, 'insurance')), provider: form.elements.provider.value.trim(), reference: form.elements.reference.value, endDate: form.elements.endDate.value || null, ...readCommon(form, 'insurance') };
    if (index < 0) (current.insurances ??= []).push(updated); else current.insurances[index] = updated;
    return next;
  });
});
$('insurance-payment-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => changeInsurancePayment(garage, garage.activeId, editingInsurancePayment.contractId, form.elements.period.value, {
    amount: amountInput(form.elements.amount.value),
    ...(form.elements.date.value === editingInsurancePayment.initialDate ? {} : { date: form.elements.date.value }),
    ...(form.elements.notes.value === editingInsurancePayment.initialNotes ? {} : { notes: form.elements.notes.value }),
  }, form.elements.scope.value));
});
$('vehicle-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => {
    const next = structuredClone(garage);
    const index = next.vehicles.findIndex((one) => one.id === editingVehicle);
    const original = next.vehicles[index] ?? { id: uid(), example: false, components: [], records: [] };
    const tankCapacity = amountInput(form.elements.fuelTankCapacity.value);
    const tank = tankCapacity === null && original.fuelTankCapacity === undefined ? {} : { fuelTankCapacity: tankCapacity };
    const layout = original.componentLayout === undefined && !form.dataset.layoutEdited ? {} : { componentLayout:{ ...extrasInput(form.elements.layoutExtras,'layout'),wheelCount:Number(form.elements.layoutWheelCount.value),doorCount:Number(form.elements.layoutDoorCount.value),enginePosition:form.elements.layoutEnginePosition.value } };
    const updated = { ...editableBase(original, 'vehicle', extrasInput(form.elements.extras, 'vehicle')), name: form.elements.name.value, year: nullableNumber(form.elements.year.value), engine: form.elements.engine.value, odometer: nullableNumber(form.elements.odometer.value), odometerDate: form.elements.odometerDate.value || null, ...tank, ...readCommon(form, 'vehicle'), coverDocumentId: form.elements.coverDocumentId.value || null, ...layout };
    if (index < 0) next.vehicles.push(updated); else next.vehicles[index] = updated;
    next.activeId = updated.id; return next;
  });
});
$('fuel-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => {
    const next = structuredClone(garage), current = next.vehicles.find((one) => one.id === next.activeId);
    const index = current.records.findIndex((one) => one.id === editingFuel);
    if (editingFuel !== null && index < 0) throw Error('Ce ravitaillement a changé. Rouvrez sa fiche avant de le modifier.');
    const original = current.records[index] ?? { id: uid() };
    const updated = updateFuelEntry(original, {
      date: form.elements.date.value, odometer: form.elements.odometer.value, litres: form.elements.litres.value,
      totalAmount: form.elements.totalAmount.value, fullTank: form.elements.fullTank.value,
      notes: form.elements.notes.value, documents: collectDocuments('fuel'), status: form.elements.status.value,
    });
    fuelTrip.apply(updated);
    if (index < 0) current.records.push(updated); else current.records[index] = updated;
    return next;
  });
});
$('record-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => {
    const next = structuredClone(garage); const current = next.vehicles.find((one) => one.id === next.activeId);
    const index = current.records.findIndex((one) => one.id === editingRecord);
    const original = current.records[index] ?? { id: uid() };
    const updated = { ...editableBase(original, 'record', extrasInput(form.elements.extras, 'record')), title: form.elements.title.value, type: form.elements.type.value, status: form.elements.status.value, date: form.elements.date.value || null, odometer: nullableNumber(form.elements.odometer.value), partsAmount: amountInput(form.elements.partsAmount.value), laborAmount: amountInput(form.elements.laborAmount.value), totalAmount: amountInput(form.elements.totalAmount.value), componentIds: new FormData(form).getAll('componentIds'), observedComponentIds: new FormData(form).getAll('observedComponentIds'), lines: readLines(), ...readCommon(form, 'record'), ...readFuel(form, original) };
    readingTrip.apply(updated);
    if (updated.insurance) {
      updated.insurance = { ...updated.insurance };
      if (updated.totalAmount !== original.totalAmount || updated.date !== original.date) updated.insurance.overridden = true;
      if (updated.status !== original.status) updated.insurance.autoStatus = false;
    }
    const resolved = applyDiscoveries(current, updated, readDiscoveryChoices());
    current.components = resolved.components;
    if (index < 0) current.records.push(resolved.record); else current.records[index] = resolved.record;
    return next;
  });
});
$('component-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => {
    const next = structuredClone(garage); const current = next.vehicles.find((one) => one.id === next.activeId);
    const index = current.components.findIndex((one) => one.id === editingComponent);
    const original = current.components[index] ?? { id: uid() };
    const inferred = inferSpatial(form.elements.name.value);
    const spatialField = (field,key) => form.elements[field].value === 'auto' ? inferred[key] : form.elements[field].value;
    const updated = { ...editableBase(original, 'component', extrasInput(form.elements.extras, 'component')), name: form.elements.name.value, group: form.elements.group.value, description: form.elements.description.value, intervalKm: nullableNumber(form.elements.intervalKm.value), intervalMonths: nullableNumber(form.elements.intervalMonths.value), ...readCommon(form, 'component'), spatial: { ...extrasInput(form.elements.spatialExtras, 'spatial'), kind: spatialField('spatialKind','kind'), zone: spatialField('spatialZone','zone'), side: spatialField('spatialSide','side'), presenceOrigin: original.spatial?.presenceOrigin ?? (index >= 0 ? 'manual' : editingEvidenceSources.length ? 'record' : 'manual') } };
    if (index < 0) current.components.push(updated); else current.components[index] = updated;
    for (const record of current.records) if (editingEvidenceSources.includes(record.id) && !associatedComponentIds(record).includes(updated.id)) record.observedComponentIds = [...record.observedComponentIds ?? [], updated.id];
    return next;
  });
});
$('garage-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget;
  void submitForm(form, () => ({ ...editableBase(garage, 'garage', extrasInput(form.elements.extras, 'garage')), documents: collectDocuments('garage') }));
});
$('add-line').addEventListener('click', () => { appendLine(); refreshDiscoveries(); $('line-editors').lastElementChild.querySelector('input').focus(); });

async function readDocument(file, desiredType = file.type || 'application/octet-stream') {
  if (file.size > MAX_DOCUMENT_BYTES) throw Error(`Le fichier ${file.name} dépasse 64 Mio.`);
  const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error(`Lecture impossible : ${file.name}`)); reader.readAsDataURL(new Blob([file], { type: desiredType })); });
  const mimeType = dataUrl.slice(5, dataUrl.indexOf(';'));
  return validateDocument({ id: uid(), name: file.name, mimeType, size: file.size, dataUrl, description: '' });
}
document.addEventListener('change', async (event) => {
  const input = event.target.closest('[data-document-owner]'); if (!input) return;
  const owner = input.dataset.documentOwner; const draft = documentDrafts.get(owner);
  const files = [...input.files]; input.value = ''; if (!files.length) return;
  const form = input.closest('form'); const button = form.querySelector('[type="submit"]');
  form.dataset.loadingDocuments = String(Number(form.dataset.loadingDocuments || 0) + 1); button.disabled = true;
  try { const documents = await Promise.all(files.map((file) => readDocument(file))); if (documentDrafts.get(owner) === draft) { draft.documents.push(...documents); refreshDocuments(owner); } }
  catch (error) { const box = form.querySelector('.form-error'); box.textContent = error.message; box.hidden = false; }
  finally { const count = Number(form.dataset.loadingDocuments) - 1; if (count > 0) form.dataset.loadingDocuments = String(count); else { delete form.dataset.loadingDocuments; button.disabled = false; } }
});
document.addEventListener('input', (event) => {
  const input = event.target;
  if (input.dataset.docExtras) documentExtraDrafts.set(input.dataset.owner + '/' + input.dataset.docExtras, input.value);
  if (input.dataset.docName || input.dataset.docDescription) {
    const doc = documentDrafts.get(input.dataset.owner)?.documents.find((one) => one.id === (input.dataset.docName || input.dataset.docDescription));
    if (doc) doc[input.dataset.docName ? 'name' : 'description'] = input.value;
  }
});
const actions = {
  alerts: openMaintenance, 'new-check': () => openMaintenanceCheck(),
  'alert-components': () => { $('maintenance-dialog').close(); location.hash = 'composants'; },
  'new-vehicle': () => openVehicle(), 'edit-vehicle': () => openVehicle(true), 'vehicle-details': detailVehicle,
  'delete-vehicle': () => vehicleRemoval.open(garage.activeId),
  'vehicle-layout': () => { openVehicle(true); $('vehicle-layout-options').open = true; $('vehicle-form').dataset.layoutEdited='true'; $('vehicle-form').elements.layoutWheelCount.focus(); },
  'new-record': () => openRecord(), 'new-component': () => openComponent(), 'garage-details': openGarage,
  trash: openTrash,
  recovery: () => { void recoveries.open(); },
  'export-stored': () => { void exportStoredGarage(); },
  'new-insurance': () => openInsurance(),
  'insurance-history': () => { $('record-type').value = 'insurance'; $('record-search').value = ''; rememberNavigation(); location.hash = 'interventions'; },
  'insurance-expenses': () => { $('expense-scope').value = 'all'; const year = $('insurance-year').value; if (![...$('expense-year').options].some((option) => option.value === year)) $('expense-year').add(new Option(year, year)); $('expense-year').value = year; rememberNavigation(); location.hash = 'depenses'; },
  'new-fuel': () => openFuel(),
  'new-reading': () => {
    if (!vehicle()) return openVehicle();
    openRecord();
    const form = $('record-form');
    form.elements.title.value = 'Relevé kilométrique'; form.elements.type.value = 'reading'; form.elements.odometer.value = '';
    form.elements.title.dataset.autoTitle = 'Relevé kilométrique'; updateRecordFields(); form.elements.odometer.focus();
  },
  commands: openCommands, backups: () => { backups.open(); void drive.prepare(); }, export: () => { try { exportGarage(); } catch { /* The backup panel reports export errors. */ } },
  import: () => $('backup-file').click(), 'backup-create': () => backups.create(), 'backup-open': () => backups.chooseExisting(),
  'backup-write': () => backups.write(), 'backup-unlink': () => backups.unlink(), print: () => window.print(), reload: () => location.reload(),
};
document.addEventListener('click', (event) => {
  const target = event.target;
  const close = target.closest('[data-close]'); if (close) return close.closest('dialog').close();
  const action = target.closest('[data-action]'); if (action) { closeMenus(); if (action.closest('#commands-dialog')) $('commands-dialog').close(); return actions[action.dataset.action]?.(); }
  const payment = target.closest('[data-insurance-payment]'); if (payment) return openInsurancePayment(payment.dataset.insurancePayment, payment.dataset.insurancePeriod);
  for (const [attribute, handler] of [
    ['data-insurance-contract', openInsurance], ['data-insurance-rate', openInsurancePayment],
    ['data-edit-check', openMaintenanceCheck], ['data-complete-check', openMaintenanceDone],
    ['data-edit-record', (id) => openRecord(null, id)], ['data-edit-component', openComponent], ['data-record', detailRecord], ['data-component', detailComponent], ['data-replace', (id) => openRecord(id)], ['data-download', downloadDocument],
    ['data-trashed-record', (id) => detailRecord(id, true)], ['data-trash-record', (id) => { void changeRecord(id); }], ['data-restore-record', (id) => { void changeRecord(id, true); }], ['data-discard-record', confirmDiscard],
  ]) { const element = target.closest(`[${attribute}]`); if (element) return handler(element.getAttribute(attribute)); }
  const removeLine = target.closest('[data-remove-line]');
  if (removeLine) { editingLines = editingLines.filter((line) => line.id !== removeLine.dataset.removeLine); documentDrafts.delete('line-' + removeLine.dataset.removeLine); removeLine.closest('[data-line-id]').remove(); $('summary-costs').hidden = editingLines.length > 0; refreshDiscoveries(); return; }
  const addLineComponent = target.closest('[data-add-line-component]');
  if (addLineComponent) {
    const list = addLineComponent.closest('[data-line-id]').querySelector('[data-line-new-components]');
    list.insertAdjacentHTML('beforeend', newLineComponentEditor(uid()));
    refreshDiscoveries(); list.lastElementChild.querySelector('input').focus(); return;
  }
  const removeLineComponent = target.closest('[data-remove-line-component]');
  if (removeLineComponent) {
    const row = removeLineComponent.closest('[data-line-id]');
    removeLineComponent.closest('[data-new-line-component]').remove();
    refreshDiscoveries(); row.querySelector('[data-add-line-component]').focus(); return;
  }
  const draftDownload = target.closest('[data-draft-download]');
  if (draftDownload) return downloadDocument(null, documentDrafts.get(draftDownload.dataset.owner).documents.find((doc) => doc.id === draftDownload.dataset.draftDownload));
  const removeDoc = target.closest('[data-remove-document]');
  if (removeDoc) { const draft = documentDrafts.get(removeDoc.dataset.owner); draft.documents = draft.documents.filter((doc) => doc.id !== removeDoc.dataset.removeDocument); refreshDocuments(removeDoc.dataset.owner); return; }
  const route = target.closest('[data-route]'); if (route) location.hash = route.dataset.route;
});
$('vehicle-select').addEventListener('change', async (event) => { rememberNavigation(); try { await save({ ...garage, activeId: event.target.value }); } catch (error) { announce(error.message); } });
$('layout-select').addEventListener('change', (event) => { preferences.layout = event.target.value; applyPreferences(); });
$('theme-toggle').addEventListener('click', () => { preferences.theme = { auto: 'light', light: 'dark', dark: 'auto' }[preferences.theme]; applyPreferences(); });
$('commands-open').addEventListener('click', openCommands);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('commands-dialog').open) { event.preventDefault(); $('commands-dialog').close(); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); if (!openDialogs().some((dialog) => dialog.querySelector('form'))) openCommands(); }
});
for (const id of ['record-search', 'record-type']) $(id).addEventListener(id.endsWith('search') ? 'input' : 'change', () => { rememberNavigation(); renderRecords(); });
$('component-view-mode').addEventListener('change', () => { rememberNavigation(); renderComponents(); });
for (const id of ['component-search', 'component-status']) $(id).addEventListener(id.endsWith('search') ? 'input' : 'change', () => { rememberNavigation(); renderComponents(); });
for (const id of ['expense-year', 'expense-scope']) $(id).addEventListener('change', () => { rememberNavigation(); renderExpenses(); });
$('insurance-year').addEventListener('change', () => { rememberNavigation(); if (vehicle()) renderInsurance($('insurance-content'), vehicle(), $('insurance-year').value, { documentsMarkup, textMarkup, extraMarkup }); });
for (const id of ['statistics-period', 'statistics-scope']) $(id).addEventListener('change', () => {
  rememberNavigation();
  if (vehicle()) renderStatistics($('statistics-content'), vehicle(), { period: $('statistics-period').value, scope: $('statistics-scope').value });
});
for (const id of ['graphs-period', 'graphs-scope']) $(id).addEventListener('change', () => {
  rememberNavigation();
  if (vehicle()) renderGraphs($('graphs-content'), vehicle(), { period: $('graphs-period').value, scope: $('graphs-scope').value });
});
window.addEventListener('hashchange', () => {
  if (location.hash === '#main') return;
  rememberNavigation();
  section = resolveSection(location.hash, navigation.section);
  render(); $('view-title').focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' });
});
function filterCommands() {
  const query = searchText($('command-search').value);
  const buttons = [...document.querySelectorAll('#commands-dialog .command-list button')];
  buttons.forEach((button) => { button.hidden = !searchText(button.textContent).includes(query); });
  $('command-empty').hidden = buttons.some((button) => !button.hidden);
}
$('command-search').addEventListener('input', filterCommands);
window.addEventListener('beforeunload', (event) => { if (unsaved || backups.needsFlush() || drive.busy()) { event.preventDefault(); event.returnValue = ''; } });
repository.subscribe(async () => {
  if (openDialogs().length || unsaved || saving) { localConflict = true; backups.suspend(); return storageWarning('Le garage a changé dans un autre onglet. Exportez les modifications ouvertes avant de recharger.'); }
  try { garage = await repository.load() ?? exampleGarage(); render(); void backups.update(); drive.changed(); }
  catch { storageWarning('Une modification provenant d’un autre onglet est illisible. La copie ouverte est conservée.'); $('storage-export-original').hidden = false; }
});
async function prepareImport(file, handle = null, isCurrent = () => true) {
  if ($('import-confirm').dataset.importing) throw Error('Un import est déjà en cours.');
  const generation = ++importGeneration;
  pendingImport = null;
  backups.suspend();
  drive.pauseForImport();
  const incoming = await readBackupFile(file);
  if (generation !== importGeneration || !isCurrent()) return;
  pendingImport = { ...incoming, handle, local: garage };
  importComparison.setComparison(compareGarages(garage, incoming.garage));
  $('import-dialog').querySelector('.backup-comparison-options').open = false;
  $('import-description').textContent = file.name;
  $('import-link-note').hidden = !handle && !backups.files.handle;
  $('import-link-note').textContent = handle ? 'La fusion conserve le fichier source. Un remplacement complet lie ce fichier, sans écriture automatique.' : 'Le fichier précédemment lié sera détaché et conservé.';
  $('import-error').hidden = true;
  showDialog('import-dialog');
}
$('backup-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; event.target.value = ''; pendingImport = null; if (!file) return;
  try { await prepareImport(file); }
  catch (error) { backups.announce(`Import refusé. ${backupErrorMessage(error)}`); }
});
$('import-dialog').addEventListener('cancel', (event) => { if ($('import-confirm').dataset.importing) event.preventDefault(); });
$('import-dialog').addEventListener('close', () => {
  if ($('import-confirm').dataset.importing) return;
  importGeneration++; pendingImport = null; importComparison.setComparison(null);
});
async function confirmImport(mode) {
  if (!pendingImport || saving || backups.files.busy || $('import-confirm').dataset.importing) return;
  if (mode === 'merge' && (!importComparison.complete || !importComparison.hasDifferences)) return;
  const button = $('import-confirm');
  button.dataset.importing = 'true';
  backups.render();
  $('import-error').hidden = true;
  try {
    const incoming = pendingImport;
    const choices = importComparison.choices;
    if (garage !== incoming.local || localConflict) throw Error('Le garage a changé depuis la comparaison. Exportez la copie ouverte si nécessaire, puis rouvrez le fichier pour comparer à nouveau.');
    if (mode === 'merge') mergeGarages(importComparison.comparison, choices);
    if (incoming.handle && await fingerprint(await incoming.handle.getFile()) !== incoming.fileHash) throw Error('Le fichier a changé depuis sa vérification. Ouvrez-le à nouveau avant d’importer. Le garage actuel est conservé.');
    if (garage !== incoming.local || localConflict) throw Error('Le garage a changé pendant la vérification. Rouvrez le fichier pour comparer à nouveau.');
    exportGarage({ beforeImport: true });
    backups.suspend();
    saving = true; applyingRemote = true;
    try {
      const imported = mode === 'merge'
        ? await commitMerge(repository, garage, incoming.garage, choices, incoming.raw)
        : await commitImport(repository, garage, incoming.garage);
      garage = imported; unsaved = false; localConflict = false;
      $('storage-warning').hidden = true;
      $('save-status').textContent = 'Enregistré sur cet appareil';
    } finally { saving = false; applyingRemote = false; }
    pendingImport = null; $('import-dialog').close(); render(); drive.changed();
    let linkError = '';
    try {
      await backups.files.disconnect();
      if (mode !== 'merge' && incoming.handle) await backups.files.link(incoming.handle, incoming);
    } catch (error) { linkError = ` Le garage a été importé, mais la liaison au fichier n’a pas été mise à jour : ${backupErrorMessage(error)}`; }
    await backups.update(false);
    announce(`${mode === 'merge' ? 'Sauvegardes fusionnées. Les deux sources sont disponibles' : 'Garage et documents importés. La copie précédente est disponible'} dans les copies de récupération.${linkError}`);
  } catch (error) { $('import-error').textContent = backupErrorMessage(error); $('import-error').hidden = false; }
  finally { delete button.dataset.importing; if (!pendingImport) importComparison.setComparison(null); backups.render(); }
}
$('import-confirm').addEventListener('click', () => { void confirmImport('replace'); });
$('import-merge').addEventListener('click', () => { void confirmImport('merge'); });
const suite = suiteLinks(base);
$('dev-banner').hidden = !suite.preview;
document.querySelector('[data-finapp-link]').href = suite.apps.find((one) => one.id === 'finapp').href;
applyPreferences();
await refreshMaintenanceDefaults();
render();
await refreshInsurance();
async function refreshMaintenanceSchedule(redraw = false) { await refreshMaintenanceDefaults(); await refreshInsurance(); refreshMaintenance(redraw); }
setInterval(() => { void refreshMaintenanceSchedule(); }, 60000);
window.addEventListener('focus', () => { void refreshMaintenanceSchedule(true); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refreshMaintenanceSchedule(true); });
navigator.serviceWorker?.addEventListener('message', (event) => {
  if (event.source?.scriptURL === new URL('sw.js', base).href && event.data?.type === 'GARAPP_OPEN_ALERTS') openMaintenanceFromNotification();
});
const launchAddress = new URL(location.href);
if (launchAddress.searchParams.get('alerts') === '1') {
  launchAddress.searchParams.delete('alerts'); history.replaceState(null, '', launchAddress); openMaintenanceFromNotification();
}
document.addEventListener('garapp:before-update', (event) => {
  if (unsaved || saving || localConflict || backups.needsFlush() || backups.picking || drive.busy() || $('import-confirm').dataset.importing || openDialogs().some((dialog) => dialog.querySelector('form') || ['import-dialog', 'drive-preview-dialog'].includes(dialog.id))) event.preventDefault();
});
document.documentElement.dataset.garappReady = 'true';
