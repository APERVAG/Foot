/* ============================================================
   Mon Carnet de Stade — Logique applicative
   ============================================================ */

const APP_VERSION = '2.5.2';
const STORAGE_KEY = 'carnetDeStade_matches_v1';
const THEME_KEY = 'carnetDeStade_theme';

let matches = [];
let editingId = null;
let currentView = 'dashboard';
let currentSheetId = null;
let pendingEnrich = {};
let lastEvent = null;

/* ---------- Utilitaires ---------- */
function uid() {
  return 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}
function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function num(v) {
  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}
function fmtDate(d) {
  if (!d) return 'Date inconnue';
  try {
    return new Date(d + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  } catch (e) { return d; }
}

/* ---------- Persistance : base de données locale (IndexedDB) + miroir localStorage ---------- */
const DB_NAME = 'carnetDeStade';
const DB_VERSION = 1;
const DB_AT_KEY = STORAGE_KEY + '_at';
let _db = null;
let _dbReady = false;
let _lastSaveAt = 0;
let _saveTimer = null;

function dbOpen() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB non disponible')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('matches')) db.createObjectStore('matches', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error || new Error('ouverture de la base impossible'));
  });
}
async function dbAll() {
  const db = await dbOpen();
  return new Promise((resolve, reject) => {
    const out = [];
    const tx = db.transaction('matches', 'readonly');
    const cur = tx.objectStore('matches').openCursor();
    cur.onsuccess = () => { const c = cur.result; if (c) { out.push(c.value); c.continue(); } };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbReplaceAll(list) {
  const db = await dbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['matches', 'meta'], 'readwrite');
    const st = tx.objectStore('matches');
    st.clear();
    (list || []).forEach(m => { if (m && m.id) st.put(m); });
    tx.objectStore('meta').put({ k: 'updatedAt', v: Date.now() });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbMetaGet(k) {
  try {
    const db = await dbOpen();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const rq = tx.objectStore('meta').get(k);
      rq.onsuccess = () => resolve(rq.result ? rq.result.v : null);
      rq.onerror = () => reject(rq.error);
    });
  } catch (e) { return null; }
}
function loadMatches() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    matches = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(matches)) matches = [];
  } catch (e) { matches = []; }
  _lastSaveAt = parseInt(localStorage.getItem(DB_AT_KEY) || '0', 10) || 0;
}
function saveMatches() {
  _lastSaveAt = Date.now();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(matches)); } catch (e) { dbg('localStorage plein : ' + (e && e.message || e)); }
  try { localStorage.setItem(DB_AT_KEY, String(_lastSaveAt)); } catch (e) {}
  renderStoragePanel();
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    dbReplaceAll(matches).then(() => { _dbReady = true; renderStoragePanel(); })
      .catch(e => dbg('base locale (écriture) KO : ' + (e && e.message || e)));
  }, 300);
}
/* Au démarrage : la base IndexedDB fait foi si elle est plus récente que le miroir localStorage */
async function initDb() {
  try {
    await dbOpen();
    const list = await dbAll();
    const dbAt = parseInt((await dbMetaGet('updatedAt')) || '0', 10) || 0;
    const mirrorAt = parseInt(localStorage.getItem(DB_AT_KEY) || '0', 10) || 0;
    if (!list.length && matches.length) {
      await dbReplaceAll(matches);
      dbg('base locale : migration de ' + matches.length + ' match(s) vers IndexedDB');
    } else if (list.length && (dbAt > mirrorAt + 1000 || (!matches.length && list.length))) {
      matches = list;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(matches)); localStorage.setItem(DB_AT_KEY, String(dbAt)); } catch (e) {}
      _lastSaveAt = dbAt;
      renderDashboard(); renderMatchesList(); renderSheetView(); renderStats();
      dbg('base locale : ' + matches.length + ' match(s) rechargés depuis IndexedDB');
    } else if (list.length && matches.length && Math.abs(list.length - matches.length) > 0 && dbAt <= mirrorAt) {
      await dbReplaceAll(matches);
    }
    _dbReady = true;
  } catch (e) {
    _dbReady = false;
    dbg('IndexedDB indisponible (repli localStorage) : ' + (e && e.message || e));
  }
  renderStoragePanel();
}
async function askPersistStorage() {
  try {
    if (navigator.storage && navigator.storage.persist && navigator.storage.persisted) {
      const already = await navigator.storage.persisted();
      if (!already) await navigator.storage.persist();
    }
  } catch (e) {}
  renderStoragePanel();
}
async function renderStoragePanel() {
  const el = document.getElementById('dbPanelText');
  if (!el) return;
  let ko = Math.max(1, Math.round(new Blob([JSON.stringify(matches || [])]).size / 1024));
  let prot = '';
  try {
    if (navigator.storage && navigator.storage.persisted) prot = (await navigator.storage.persisted()) ? ' · protégé' : '';
  } catch (e) {}
  const when = _lastSaveAt ? new Date(_lastSaveAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  el.textContent = '📱 Base locale (ce téléphone) : ' + (matches || []).length + ' match(s) · ' + ko + ' Ko · ' + (_dbReady ? 'IndexedDB' : 'stockage navigateur') + ' · sauvegarde ' + when + prot;
}

/* ---------- Thème ---------- */
function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light') document.body.classList.add('light-mode');
  updateThemeLabel();
}
function toggleTheme() {
  document.body.classList.toggle('light-mode');
  const isLight = document.body.classList.contains('light-mode');
  localStorage.setItem(THEME_KEY, isLight ? 'light' : 'dark');
  updateThemeLabel();
}
function updateThemeLabel() {
  const isLight = document.body.classList.contains('light-mode');
  document.getElementById('themeIcon').textContent = isLight ? '🌙' : '☀️';
  document.getElementById('themeText').textContent = isLight ? 'Sombre' : 'Clair';
}

/* ---------- Navigation ---------- */
function switchView(view) {
  currentView = view;
  ['Dashboard', 'Matches', 'Stats', 'Sheet'].forEach(v => {
    document.getElementById('view' + v).classList.toggle('hidden', v.toLowerCase() !== view);
  });
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.nav === view);
  });
  if (view === 'dashboard') renderDashboard();
  if (view === 'matches') renderMatchesList();
  if (view === 'stats') renderStats();
  if (view === 'sheet') renderSheetView();
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function renderDashboard() {
  const kpi = document.getElementById('kpiGrid');
  const total = matches.length;
  const totalGoals = matches.reduce((s, m) => s + num(m.homeScore) + num(m.awayScore), 0);
  const stadiums = new Set(matches.map(m => m.stadium).filter(Boolean)).size;
  const competitions = new Set(matches.map(m => m.competition).filter(Boolean)).size;

  kpi.innerHTML = [
    { label: 'Matchs au stade', val: total, icon: '⚽' },
    { label: 'Buts vus', val: totalGoals, icon: '🥅' },
    { label: 'Stades visités', val: stadiums, icon: '🏟️' },
    { label: 'Compétitions', val: competitions, icon: '🏆' },
  ].map(k => `
    <div class="ui-card p-4 sm:p-5 flex items-center gap-3">
      <div class="w-11 h-11 rounded-xl bg-accent-soft flex items-center justify-center text-2xl shrink-0">${k.icon}</div>
      <div>
        <div class="text-2xl sm:text-3xl font-black leading-none">${k.val}</div>
        <div class="text-[11px] text-muted mt-1 font-semibold">${k.label}</div>
      </div>
    </div>
  `).join('');

  const teamCounts = {};
  matches.forEach(m => {
    if (m.homeName) teamCounts[m.homeName] = (teamCounts[m.homeName] || 0) + 1;
    if (m.awayName) teamCounts[m.awayName] = (teamCounts[m.awayName] || 0) + 1;
  });
  const topTeams = Object.entries(teamCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxTeam = topTeams.length ? topTeams[0][1] : 1;
  document.getElementById('topTeamsList').innerHTML = topTeams.length ? topTeams.map(([name, c]) => `
    <div>
      <div class="flex justify-between text-xs font-semibold mb-1">
        <span>${esc(name)}</span><span class="text-muted">${c} match${c > 1 ? 's' : ''}</span>
      </div>
      <div class="stat-track"><div class="stat-home" style="width:${(c / maxTeam) * 100}%"></div></div>
    </div>
  `).join('') : '<p class="text-xs text-muted">Aucun match enregistré.</p>';

  const stadCounts = {};
  matches.forEach(m => { if (m.stadium) stadCounts[m.stadium] = (stadCounts[m.stadium] || 0) + 1; });
  const topStads = Object.entries(stadCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxStad = topStads.length ? topStads[0][1] : 1;
  const compCounts = {};
  matches.forEach(m => { if (m.competition) compCounts[m.competition] = (compCounts[m.competition] || 0) + 1; });
  const topComps = Object.entries(compCounts).sort((a, b) => b[1] - a[1]).slice(0, 3);

  let stadHtml = topStads.length ? topStads.map(([name, c]) => `
    <div>
      <div class="flex justify-between text-xs font-semibold mb-1">
        <span>🏟️ ${esc(name)}</span><span class="text-muted">${c}x</span>
      </div>
      <div class="stat-track"><div class="stat-home" style="width:${(c / maxStad) * 100}%"></div></div>
    </div>
  `).join('') : '';
  stadHtml += topComps.length ? '<div class="pt-2 border-t border-[var(--border-card)] space-y-1">' + topComps.map(([name, c]) =>
    `<div class="flex justify-between text-xs"><span class="text-muted">🏆 ${esc(name)}</span><span class="font-semibold">${c} match${c > 1 ? 's' : ''}</span></div>`
  ).join('') + '</div>' : '';
  document.getElementById('topStadiumsList').innerHTML = stadHtml || '<p class="text-xs text-muted">Aucune donnée.</p>';

  const best = [...matches].filter(m => m.rating).sort((a, b) => {
    const diff = num(b.rating) - num(a.rating);
    if (diff !== 0) return diff;
    return (num(b.homeScore) + num(b.awayScore)) - (num(a.homeScore) + num(a.awayScore));
  })[0];
  document.getElementById('bestMatchCard').innerHTML = best ? `
    <div class="text-center">
      <div class="text-lg font-black">${esc(best.homeName)} ${esc(best.homeScore)} - ${esc(best.awayScore)} ${esc(best.awayName)}</div>
      <div class="text-[11px] text-muted mt-1">${esc(best.competition || '')} • ${fmtDate(best.date)}</div>
      <div class="text-accent text-sm font-extrabold mt-1">⭐ ${esc(best.rating)}/10</div>
    </div>
  ` : '<p class="text-xs text-muted">Ajoute une note à tes matchs pour voir le meilleur.</p>';
}

/* ============================================================
   MES STATISTIQUES
   ============================================================ */
function renderStats() {
  const total = matches.length;
  const totalGoals = matches.reduce((s, m) => s + num(m.homeScore) + num(m.awayScore), 0);
  const rated = matches.filter(m => m.rating);
  const avgRating = rated.length ? (rated.reduce((s, m) => s + num(m.rating), 0) / rated.length).toFixed(1) : '—';
  const stadiums = new Set(matches.map(m => m.stadium).filter(Boolean)).size;
  const seasons = new Set(matches.map(m => (m.date || '').slice(0, 4)).filter(Boolean)).size;

  document.getElementById('statsKpiGrid').innerHTML = [
    { label: 'Matchs vécus', val: total, icon: '⚽' },
    { label: 'Buts vus', val: totalGoals, icon: '🥅' },
    { label: 'Buts / match (moy.)', val: total ? (totalGoals / total).toFixed(1) : '0', icon: '📊' },
    { label: 'Note moyenne', val: avgRating, icon: '⭐' },
  ].map(k => `
    <div class="ui-card p-4 sm:p-5 flex items-center gap-3">
      <div class="w-11 h-11 rounded-xl bg-accent-soft flex items-center justify-center text-2xl shrink-0">${k.icon}</div>
      <div>
        <div class="text-2xl sm:text-3xl font-black leading-none">${k.val}</div>
        <div class="text-[11px] text-muted mt-1 font-semibold">${k.label}</div>
      </div>
    </div>
  `).join('');

  const barChart = (elId, entries, labelFn) => {
    const el = document.getElementById(elId);
    if (!entries.length) { el.innerHTML = '<p class="text-xs text-muted">Aucune donnée.</p>'; return; }
    const max = entries[0][1];
    el.innerHTML = entries.map(([k, v]) => `
      <div>
        <div class="flex justify-between text-xs font-semibold mb-1">
          <span class="truncate pr-2">${labelFn ? labelFn(k) : esc(k)}</span><span class="text-muted shrink-0">${v}</span>
        </div>
        <div class="hbar"><div style="width:${Math.max(4, (v / max) * 100)}%"></div></div>
      </div>
    `).join('');
  };

  const byYear = {};
  matches.forEach(m => { const y = (m.date || '').slice(0, 4); if (y) byYear[y] = (byYear[y] || 0) + 1; });
  barChart('statsByYear', Object.entries(byYear).sort(), y => 'Saison ' + y);

  const byComp = {};
  matches.forEach(m => { const c = m.competition || 'Match amical'; byComp[c] = (byComp[c] || 0) + 1; });
  barChart('statsByComp', Object.entries(byComp).sort((a, b) => b[1] - a[1]).slice(0, 8));

  const byStad = {};
  matches.forEach(m => { if (m.stadium) byStad[m.stadium] = (byStad[m.stadium] || 0) + 1; });
  barChart('statsByStadium', Object.entries(byStad).sort((a, b) => b[1] - a[1]).slice(0, 8));

  const byRating = {};
  rated.forEach(m => { const r = Math.round(num(m.rating)); byRating[r] = (byRating[r] || 0) + 1; });
  barChart('statsByRating', Object.entries(byRating).sort((a, b) => parseInt(a[0]) - parseInt(b[0])), r => '⭐ ' + r + '/10');

  const recent = matches.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  document.getElementById('statsRecent').innerHTML = recent.length ? recent.map(m => `
    <div class="flex items-center justify-between gap-2 text-xs border-b border-[var(--border-card)] pb-2 last:border-0">
      <div class="min-w-0">
        <span class="font-bold">${esc(m.homeName)} ${esc(m.homeScore)} - ${esc(m.awayScore)} ${esc(m.awayName)}</span>
        <span class="text-muted block text-[10px]">${esc(m.competition || '')} • ${fmtDate(m.date)}</span>
      </div>
      ${m.rating ? `<span class="text-accent font-extrabold shrink-0">⭐ ${esc(m.rating)}/10</span>` : ''}
    </div>
  `).join('') : '<p class="text-xs text-muted">Aucun match enregistré.</p>';
}

/* ============================================================
   LISTE DES MATCHS
   ============================================================ */
function renderMatchesList() {
  populateFilters();
  const grid = document.getElementById('matchesGrid');
  const q = document.getElementById('searchInput').value.toLowerCase().trim();
  const fc = document.getElementById('filterCompetition').value;
  const ft = document.getElementById('filterTeam').value;
  const fs = document.getElementById('filterStadium').value;

  const filtered = matches.filter(m => {
    if (fc && m.competition !== fc) return false;
    if (ft && m.homeName !== ft && m.awayName !== ft) return false;
    if (fs && m.stadium !== fs) return false;
    if (q) {
      const hay = [m.homeName, m.awayName, m.stadium, m.competition, m.referee, m.homeCoach, m.awayCoach, m.homeLineup, m.awayLineup, m.notes].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  document.getElementById('filteredCount').textContent = filtered.length;

  grid.innerHTML = filtered.length ? filtered.map(m => `
    <div class="ui-card p-4 flex flex-col gap-3 cursor-pointer hover:border-[var(--accent)] transition" onclick="openSheet('${m.id}')">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-bold text-accent uppercase tracking-wider">${esc(m.competition || 'Match amical')}</span>
        ${m.rating ? `<span class="text-[10px] font-extrabold text-accent">⭐ ${esc(m.rating)}/10</span>` : ''}
      </div>
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-3 h-3 rounded-full shrink-0" style="background:${m.homeColor || '#60df70'}"></span>
          <span class="text-sm font-bold truncate">${esc(m.homeName)}</span>
        </div>
        <span class="text-lg font-black shrink-0">${esc(m.homeScore)} - ${esc(m.awayScore)}</span>
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-sm font-bold truncate">${esc(m.awayName)}</span>
          <span class="w-3 h-3 rounded-full shrink-0" style="background:${m.awayColor || '#64748b'}"></span>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted">
        ${m.date ? `<span>📅 ${fmtDate(m.date)}</span>` : ''}
        ${m.stadium ? `<span>🏟️ ${esc(m.stadium)}</span>` : ''}
        ${m.referee ? `<span>🟨 ${esc(m.referee)}</span>` : ''}
      </div>
      <div class="flex gap-2 mt-auto">
        <button onclick="event.stopPropagation();openSheet('${m.id}')" class="flex-1 px-2 py-1.5 rounded-lg text-[11px] font-bold bg-accent-soft text-accent border border-[var(--accent)]/30 hover:opacity-80 transition">📄 Fiche A4</button>
        <button onclick="event.stopPropagation();openForm('${m.id}')" class="flex-1 px-2 py-1.5 rounded-lg text-[11px] font-bold border border-[var(--border-card)] hover:border-[var(--accent)] transition">✏️ Modifier</button>
      </div>
    </div>
  `).join('') : '<div class="col-span-full ui-card p-8 text-center text-muted text-sm">Aucun match trouvé. <button onclick="openForm(null)" class="text-accent font-bold underline">Ajouter un match</button> ou <label class="text-accent font-bold underline cursor-pointer">importer un Excel<input id="importExcelInput2" type="file" accept=".xlsx,.xls,.csv" class="hidden"></label></div>';
}

function populateFilters() {
  const comps = [...new Set(matches.map(m => m.competition).filter(Boolean))].sort();
  const teams = [...new Set(matches.flatMap(m => [m.homeName, m.awayName]).filter(Boolean))].sort();
  const stads = [...new Set(matches.map(m => m.stadium).filter(Boolean))].sort();
  const fill = (id, items, current) => {
    const el = document.getElementById(id);
    el.innerHTML = '<option value="">Toutes</option>' + items.map(i => `<option value="${esc(i)}" ${i === current ? 'selected' : ''}>${esc(i)}</option>`).join('');
  };
  fill('filterCompetition', comps, document.getElementById('filterCompetition').value);
  fill('filterTeam', teams, document.getElementById('filterTeam').value);
  fill('filterStadium', stads, document.getElementById('filterStadium').value);
}

/* ============================================================
   IMPORT EXCEL (BATCH)
   ============================================================ */
const EXCEL_MAP = {
  date: ['date', 'jour'], time: ['heure', 'horaire'], competition: ['competition', 'compétition', 'competition'],
  round: ['journee', 'journée', 'phase', 'round'], referee: ['arbitre', 'referee'],
  homeName: ['equipe domicile', 'équipe domicile', 'domicile', 'home', 'home team', 'equipe 1'],
  homeScore: ['score domicile', 'score dom', 'home score', 'but domicile'], homeHt: ['mt domicile', 'mi-temps domicile', 'ht home'],
  homeCoach: ['entraineur domicile', 'coach domicile', 'coach home', 'entraineur 1'],
  awayName: ['equipe exterieur', 'équipe extérieur', 'exterieur', 'extérieur', 'away', 'away team', 'equipe 2'],
  awayScore: ['score exterieur', 'score ext', 'away score', 'but exterieur'], awayHt: ['mt exterieur', 'mi-temps exterieur', 'ht away'],
  awayCoach: ['entraineur exterieur', 'coach exterieur', 'coach away', 'entraineur 2'],
  stadium: ['stade', 'stadium'], city: ['ville', 'city'], attendance: ['affluence', 'spectateurs'],
  stand: ['tribune', 'stand'], seat: ['place', 'siège', 'siege'], ticketPrice: ['billet', 'prix billet', 'prix', 'ticket'],
  homeLineup: ['compo domicile', 'composition domicile', 'lineup home', 'titulaires domicile'],
  awayLineup: ['compo exterieur', 'composition exterieur', 'lineup away', 'titulaires exterieur'],
  homeSubs: ['remplacants domicile', 'subs home'], awaySubs: ['remplacants exterieur', 'subs away'],
  rating: ['note', 'rating'], notes: ['notes', 'commentaire'],
  statPossHome: ['possession dom', 'poss dom'], statPossAway: ['possession ext', 'poss ext'],
  statShotsHome: ['tirs dom', 'shots home'], statShotsAway: ['tirs ext', 'shots away'],
  statSotHome: ['tirs cadres dom', 'sot home'], statSotAway: ['tirs cadres ext', 'sot away'],
  statCornersHome: ['corners dom'], statCornersAway: ['corners ext'],
  statFoulsHome: ['fautes dom'], statFoulsAway: ['fautes ext'],
  statOffsidesHome: ['hors-jeux dom'], statOffsidesAway: ['hors-jeux ext'],
};

function importExcelFile(file) {
  if (typeof XLSX === 'undefined') { alert('Librairie Excel non chargée (connexion requise).'); return; }
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!rows.length) { alert('Aucune ligne trouvée dans le fichier.'); return; }
      const headers = Object.keys(rows[0]);
      const norm = h => (h || '').toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      const colFor = (field) => headers.find(h => EXCEL_MAP[field].map(normalizeStr).includes(norm(h)));
      let count = 0;
      rows.forEach(r => {
        const home = (colFor('homeName') && String(r[colFor('homeName')]).trim());
        const away = (colFor('awayName') && String(r[colFor('awayName')]).trim());
        if (!home && !away) return;
        const g = f => { const c = colFor(f); return c ? String(r[c]).trim() : ''; };
        const lineupJoin = f => { const c = colFor(f); return c ? String(r[c]).replace(/[,;]/g, '\n').trim() : ''; };
        const m = {
          id: uid(),
          date: g('date'), time: g('time'), competition: g('competition'), round: g('round'),
          referee: g('referee'),
          homeName: home || 'Domicile', homeScore: g('homeScore') || '0', homeHt: g('homeHt') || '0',
          homeCoach: g('homeCoach'), homeColor: '#60df70',
          awayName: away || 'Extérieur', awayScore: g('awayScore') || '0', awayHt: g('awayHt') || '0',
          awayCoach: g('awayCoach'), awayColor: '#64748b',
          stadium: g('stadium'), city: g('city'), attendance: g('attendance'),
          stand: g('stand'), seat: g('seat'), ticketPrice: g('ticketPrice'),
          homeLineup: lineupJoin('homeLineup'), awayLineup: lineupJoin('awayLineup'),
          homeSubs: lineupJoin('homeSubs'), awaySubs: lineupJoin('awaySubs'),
          events: [],
          statPossHome: g('statPossHome') || '50', statPossAway: g('statPossAway') || '50',
          statShotsHome: g('statShotsHome') || '0', statShotsAway: g('statShotsAway') || '0',
          statSotHome: g('statSotHome') || '0', statSotAway: g('statSotAway') || '0',
          statCornersHome: g('statCornersHome') || '0', statCornersAway: g('statCornersAway') || '0',
          statFoulsHome: g('statFoulsHome') || '0', statFoulsAway: g('statFoulsAway') || '0',
          statOffsidesHome: g('statOffsidesHome') || '0', statOffsidesAway: g('statOffsidesAway') || '0',
          rating: g('rating'), notes: g('notes'),
        };
        // Auto-complétion depuis la base de référence
        autoCompleteMatch(m);
        matches.push(m);
        count++;
      });
      saveMatches();
      if (count) currentSheetId = matches[matches.length - 1].id;
      alert(count + ' match(s) importé(s) et auto-complétés.');
      renderDashboard(); renderMatchesList(); renderSheetView(); renderStats();
    } catch (err) {
      alert('Erreur de lecture du fichier : ' + err.message);
    }
  };
  reader.readAsArrayBuffer(file);
}

/* ============================================================
   AUTO-COMPLÉTION (base de référence + sources officielles)
   ============================================================ */
function autoCompleteMatch(m) {
  const home = findTeam(m.homeName);
  const away = findTeam(m.awayName);
  if (home) {
    m.homeColor = home.color;
    m.homeCoach = m.homeCoach || home.coach;
    if (!m.stadium) { m.stadium = home.stadium; m.city = m.city || home.city; }
    m._homeSource = home.site;
  }
  if (away) {
    m.awayColor = away.color;
    m.awayCoach = m.awayCoach || away.coach;
    m._awaySource = away.site;
  }
  if (!m.competition && home && away) {
    const l1 = REFERENCE.teams.slice(0, 18);
    if (l1.includes(home) && l1.includes(away)) m.competition = 'Ligue 1';
  }
  return { home, away };
}

/* ============================================================
   RECHERCHE DE MATCHS RÉELS — API TheSportsDB (clé publique 123, CORS *)
   Couverture : toutes les grandes compétitions nationales (Europe,
   Amériques, Asie, Afrique, Océanie), compétitions continentales
   (UCL, UEL, Copa Libertadores, AFC Champions...) et mondiales (CDM, Euro...).
   + si une date est saisie : eventsday = TOUS les matchs du jour, monde entier.
   L'app propose les matchs qui collent ; l'utilisateur choisit.
   ============================================================ */
const TSDB = 'https://www.thesportsdb.com/api/v1/json/123/';

/* football-data.org : source historique (clé API gratuite, à renseigner dans le formulaire) */
/* openfootball (GitHub raw, CORS *) : source HISTORIQUE keyless — CdM 1930+, Euro 1960+, C1 2011+, ... */
const OF_RAW = 'https://raw.githubusercontent.com/openfootball/';
const OF_GHAPI = 'https://api.github.com/repos/openfootball/';
const OF_SOURCES = [
  { key: 'ucl',    label: 'Ligue des Champions', tsdbId: '4480', repo: 'champions-league', file: 'cl.txt',     kind: 'season' },
  { key: 'wc',     label: 'Coupe du Monde FIFA', tsdbId: '4429', repo: 'worldcup',        file: 'cup.txt',    kind: 'year' },
  { key: 'euro',   label: 'UEFA Euro',           tsdbId: '',      repo: 'euro',            file: 'euro.txt',   kind: 'year' },
  { key: 'copa',   label: 'Copa América',        tsdbId: '',      repo: 'copa-america',    file: 'cup.txt',    kind: 'year' },
  { key: 'bundes', label: 'Bundesliga',          tsdbId: '4331', repo: 'deutschland',     file: '1-bundesliga.txt', kind: 'season' },
  { key: 'laliga', label: 'La Liga',             tsdbId: '4335', repo: 'espana',          file: 'laliga.txt',  kind: 'season' },
  { key: 'seriea', label: 'Serie A',             tsdbId: '4332', repo: 'italy',           file: 'seriea.txt',  kind: 'season' },
  { key: 'epl',    label: 'Premier League',      tsdbId: '4328', repo: 'england',         file: 'england.txt', kind: 'season' },
];
const OF_MONTHS = { Jan:'01',Feb:'02',Mar:'03',Apr:'04',May:'05',Jun:'06',Jul:'07',Aug:'08',Sep:'09',Oct:'10',Nov:'11',Dec:'12' };
const _ofFolderCache = {};
const _ofRootCache = {};
async function ofFolder(src, year) {
  if (src.kind === 'season') return year + '-' + String(year + 1).slice(2);
  if (!_ofRootCache[src.repo]) {
    _ofRootCache[src.repo] = fetch(OF_GHAPI + src.repo + '/contents/')
      .then(r => r.ok ? r.json() : []).catch(() => []);
  }
  const list = await _ofRootCache[src.repo];
  const hit = (list || []).find(e => e.name && e.name.startsWith(String(year)));
  return hit ? hit.name : String(year);
}
function parseOFText(txt, src, year) {
  const evs = [];
  let curDate = null;
  const lines = txt.split(/\r?\n/);
  lines.forEach((ln, i) => {
    const dm = ln.match(/^\s*\w{3}\s+(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})|(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))\s+(\d{4})\s*$/);
    if (dm) {
      const mon = dm[1] || dm[4], day = dm[2] || dm[3];
      curDate = dm[5] + '-' + OF_MONTHS[mon] + '-' + day.padStart(2, '0');
      return;
    }
    const mm = ln.match(/^\s+(\d{2}:\d{2})\s+(.+?)\s+v\s+(.+?)\s+(\d+)-(\d+)(?:\s+\((\d+)-(\d+)\))?\s*$/);
    if (mm && curDate) {
      const clean = t => t.replace(/\s*\([A-Z]{2,3}\)\s*$/, '').trim();
      evs.push({
        idEvent: 'of-' + src.key + '-' + year + '-' + i,
        _source: 'of',
        strEvent: clean(mm[2]) + ' vs ' + clean(mm[3]),
        dateEvent: curDate, strTime: mm[1],
        strHomeTeam: clean(mm[2]), strAwayTeam: clean(mm[3]),
        intHomeScore: parseInt(mm[4], 10), intAwayScore: parseInt(mm[5], 10),
        htHome: mm[6] !== undefined ? parseInt(mm[6], 10) : null,
        htAway: mm[7] !== undefined ? parseInt(mm[7], 10) : null,
        strVenue: '', strLeague: src.label, intRound: null,
        idLeague: src.tsdbId || src.key,
        _league: { id: src.tsdbId || src.key, label: src.label },
        _season: String(year),
      });
    }
  });
  return evs;
}
async function fetchOF(src, year) {
  const folder = await ofFolder(src, year);
  const url = OF_RAW + src.repo + '/master/' + folder + '/' + src.file;
  const res = await fetch(url);
  if (!res.ok) return [];
  const txt = await res.text();
  return parseOFText(txt, src, year);
}


/* SofaScore API (keyless, CORS *) : résultats récents riches + détails (compos, stats, incidents, xG) */
const SS_API = 'https://api.sofascore.com/api/v1/';
const SS_HEADERS = { 'Accept': 'application/json' };
/* id tournoi SofaScore -> id ligue TheSportsDB (filtre compétition) : 7 = UEFA Champions League */
const SS_TOURNAMENT_TO_TSDB = { '7': '4480' };
/* Repli CORS : si l'appel direct à api.sofascore.com est bloqué par le navigateur
   (CORS) ou le réseau, on retry via un proxy CORS public. Les requêtes transitent
   alors par ce tiers — à éviter si tu préfères, dis-le-moi et on supprimera. */
const SS_PROXIES = [
  u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  u => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
];
async function ssGet(path) {
  const url = SS_API + path;
  try {
    const res = await fetch(url, { headers: SS_HEADERS });
    if (res.ok) return res.json();
    dbg('SofaScore HTTP ' + res.status + ' sur ' + path);
    throw new Error('HTTP ' + res.status);
  } catch (e) { dbg('SofaScore direct KO (' + path + ') : ' + (e && e.message || e)); }
  for (const px of SS_PROXIES) {
    try {
      const res = await fetch(px(url));
      if (!res.ok) { dbg('SofaScore proxy HTTP ' + res.status + ' sur ' + path); continue; }
      return JSON.parse(await res.text());
    } catch (e) { dbg('SofaScore proxy KO (' + path + ') : ' + (e && e.message || e)); }
  }
  throw new Error('SofaScore inaccessible: ' + path);
}
function ssEventToEv(e) {
  const ts = e.startTimestamp ? new Date(e.startTimestamp * 1000) : null;
  return {
    idEvent: 'ss-' + e.id,
    _source: 'ss',
    strEvent: (e.homeTeam && e.homeTeam.name) + ' vs ' + (e.awayTeam && e.awayTeam.name),
    dateEvent: ts ? ts.toISOString().slice(0, 10) : '',
    strTime: ts ? ts.toISOString().slice(11, 16) : '',
    strHomeTeam: e.homeTeam && e.homeTeam.name,
    strAwayTeam: e.awayTeam && e.awayTeam.name,
    intHomeScore: e.homeScore && e.homeScore.current !== undefined ? e.homeScore.current : null,
    intAwayScore: e.awayScore && e.awayScore.current !== undefined ? e.awayScore.current : null,
    htHome: e.homeScore && e.homeScore.period1 !== undefined ? e.homeScore.period1 : null,
    htAway: e.awayScore && e.awayScore.period1 !== undefined ? e.awayScore.period1 : null,
    strVenue: '', strLeague: e.tournament ? e.tournament.name : '',
    intRound: e.roundInfo && e.roundInfo.round ? e.roundInfo.round : null,
    idLeague: e.tournament && e.tournament.uniqueTournament ? e.tournament.uniqueTournament.id : '',
    _league: { id: e.tournament && e.tournament.uniqueTournament ? String(e.tournament.uniqueTournament.id) : '', label: e.tournament ? e.tournament.name : '' },
    _season: ts ? tsdbSeason(ts.toISOString().slice(0, 10)) : '',
    _ssId: e.id,
  };
}
async function ssSearch(q, refDate) {
  if (!q) return [];
  const s = await ssGet('search/all?q=' + encodeURIComponent(q));
  const teams = ((s.results || []).filter(r => r.entityType === 'team' || r.type === 'team').map(r => r.entity || r).filter(t => t.id && t.name));
  const uniq = [];
  teams.forEach(t => { if (!uniq.find(u => u.id === t.id)) uniq.push(t); });
  const out = [];
  const fromTs = refDate ? new Date(refDate + 'T00:00:00').getTime() / 1000 : null;
  for (const t of uniq.slice(0, 3)) {
    for (let page = 0; page < 2; page++) {
      const d = await ssGet('team/' + t.id + '/events/last/' + page);
      (d.events || []).forEach(e => {
        if (fromTs && e.startTimestamp < fromTs - 4 * 86400) return;
        if (fromTs && e.startTimestamp > fromTs + 4 * 86400) return;
        out.push(ssEventToEv(e));
      });
    }
  }
  return out;
}
const SS_TOURNAMENT_QUERIES = {
  'Ligue des Champions': 'UEFA Champions League', 'Ligue Europa': 'UEFA Europa League',
  'Ligue 1': 'Ligue 1', 'Premier League': 'Premier League', 'La Liga': 'La Liga',
  'Serie A': 'Serie A', 'Bundesliga': 'Bundesliga', 'Coupe du Monde FIFA': 'FIFA World Cup',
  'UEFA Euro': 'UEFA Euro', 'Copa América': 'Copa America',
};
async function ssTournamentSearch(label, year, q) {
  const tq = SS_TOURNAMENT_QUERIES[label] || label;
  const s = await ssGet('search/all?q=' + encodeURIComponent(q || tq));
  const items = (s.results || []).map(r => r.entity || r);
  // On ne retient QUE les entités tournoi : avec un nom d'équipe en q, un fallback
  // générique attraperait l'équipe, puis unique-tournament/<idEquipe>/seasons renverrait 404.
  const t = items.find(x => String(x.entityType || x.type || '').toLowerCase().includes('tournament') && x.id);
  if (!t) return [];
  const seasons = await ssGet('unique-tournament/' + t.id + '/seasons');
  const sea = (seasons.seasons || []).find(x => x.year === year);
  if (!sea) return [];
  const out = [];
  for (let p = 0; p < 5; p++) {
    const d = await ssGet('unique-tournament/' + t.id + '/season/' + sea.id + '/events/last/' + p);
    (d.events || []).forEach(e => out.push(ssEventToEv(e)));
    if (!d.events || d.events.length < 15) break;
  }
  return out;
}
async function ssFindEvent(home, away, date, leagueLabel) {
  const year = parseInt((date || '').slice(0, 4), 10);
  if (!year) return null;
  const nh = normalizeStr(home), na = normalizeStr(away);
  const targetTs = date ? new Date(date + 'T00:00:00').getTime() / 1000 : null;
  const deadline = Date.now() + 25000;

  // Requêtes « tournoi » candidates : nom anglais SofaScore d'abord, puis le label brut.
  // (chercher un nom d'équipe ici faisait échouer tout l'appel : fallback attrapaít l'équipe -> 404)
  const queries = [];
  const pushQ = s => { const v = (s || '').trim(); if (v && !queries.includes(v)) queries.push(v); };
  const label = leagueLabel || '';
  pushQ(SS_TOURNAMENT_QUERIES[label] || '');
  const low = normalizeStr(label);
  if (low.includes('champions league') || low.includes('ligue des champions')) pushQ('UEFA Champions League');
  if (low.includes('europa league') || low.includes('ligue europa')) pushQ('UEFA Europa League');
  if (low.includes('world cup') || low.includes('coupe du monde')) pushQ('FIFA World Cup');
  if (low.includes('euro')) pushQ('UEFA Euro');
  if (low.includes('copa america')) pushQ('Copa America');
  pushQ(label);
  if (!queries.length) { pushQ(home); pushQ(away); }

  for (const tq of queries) {
    if (Date.now() > deadline) { dbg('ssFindEvent: délai dépassé (' + tq + ')'); break; }
    try {
      const s = await ssGet('search/all?q=' + encodeURIComponent(tq));
      const items = (s.results || []).map(r => r.entity || r);
      const t = items.find(x => String(x.entityType || x.type || '').toLowerCase().includes('tournament') && x.id);
      if (!t) continue;
      const seasons = await ssGet('unique-tournament/' + t.id + '/seasons');
      // SofaScore nomme la saison par son année de début (2019-20 -> year 2019) :
      // on essaie year et year-1 (match de janvier 2020, etc.)
      const seas = (seasons.seasons || []).filter(x => x.year === year || x.year === year - 1);
      for (const sea of seas) {
        // events/last : pages du plus récent au plus ancien -> arrêt dès qu'on dépasse la date cible
        for (let p = 0; p < 30; p++) {
          if (Date.now() > deadline) { dbg('ssFindEvent: délai dépassé page ' + p); break; }
          let d;
          try { d = await ssGet('unique-tournament/' + t.id + '/season/' + sea.id + '/events/last/' + p); }
          catch (e) { break; }
          const evs = d.events || [];
          if (!evs.length) break;
          const hit = evs.find(e => {
            const h = normalizeStr(e.homeTeam && e.homeTeam.name), a = normalizeStr(e.awayTeam && e.awayTeam.name);
            const teamsOk = (h.includes(nh) || nh.includes(h)) && (a.includes(na) || na.includes(a));
            const dateOk = !targetTs || Math.abs((e.startTimestamp || 0) - targetTs) < 2 * 86400;
            return teamsOk && dateOk;
          });
          if (hit) return ssEventToEv(hit);
          const oldest = evs.reduce((m, e) => Math.min(m, e.startTimestamp || Infinity), Infinity);
          if (targetTs && oldest < targetTs - 2 * 86400) break;
          await new Promise(r => setTimeout(r, 120));
        }
      }
    } catch (e) { /* candidat suivant */ }
  }
  return null;
}
async function ssEnrich(ev, f, bilan) {
  const id = ev._ssId;
  const [lu, st, inc] = await Promise.allSettled([
    ssGet('event/' + id + '/lineups'),
    ssGet('event/' + id + '/statistics'),
    ssGet('event/' + id + '/incidents'),
  ]);
  if (lu.status === 'fulfilled' && lu.value) {
    const pick = side => ((lu.value[side] && lu.value[side].players) || [])
      .filter(p => p.player && p.player.name && (p.substitute === false || p.substitute === undefined))
      .map(p => (p.player.shirtNumber ? p.player.shirtNumber + ' ' : '') + p.player.name);
    const home = pick('home'), away = pick('away');
    if (home.length) f.elements['homeLineup'].value = home.join('\n');
    if (away.length) f.elements['awayLineup'].value = away.join('\n');
    if (home.length || away.length) bilan.compos = true;
  }
  if (st.status === 'fulfilled' && st.value) {
    const items = [];
    (st.value.statistics || []).forEach(p => (p.groups || []).forEach(g => (g.statisticsItems || []).forEach(i => items.push(i))));
    const get = k => { const it = items.find(i => i.key === k); return it ? { h: it.home, a: it.away } : null; };
    const set = (k, field) => { const v = get(k); if (v) { if (v.h !== undefined && v.h !== null) f.elements[field + 'Home'].value = String(v.h).replace('%', '').trim(); if (v.a !== undefined && v.a !== null) f.elements[field + 'Away'].value = String(v.a).replace('%', '').trim(); } };
    set('totalShots', 'statShots'); set('shotsOnGoal', 'statSot'); set('cornerKicks', 'statCorners'); set('fouls', 'statFouls'); set('offsides', 'statOffsides'); set('possession', 'statPoss');
    if (get('totalShots') || get('possession')) bilan.stats = true;
  }
  if (inc.status === 'fulfilled' && inc.value) {
    const evs = (inc.value.incidents || []).filter(i => i.time !== undefined && (i.incidentType === 'goal' || i.incidentType === 'card' || i.incidentType === 'substitution'))
      .map(i => ({
        minute: i.time,
        type: i.incidentType === 'goal' ? 'goal' : i.incidentType === 'card' ? (i.incidentClass === 'red' ? 'red' : 'yellow') : 'sub',
        player: (i.player && i.player.name) || '',
        team: i.isHome ? 'home' : 'away',
        detail: i.incidentClass === 'red' ? 'carton rouge' : i.incidentType === 'card' ? 'carton jaune' : (i.incidentType === 'goal' ? 'but' : 'changement'),
      }));
    if (evs.length) { renderEventsInputs(evs); bilan.timeline = true; }
  }
}

/* ============================================================
   ESPN (site.api.espn.com) — sans clé, CORS ouvert :
   compositions, stats, fil du match, stade / arbitre / affluence
   pour les matchs historiques openfootball.
   ============================================================ */
const ESPN_API = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const ESPN_LEAGUES = [
  { re: /champions league|ligue des champions/i, slug: 'uefa.champions' },
  { re: /europa league|ligue europa/i, slug: 'uefa.europa' },
  { re: /world cup|coupe du monde/i, slug: 'fifa.world' },
  { re: /copa america|copa américa/i, slug: 'conmebol.america' },
  { re: /euro/i, slug: 'uefa.euro' },
  { re: /bundesliga/i, slug: 'ger.1' },
  { re: /la liga/i, slug: 'esp.1' },
  { re: /serie a/i, slug: 'ita.1' },
  { re: /premier league/i, slug: 'eng.1' },
  { re: /ligue 1/i, slug: 'fra.1' },
  { re: /eredivisie/i, slug: 'ned.1' },
  { re: /primeira liga/i, slug: 'por.1' },
  { re: /mls/i, slug: 'usa.1' },
  { re: /nations/i, slug: 'uefa.nations' },
  { re: /amicaux|amical|friendl/i, slug: 'fifa.friendly' },
  { re: /intertoto/i, slug: 'uefa.intertoto' },
  { re: /coupe de la ligue/i, slug: 'fra.coupe_de_la_ligue' },
];
function espnSlug(label) {
  const l = label || '';
  const hit = ESPN_LEAGUES.find(x => x.re.test(l));
  return hit ? hit.slug : '';
}
async function espnGet(path) {
  const url = ESPN_API + path;
  try {
    return await fetchJsonTimeout(url, 10000);
  } catch (e) { dbg('ESPN direct KO (' + path + ') : ' + (e && e.message || e)); }
  for (const px of SS_PROXIES) {
    try {
      const txt = await fetchTextTimeout(px(url), 12000);
      return JSON.parse(txt);
    } catch (e) { dbg('ESPN proxy KO (' + path + ') : ' + (e && e.message || e)); }
  }
  throw new Error('ESPN inaccessible: ' + path);
}
function sameTeamName(a, b) {
  const na = normalizeStr(a), nb = normalizeStr(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  try {
    const ta = findTeam(a), tb = findTeam(b);
    if (ta && tb && ta === tb) return true;
  } catch (e) {}
  return false;
}
async function espnFindEvent(home, away, date, leagueLabel) {
  const slug = espnSlug(leagueLabel);
  if (!slug || !date) return null;
  const base = new Date(date + 'T00:00:00');
  if (isNaN(base.getTime())) return null;
  // Les dates openfootball peuvent décaler d'un jour par rapport à l'UTC d'ESPN
  const days = [-1, 0, 1].map(k => new Date(base.getTime() + k * 86400000).toISOString().slice(0, 10).replace(/-/g, ''));
  for (const d of days) {
    let j;
    try { j = await espnGet(slug + '/scoreboard?dates=' + d); }
    catch (e) { dbg('ESPN scoreboard ' + d + ' KO : ' + (e && e.message || e)); continue; }
    for (const e of (j.events || [])) {
      const comp = (e.competitions || [])[0] || {};
      const cs = comp.competitors || [];
      const hc = cs.find(c => c.homeAway === 'home') || cs[0];
      const ac = cs.find(c => c.homeAway === 'away') || cs[1];
      if (!hc || !ac) continue;
      const hn = (hc.team && (hc.team.displayName || hc.team.name)) || '';
      const an = (ac.team && (ac.team.displayName || ac.team.name)) || '';
      if (sameTeamName(hn, home) && sameTeamName(an, away)) {
        const cv = comp.venue || {};
        return { id: e.id, date: e.date, slug: slug, homeId: (hc.team && hc.team.id), awayId: (ac.team && ac.team.id), homeName: hn, awayName: an,
          venue: cv.fullName || cv.name || '', city: (cv.address && cv.address.city) || '', attendance: comp.attendance || null };
      }
    }
  }
  return null;
}
async function espnEnrich(found, f, bilan, ev) {
  const sum = await espnGet(found.slug + '/summary?event=' + encodeURIComponent(found.id));
  const g = (el, v) => { if (el && v !== undefined && v !== null && v !== '') el.value = v; };
  // --- Stade, ville, affluence, arbitre ---
  const gi = sum.gameInfo || {};
  if (gi.venue) {
    const v = gi.venue;
    g(f.elements['stadium'], v.fullName || v.name || '');
    const city = v.address && (v.address.city || v.address.summary);
    if (city) g(f.elements['city'], city);
  }
  if (gi.attendance) g(f.elements['attendance'], String(gi.attendance).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
  const hc0 = ((sum.header && sum.header.competitions) || [])[0] || {};
  if (!f.elements['stadium'].value && found.venue) g(f.elements['stadium'], found.venue);
  if (!f.elements['city'].value && found.city) g(f.elements['city'], found.city);
  if (!f.elements['attendance'].value && found.attendance) g(f.elements['attendance'], String(found.attendance).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
  const offs = gi.officials || hc0.officials || [];
  const ref = offs.find(o => /referee|arbitre/i.test(String(((o.position && (o.position.name || o.position.displayName || o.position.text)) || '') + ' ' + ((o.position && o.position.abbreviation) || '')))) || offs[0];
  if (ref) g(f.elements['referee'], ref.displayName || ref.fullName || (ref.athlete && ref.athlete.displayName) || '');
  if (f.elements['stadium'].value || f.elements['referee'].value) bilan.details = true;
  // --- Compositions + formations ---
  const names = {};
  const sides = {};
  (sum.rosters || []).forEach(r => {
    const rn = (r.team && (r.team.displayName || r.team.name)) || '';
    const side = r.homeAway === 'away' ? 'away' : r.homeAway === 'home' ? 'home' : (sameTeamName(rn, ev.strAwayTeam) ? 'away' : 'home');
    sides[side] = r;
    (r.roster || []).forEach(p => { const a = p.athlete || {}; if (a.id && a.displayName) names[String(a.id)] = a.displayName; });
  });
  let nPlayers = 0;
  ['home', 'away'].forEach(side => {
    const r = sides[side];
    if (!r) return;
    const list = (r.roster || []).map(p => {
      const a = p.athlete || {};
      return { nm: a.displayName || a.fullName || a.shortName || '', jn: p.jersey || a.jersey || '', starter: p.starter === true };
    }).filter(p => p.nm);
    const xi = list.filter(p => p.starter);
    const subs = list.filter(p => !p.starter);
    if (xi.length) { f.elements[side + 'Lineup'].value = xi.map(p => (p.jn ? p.jn + ' ' : '') + p.nm).join('\n'); nPlayers += xi.length; }
    if (subs.length) f.elements[side + 'Subs'].value = subs.map(p => (p.jn ? p.jn + ' ' : '') + p.nm).join('\n');
    if (r.formation) {
      const sel = f.querySelector('[data-lineup-select="' + side + '"]');
      if (sel && Array.from(sel.options).some(o => o.value === r.formation)) sel.value = r.formation;
    }
  });
  if (nPlayers) bilan.compos = true;
  // --- Statistiques ---
  const STAT = { totalShots: 'statShots', shotsOnTarget: 'statSot', possessionPct: 'statPoss', wonCorners: 'statCorners', foulsCommitted: 'statFouls', offsides: 'statOffsides' };
  let nStats = 0;
  ((sum.boxscore && sum.boxscore.teams) || []).forEach((t, i) => {
    const tid = t.team && String(t.team.id);
    const side = (tid && String(tid) === String(found.awayId)) ? 'away' : (tid && String(tid) === String(found.homeId)) ? 'home' : (i === 0 ? 'home' : 'away');
    (t.statistics || []).forEach(s => {
      const key = STAT[s.name];
      if (!key) return;
      const v = String(s.displayValue === undefined ? '' : s.displayValue).replace('%', '').trim();
      if (!v || !/^-?\d+(\.\d+)?$/.test(v)) return;
      const el = f.elements[key + (side === 'away' ? 'Away' : 'Home')];
      if (el) { el.value = v; nStats++; }
    });
  });
  if (nStats) bilan.stats = true;
  // --- Fil du match ---
  const evs = [];
  (sum.keyEvents || []).forEach(k => {
    const t = String((k.type && k.type.text) || '').toLowerCase();
    let type = '';
    if (/goal|but/.test(t)) type = 'goal';
    else if (/yellow|jaune/.test(t)) type = 'yellow';
    else if (/red|rouge/.test(t)) type = 'red';
    else if (/substitut|substitution|replacement/.test(t)) type = 'sub';
    else if (/penalt/.test(t)) type = 'pen';
    if (!type) return;
    const minute = String((k.clock && k.clock.displayValue) || '').replace(/[^0-9+]/g, '');
    const parts = k.participants || [];
    const player = parts.map(p => names[String(p.athlete && p.athlete.id)]).filter(Boolean).join(' / ');
    const side = String(k.team && k.team.id) === String(found.awayId) ? 'away' : 'home';
    evs.push({ minute: minute, type: type, player: player, team: side, detail: k.text ? String(k.text).slice(0, 160) : '' });
  });
  if (evs.length) { renderEventsInputs(evs); bilan.timeline = true; }
}

/* ---- Compétitions couvertes uniquement par ESPN ---- */
const ESPN_COMPETITIONS = [
  { slug: 'uefa.nations', label: 'Ligue des nations' },
  { slug: 'fifa.friendly', label: 'Matchs amicaux' },
  { slug: 'uefa.intertoto', label: 'Coupe Intertoto', lastSeason: 2008 },
  { slug: 'fra.coupe_de_la_ligue', label: 'Coupe de la Ligue', lastSeason: 2020 },
];
const ESPN_SLUG_LABELS = {
  'fra.1': 'Ligue 1', 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga',
  'ned.1': 'Eredivisie', 'por.1': 'Liga Portugal', 'tur.1': 'Süper Lig', 'bel.1': 'Pro League',
  'sco.1': 'Scottish Premiership', 'gre.1': 'Super League Grèce', 'den.1': 'Superliga danoise',
  'swe.1': 'Allsvenskan', 'ukr.1': 'Premier League ukrainienne', 'rus.1': 'Premier League russe',
  'usa.1': 'MLS', 'mex.1': 'Liga MX', 'bra.1': 'Brasileirão', 'arg.1': 'Liga Profesional',
  'uefa.champions': 'Ligue des Champions', 'uefa.europa': 'Ligue Europa', 'fifa.world': 'Coupe du monde',
  'uefa.euro': 'Euro', 'conmebol.america': 'Copa América', 'eng.fa': 'FA Cup', 'esp.copa_del_rey': 'Copa del Rey',
};
function espnCompLabel(slug) {
  const c = ESPN_COMPETITIONS.find(x => x.slug === slug);
  if (c) return c.label;
  return ESPN_SLUG_LABELS[slug] || slug;
}
/* Correspondance compétition TheSportsDB -> slug ESPN (couverture complémentaire) */
const ESPN_TSDB_SLUGS = {
  '4328': 'eng.1', '4331': 'ger.1', '4332': 'ita.1', '4334': 'fra.1', '4335': 'esp.1',
  '4337': 'ned.1', '4344': 'por.1', '4346': 'usa.1', '4350': 'mex.1', '4351': 'bra.1',
  '4480': 'uefa.champions', '4481': 'uefa.europa', '4429': 'fifa.world',
  '4330': 'sco.1', '4336': 'gre.1', '4338': 'bel.1', '4339': 'tur.1', '4340': 'den.1',
  '4347': 'swe.1', '4354': 'ukr.1', '4355': 'rus.1', '4482': 'eng.fa', '4483': 'esp.copa_del_rey',
};
/* Découpage de la saison en mois : la requête annuelle d'ESPN ne renvoie qu'une partie des matchs,
   le découpage mensuel garantit la liste complète (1 requête par mois, mises en cache). */
function espnMonthsFor(slug, year) {
  const pad = n => (n < 10 ? '0' + n : String(n));
  const months = [];
  if (slug === 'fifa.friendly') {
    for (let k = 1; k <= 12; k++) months.push(String(year) + pad(k));
  } else {
    for (let k = 7; k <= 12; k++) months.push(String(year) + pad(k));
    for (let k = 1; k <= 6; k++) months.push(String(year + 1) + pad(k));
  }
  return months;
}
/* ESPN donne l'heure en UTC : on la ramène en heure locale de l'appareil */
function espnLocalTime(iso) {
  const s = String(iso || '');
  const d = new Date(s);
  if (!s || isNaN(d.getTime())) return s.slice(11, 16);
  const pad = n => (n < 10 ? '0' + n : String(n));
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function espnMapEvents(j, slug, label, year) {
  const out = [];
  ((j && j.events) || []).forEach(e => {
    const comp = (e.competitions || [])[0] || {};
    const cs = comp.competitors || [];
    const hc = cs.find(c => c.homeAway === 'home') || cs[0];
    const ac = cs.find(c => c.homeAway === 'away') || cs[1];
    if (!hc || !ac) return;
    const hn = (hc.team && (hc.team.displayName || hc.team.name)) || '';
    const an = (ac.team && (ac.team.displayName || ac.team.name)) || '';
    if (!hn || !an) return;
    out.push({
      idEvent: 'espn-' + e.id, _source: 'espn',
      _espnId: e.id, _espnSlug: slug,
      _espnHomeId: (hc.team && hc.team.id), _espnAwayId: (ac.team && ac.team.id),
      strEvent: hn + ' vs ' + an,
      dateEvent: (e.date || '').slice(0, 10), strTime: espnLocalTime(e.date),
      strHomeTeam: hn, strAwayTeam: an,
      intHomeScore: hc.score !== undefined ? hc.score : null,
      intAwayScore: ac.score !== undefined ? ac.score : null,
      strVenue: (comp.venue && (comp.venue.fullName || comp.venue.name)) || '',
      strLeague: label || espnCompLabel(slug),
      intRound: (comp.notes && comp.notes[0] && comp.notes[0].headline) || null,
      idLeague: slug,
      _league: { id: slug, label: label || espnCompLabel(slug) },
      _season: String(year),
    });
  });
  return out;
}
const _espnMonthCache = {};
function espnMonthEvents(slug, ym, label) {
  const key = slug + '|' + ym;
  if (_espnMonthCache[key]) return Promise.resolve(_espnMonthCache[key]);
  return espnGet(slug + '/scoreboard?dates=' + ym).then(j => {
    const evs = espnMapEvents(j, slug, label, ym.slice(0, 4));
    _espnMonthCache[key] = evs;
    return evs;
  });
}
async function espnSeasonEvents(slug, year, label) {
  if (!slug || !year) return [];
  const months = espnMonthsFor(slug, year);
  const res = await runBatchesGroups(months.map(ym => () => espnMonthEvents(slug, ym, label).catch(e => {
    dbg('ESPN ' + slug + ' ' + ym + ' KO : ' + (e && e.message || e));
    return [];
  })), 4);
  let out = [];
  res.forEach(x => { if (Array.isArray(x)) out = out.concat(x); });
  if (!out.length) {
    dbg('ESPN ' + slug + ' saison ' + year + ' : aucun match par mois, repli sur la requête annuelle');
    for (const y of [year, year + 1]) {
      try { out = out.concat(espnMapEvents(await espnGet(slug + '/scoreboard?dates=' + y), slug, label, y)); }
      catch (e) { dbg('ESPN annuel ' + y + ' KO : ' + (e && e.message || e)); }
    }
  }
  const dup = new Set();
  out = out.filter(e => (dup.has(e._espnId) ? false : (dup.add(e._espnId), true)));
  dbg('ESPN ' + slug + ' saison ' + year + ' : ' + out.length + ' match(s)');
  return out;
}

/* ---- Recherche par équipe : index des clubs ESPN + calendrier d'une saison ---- */
const ESPN_TEAM_LEAGUES = [
  'fra.1', 'eng.1', 'esp.1', 'ita.1', 'ger.1', 'ned.1', 'por.1', 'tur.1', 'bel.1', 'sco.1',
  'uefa.champions', 'uefa.europa', 'fifa.world', 'uefa.nations', 'fifa.friendly',
  'fra.coupe_de_la_ligue', 'uefa.intertoto',
];
const ESPN_TEAMS_CACHE_KEY = 'espnTeamsCache_v2';
/* Requête JSON / texte avec délai maximum : une requête qui ne répond jamais ne doit pas bloquer la recherche */
function fetchJsonTimeout(url, ms) {
  return fetchTextTimeout(url, ms).then(txt => JSON.parse(txt));
}
function fetchTextTimeout(url, ms) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => { try { if (ctrl) ctrl.abort(); } catch (e) {} }, ms || 10000);
  return fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
    .then(res => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    })
    .finally(() => clearTimeout(timer));
}
let _espnTeams = null;
function espnTeamsLoad() {
  if (_espnTeams) return _espnTeams;
  try { _espnTeams = JSON.parse(localStorage.getItem(ESPN_TEAMS_CACHE_KEY) || '{}') || {}; } catch (e) { _espnTeams = {}; }
  return _espnTeams;
}
function espnTeamsSave() {
  try { localStorage.setItem(ESPN_TEAMS_CACHE_KEY, JSON.stringify(_espnTeams)); } catch (e) {}
}
/* Index des clubs d'une compétition. Un résultat vide n'est jamais mis en cache :
   sinon une seule requête ratée condamnait la recherche pendant 30 jours. */
async function espnLeagueTeams(slug) {
  const cache = espnTeamsLoad();
  const hit = cache[slug];
  if (hit && Array.isArray(hit.teams) && hit.teams.length && (Date.now() - (hit.t || 0)) < 30 * 86400000) return hit.teams;
  const j = await espnGet(slug + '/teams');
  const teams = [];
  const arr = ((((j || {}).sports || [])[0] || {}).leagues || [])[0] || {};
  (arr.teams || []).forEach(x => {
    const tm = (x && x.team) || x || {};
    if (tm.id && (tm.displayName || tm.name)) teams.push({ id: String(tm.id), name: tm.displayName || tm.name, league: slug });
  });
  if (teams.length) {
    cache[slug] = { t: Date.now(), teams: teams };
    _espnTeams = cache;
    espnTeamsSave();
  } else {
    dbg('ESPN index ' + slug + ' : aucun club renvoyé');
  }
  return teams;
}
/* Voie rapide : la recherche ESPN renvoie directement le club et sa compétition (1 seule requête) */
function espnSlugFromLabel(label) {
  const l = normalizeStr(label);
  if (!l) return '';
  const key = Object.keys(ESPN_SLUG_LABELS).find(k => normalizeStr(ESPN_SLUG_LABELS[k]) === l);
  if (key) return key;
  return espnSlug(label) || '';
}
async function espnSearchTeams(q) {
  const out = [];
  try {
    const j = await fetchJsonTimeout('https://site.web.api.espn.com/apis/search/v2?query=' + encodeURIComponent(q) + '&type=team&limit=10', 9000);
    ((j && j.results) || []).forEach(r => {
      if (r.type !== 'team') return;
      (r.contents || []).forEach(c => {
        const m = /s:600~t:(\d+)/.exec(c.uid || '');
        const lg = espnSlugFromLabel(c.subtitle || '');
        if (m && lg) out.push({ id: String(m[1]), name: c.displayName || c.shortName || ('#' + m[1]), league: lg });
      });
    });
    dbg('ESPN recherche « ' + q + ' » : ' + (out.length ? out.map(t => t.name + ' (' + t.league + ')').join(', ') : 'aucun club'));
  } catch (e) { dbg('ESPN recherche équipe KO : ' + (e && e.message || e)); }
  return out;
}
function espnTeamNameMatches(name, q) {
  const n = normalizeStr(name);
  if (!n || !q) return false;
  if (n === q || n.indexOf(q) !== -1 || q.indexOf(n) !== -1) return true;
  const toks = n.split(' ').filter(w => w.length >= 3);
  if (toks.length > 1 && toks.every(w => q.indexOf(w) !== -1)) return true;
  try { if (sameTeamName(name, q)) return true; } catch (e) {}
  return false;
}
async function espnFindTeams(q) {
  if (!q) return [];
  const hits = [];
  (await espnSearchTeams(q)).forEach(tm => hits.push(tm));
  if (!hits.length) {
    const lists = await runBatchesGroups(ESPN_TEAM_LEAGUES.map(slug => () => espnLeagueTeams(slug).catch(e => {
      dbg('ESPN index ' + slug + ' KO : ' + (e && e.message || e));
      return [];
    })), 4);
    let scanned = 0;
    lists.forEach(list => (list || []).forEach(tm => {
      scanned++;
      if (espnTeamNameMatches(tm.name, q)) hits.push(tm);
    }));
    dbg('ESPN index des clubs : ' + scanned + ' club(s) balayé(s)');
  }
  const rankOf = tm => {
    const n = normalizeStr(tm.name);
    if (n === q) return 0;
    if (n.indexOf(q) !== -1 || q.indexOf(n) !== -1) return 1;
    return 2;
  };
  const seen = {};
  return hits
    .filter(h => (seen[h.league + '|' + h.id] ? false : (seen[h.league + '|' + h.id] = true, true)))
    .map(h => { h._rank = rankOf(h); return h; })
    .sort((a, b) => a._rank - b._rank || normalizeStr(a.name).length - normalizeStr(b.name).length);
}
async function espnTeamScheduleEvents(slug, teamId, season) {
  const j = await espnGet(slug + '/teams/' + teamId + '/schedule?season=' + encodeURIComponent(String(season)));
  const label = ESPN_SLUG_LABELS[slug] || espnCompLabel(slug) || ((j && j.season && (j.season.displayName || j.season.name)) || slug);
  const evs = espnMapEvents(j, slug, label, season);
  const dup = new Set();
  return evs.filter(e => (dup.has(e._espnId) ? false : (dup.add(e._espnId), true)));
}
/* Calendrier d'un club pour une saison, avec repli sur la compétition entière
   si ESPN ne fournit pas le calendrier de l'équipe (repli limité à 2 balayages
   de compétition par recherche, pour ne pas multiplier les requêtes). */
const _espnSwept = new Set();
async function espnTeamSeasonEvents(tm, season) {
  let evs = [];
  try { evs = await espnTeamScheduleEvents(tm.league, tm.id, season); }
  catch (e) { dbg('ESPN calendrier ' + tm.name + ' saison ' + season + ' KO : ' + (e && e.message || e)); }
  if (!evs.length) {
    const lb = ESPN_SLUG_LABELS[tm.league];
    const sweepKey = tm.league + '|' + season;
    if (lb && !_espnSwept.has(sweepKey) && _espnSwept.size < 2) {
      _espnSwept.add(sweepKey);
      dbg('ESPN : calendrier de ' + tm.name + ' vide pour ' + season + ', repli sur ' + lb);
      try { evs = await espnSeasonEvents(tm.league, season, lb); } catch (e) { dbg('ESPN repli ' + lb + ' KO : ' + (e && e.message || e)); }
    }
  }
  if (evs.length) dbg('ESPN équipe ' + tm.name + ' saison ' + season + ' : ' + evs.length + ' match(s)');
  return evs;
}

/* ---- Entraîneurs : Wikidata (sans clé), entraîneur en poste à la date du match ---- */
const COACH_CACHE_KEY = 'carnetDeStade_coachCache_v1';
function coachCache() { try { return JSON.parse(localStorage.getItem(COACH_CACHE_KEY) || '{}'); } catch (e) { return {}; } }
function coachCacheSave(c) { try { localStorage.setItem(COACH_CACHE_KEY, JSON.stringify(c)); } catch (e) {} }
async function wdJson(url) {
  const sep = url.indexOf('?') >= 0 ? '&' : '?';
  const res = await fetch(url + sep + 'origin=*');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function wdSearchTeam(name) {
  for (const lang of ['fr', 'en']) {
    try {
      const j = await wdJson('https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&type=item&limit=5&language=' + lang + '&uselang=' + lang + '&search=' + encodeURIComponent(name));
      const items = j.search || [];
      const hit = items.find(x => /club|football|soccer|equipe|équipe|team|national/i.test(x.description || '')) || items[0];
      if (hit && hit.id) return hit.id;
    } catch (e) { /* langue suivante */ }
  }
  return null;
}
function wdTime(v) {
  if (!v || !v.time) return '';
  return String(v.time).replace(/^\+/, '').slice(0, 10);
}
async function wdCoachAt(qid, date) {
  try {
    const j = await wdJson('https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&entity=' + qid + '&property=P286');
    const claims = (j.claims && j.claims.P286) || [];
    const cands = claims.map(c => {
      const q = c.qualifiers || {};
      const start = wdTime(q.P580 && q.P580[0] && q.P580[0].datavalue && q.P580[0].datavalue.value);
      const end = wdTime(q.P582 && q.P582[0] && q.P582[0].datavalue && q.P582[0].datavalue.value);
      const dv = c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value;
      return { coachQ: dv && dv.id, start: start, end: end };
    }).filter(x => x.coachQ);
    if (!cands.length) return null;
    const dm = (date || '').slice(0, 7);
    let pool = cands;
    if (dm) {
      const inRange = cands.filter(x => {
        const s = x.start ? x.start.slice(0, 7) : '';
        const e = x.end ? x.end.slice(0, 7) : '9999-99';
        return (!s || dm >= s) && (!e || dm <= e);
      });
      if (inRange.length) pool = inRange;
    }
    const chosen = pool.slice().sort((a, b) => (b.start || '').localeCompare(a.start || ''))[0];
    if (!chosen) return null;
    const lab = await wdJson('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=' + chosen.coachQ + '&props=labels&languages=fr|en');
    const ent = (lab.entities || {})[chosen.coachQ] || {};
    const lbl = ent.labels && (ent.labels.fr || ent.labels.en);
