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
    return lbl ? lbl.value : null;
  } catch (e) { dbg('Wikidata ' + qid + ' KO : ' + (e && e.message || e)); return null; }
}
async function coachAt(teamName, date) {
  if (!teamName) return null;
  const cache = coachCache();
  const key = normalizeStr(teamName) + '|' + (date || '').slice(0, 7);
  if (cache[key] !== undefined) return cache[key] || null;
  const qid = await wdSearchTeam(teamName);
  const name = qid ? await wdCoachAt(qid, date) : null;
  cache[key] = name || '';
  coachCacheSave(cache);
  return name || null;
}
async function fillCoachFields(f, ev) {
  const date = (ev && ev.dateEvent) || (f.elements['date'] && f.elements['date'].value) || '';
  const home = f.elements['homeName'] ? f.elements['homeName'].value : '';
  const away = f.elements['awayName'] ? f.elements['awayName'].value : '';
  const res = await Promise.all([coachAt(home, date).catch(() => null), coachAt(away, date).catch(() => null)]);
  if (res[0]) { f.elements['homeCoach'].value = res[0]; dbg('entraîneur ' + home + ' (Wikidata' + (date ? ' ' + date : '') + ') : ' + res[0]); }
  if (res[1]) { f.elements['awayCoach'].value = res[1]; dbg('entraîneur ' + away + ' (Wikidata' + (date ? ' ' + date : '') + ') : ' + res[1]); }
  if (!res[0] && !res[1]) dbg('entraîneurs : aucun résultat Wikidata' + (date ? ' pour ' + date : ''));
}
const FD_API = 'https://api.football-data.org/v4/';
const FD_CODES = {
  '4334': 'FL1', '4328': 'PL', '4335': 'PD', '4332': 'SA', '4331': 'BL1',
  '4337': 'DED', '4344': 'PPL', '4339': 'TR1', '4338': 'B1', '4340': 'DAN',
  '4480': 'CL', '4481': 'EL', '4429': 'WC', '4346': 'MLS', '4350': 'MEX', '4351': 'BRA',
};
function fdKey() { return (localStorage.getItem('fd_api_key') || document.getElementById('matchSearchApiKey').value || '').trim(); }
async function fdMatches(compCode, seasonYear) {
  const key = fdKey();
  if (!key) return [];
  const res = await fetch(FD_API + 'competitions/' + compCode + '/matches?season=' + seasonYear, { headers: { 'X-Auth-Token': key } });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.matches || []).map(m => ({
    idEvent: 'fd-' + m.id,
    _source: 'fd', _fdId: m.id,
    strEvent: m.homeTeam.name + ' vs ' + m.awayTeam.name,
    dateEvent: (m.utcDate || '').slice(0, 10),
    strTime: (m.utcDate || '').slice(11, 16),
    strHomeTeam: m.homeTeam.name, strAwayTeam: m.awayTeam.name,
    intHomeScore: m.score && m.score.fullTime ? m.score.fullTime.home : null,
    intAwayScore: m.score && m.score.fullTime ? m.score.fullTime.away : null,
    strVenue: m.venue || '', strLeague: data.competition ? data.competition.name : compCode,
    intRound: m.matchday || null,
    idLeague: compCode,
    _league: { id: compCode, label: data.competition ? data.competition.name : compCode },
    _season: seasonYear,
  }));
}
async function fdMatchDetails(fdId) {
  const key = fdKey();
  if (!key) return null;
  const res = await fetch(FD_API + 'matches/' + fdId, { headers: { 'X-Auth-Token': key } });
  if (!res.ok) return null;
  return res.json();
}

/* id = idLeague TheSportsDB ; label = nom affiché (strLeague de l'API prioritaire) */
const TSDB_LEAGUES = [
  // Europe — top divisions (IDs vérifiés)
  { id: '4328', label: 'Premier League' }, { id: '4330', label: 'Scottish Premiership' },
  { id: '4331', label: 'Bundesliga' }, { id: '4332', label: 'Serie A' },
  { id: '4334', label: 'Ligue 1' }, { id: '4335', label: 'La Liga' },
  { id: '4336', label: 'Super League Greece' }, { id: '4337', label: 'Eredivisie' },
  { id: '4338', label: 'Belgian Pro League' }, { id: '4339', label: 'Süper Lig' },
  { id: '4340', label: 'Danish Superliga' }, { id: '4344', label: 'Primeira Liga' },
  { id: '4347', label: 'Allsvenskan' }, { id: '4354', label: 'Ukrainian Premier League' },
  { id: '4355', label: 'Russian Premier League' },
  // Europe — coupes nationales
  { id: '4482', label: 'FA Cup' }, { id: '4483', label: 'Copa del Rey' },
  // Amériques
  { id: '4346', label: 'MLS' }, { id: '4350', label: 'Liga MX' }, { id: '4351', label: 'Brazilian Serie A' },
  // Compétitions internationales
  { id: '4429', label: 'FIFA World Cup' },
  { id: '4480', label: 'Ligue des Champions' }, { id: '4481', label: 'Ligue Europa' },
  { id: '4505', label: 'International Champions Cup' },
];

function tsdbSeason(dateStr) {
  const now = new Date();
  const y = dateStr ? parseInt(dateStr.slice(0, 4), 10) : now.getFullYear();
  const m = dateStr ? parseInt(dateStr.slice(5, 7), 10) : now.getMonth() + 1;
  const start = m >= 7 ? y : y - 1;
  return start + '-' + (start + 1);
}

async function tsdbGet(path, attempt) {
  attempt = attempt === undefined ? 2 : attempt;
  let res;
  try { res = await fetch(TSDB + path); } catch (e) { res = null; }
  if (res && res.ok) {
    const txt = await res.text();
    try { return JSON.parse(txt); } catch (e) { /* tombe dans le retry */ }
  }
  if (attempt > 0) {
    await new Promise(r => setTimeout(r, 1500));
    return tsdbGet(path, attempt - 1);
  }
  throw new Error('source indisponible');
}

async function fetchLeagueSeason(league, season) {
  const data = await tsdbGet('eventsseason.php?id=' + league.id + '&s=' + encodeURIComponent(season));
  return (data.events || [])
    .filter(ev => !ev.strSport || ev.strSport === 'Soccer')
    .map(ev => Object.assign({}, ev, { _league: league, _season: season }));
}

async function fetchDayEvents(dateStr) {
  const data = await tsdbGet('eventsday.php?d=' + dateStr + '&s=Soccer');
  return (data.events || [])
    .filter(ev => !ev.strSport || ev.strSport === 'Soccer')
    .map(ev => Object.assign({}, ev, { _league: { id: ev.idLeague, label: ev.strLeague || 'Compétition' }, _season: '' }));
}

/* Exécute les thunks par lots de 6 pour ne pas être throttlé */
async function runBatches(thunks, batchSize) {
  const out = [];
  for (let i = 0; i < thunks.length; i += batchSize) {
    const slice = await Promise.allSettled(thunks.slice(i, i + batchSize).map(f => f()));
    slice.forEach(r => { if (r.status === 'fulfilled') out.push(...r.value); });
    if (i + batchSize < thunks.length) await new Promise(r => setTimeout(r, 250));
  }
  return out;
}
/* Variante qui conserve un résultat par tâche (tableau de tableaux) :
   indispensable quand chaque tâche renvoie une liste qu'il faut garder groupée. */
async function runBatchesGroups(thunks, batchSize) {
  const out = [];
  for (let i = 0; i < thunks.length; i += batchSize) {
    const slice = await Promise.allSettled(thunks.slice(i, i + batchSize).map(f => f()));
    slice.forEach(r => { out.push(r.status === 'fulfilled' ? r.value : []); });
    if (i + batchSize < thunks.length) await new Promise(r => setTimeout(r, 250));
  }
  return out;
}

const _ofIndexCache = {};
async function loadOFIndex(key) {
  if (!_ofIndexCache[key]) {
    _ofIndexCache[key] = fetch('data/of-' + key + '.json').then(r => r.ok ? r.json() : []).catch(() => []);
  }
  return _ofIndexCache[key];
}
function dbg(msg) {
  try {
    const p = document.getElementById('debugPanel');
    if (p) { p.textContent += new Date().toLocaleTimeString() + '  ' + msg + '\n'; p.scrollTop = p.scrollHeight; }
    console.log('[dbg]', msg);
  } catch (e) {}
}
window.addEventListener('error', e => dbg('ERREUR: ' + e.message + ' @ ' + (e.filename || '') + ':' + (e.lineno || '')));
window.addEventListener('unhandledrejection', e => dbg('PROMISE rejetée: ' + (e.reason && e.reason.message || e.reason)));
const _searchCache = {};
async function searchRealMatches() {
  const q = normalizeStr(document.getElementById('matchSearchInput').value);
  const compId = document.getElementById('matchSearchComp').value;
  const seasonSel = document.getElementById('matchSearchSeason').value;
  let singleDate = document.getElementById('matchSearchDate').value;
  if (!singleDate) singleDate = document.getElementById('matchForm').elements['date'].value;
  const from = document.getElementById('matchSearchFrom').value;
  const to = document.getElementById('matchSearchTo').value;
  const box = document.getElementById('matchSearchResults');
  if (!q && !compId && !singleDate && !from && !to) {
    box.innerHTML = '<p class="text-[11px] text-muted">Remplis au moins un champ : texte (équipe/compé), compétition, ou une date / période.</p>';
    return;
  }
  box.innerHTML = '<p class="text-[11px] text-muted">🔎 Recherche en cours...</p>';
  _lastEspnNote = '';
  dbg('recherche lancée q=' + q + ' comp=' + compId + ' saison=' + seasonSel + ' date=' + singleDate);

  let events = [];

  // 1) Scan jour par jour (monde entier) : date seule, ou période du..au (max 10 jours)
  const days = [];
  if (singleDate) days.push(singleDate);
  if (from) {
    const end = to || from;
    const d0 = new Date(from + 'T00:00:00'), d1 = new Date(end + 'T00:00:00');
    const span = Math.min(10, Math.max(0, Math.round((d1 - d0) / 86400000)));
    for (let i = 0; i <= span; i++) {
      const d = new Date(d0.getTime() + i * 86400000);
      days.push(d.toISOString().slice(0, 10));
    }
  }
  if (days.length) {
    const dayEvents = await runBatches(days.map(d => () => fetchDayEvents(d)), 5);
    events = events.concat(dayEvents);
  }

  // 2) Recherche par ligue/saison (cœur réduit pour préserver le quota API)
  const refDate = singleDate || from || '';
  const seasons = refDate ? [tsdbSeason(refDate)] : [tsdbSeason('')];
  let seasonYear = seasonSel ? parseInt(seasonSel, 10) : (refDate ? parseInt(refDate.slice(0, 4), 10) : new Date().getFullYear());
  if (!seasonSel && !refDate && compId) {
    const ecAuto = ESPN_COMPETITIONS.find(c => c.slug === compId);
    if (ecAuto && ecAuto.lastSeason) {
      seasonYear = ecAuto.lastSeason;
      dbg('saison auto : compétition terminée, dernière édition ' + seasonYear);
    }
  }
  // 2b) Source historique football-data.org si une clé est renseignée
  const fdLeagues = compId ? [compId] : Object.keys(FD_CODES);
  if (fdKey()) {
    const fdEvents = await runBatches(fdLeagues.map(id => () => fdMatches(FD_CODES[id] || id, seasonYear)), 4);
    events = events.concat(fdEvents);
  }
  let leagues = TSDB_LEAGUES;
  if (!compId && !refDate) leagues = TSDB_LEAGUES; // liste complète, batchée
  if (compId) leagues = TSDB_LEAGUES.filter(l => l.id === compId);
  else if (q) {
    const qMatch = l => normalizeStr(l.label).includes(q) || q.includes(normalizeStr(l.label).split(' ')[0]);
    const prio = TSDB_LEAGUES.filter(qMatch);
    if (prio.length) leagues = prio.concat(TSDB_LEAGUES.filter(l => !qMatch(l)));
  }
  const leagueEvents = await runBatches(leagues.map(l => () => fetchLeagueSeason(l, seasons[0])), 6);
  events = events.concat(leagueEvents);
  // 2a) SofaScore : recherche par équipe (récents) + par tournoi/saison (historique)
  const ssTimeout = p => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('délai SofaScore dépassé')), 8000))]);
  try {
    events = events.concat(await ssTimeout(ssSearch(q, refDate)));
  } catch (e) { dbg('ssSearch: ' + (e && e.message || e)); }
  try {
    const espnComp = compId && ESPN_COMPETITIONS.some(c => c.slug === compId);
    const label = compId ? (TSDB_LEAGUES.find(l => l.id === compId) || {}).label : '';
    if (espnComp) { dbg('SofaScore: compétition ESPN, recherche par tournoi ignorée'); }
    else if (label && seasonYear) events = events.concat(await ssTimeout(ssTournamentSearch(label, seasonYear, q)));
    else if (q && seasonYear) events = events.concat(await ssTimeout(ssTournamentSearch(q, seasonYear, q)));
  } catch (e) { dbg('ssTournamentSearch: ' + (e && e.message || e)); }
  // 2b-bis) ESPN : compétitions absentes des autres sources + couverture complémentaire des grandes ligues
  {
    const espnTargets = [];
    const labels = {};
    if (compId) {
      const ec = ESPN_COMPETITIONS.find(c => c.slug === compId);
      if (ec) { espnTargets.push(ec.slug); labels[ec.slug] = ec.label; }
      else if (ESPN_TSDB_SLUGS[compId]) {
        const lb = (TSDB_LEAGUES.find(l => l.id === compId) || {}).label || '';
        espnTargets.push(ESPN_TSDB_SLUGS[compId]);
        labels[ESPN_TSDB_SLUGS[compId]] = lb;
      }
    } else if (q) {
      ESPN_COMPETITIONS.forEach(c => {
        const lb = normalizeStr(c.label);
        if (lb.includes(q) || q.includes(lb.split(' ')[0])) { espnTargets.push(c.slug); labels[c.slug] = c.label; }
      });
    }
    for (const slug of espnTargets) {
      if (!seasonYear) continue;
      try {
        const evs = await espnSeasonEvents(slug, seasonYear, labels[slug]);
        // rattachement à la compétition TheSportsDB sélectionnée pour passer le filtre
        if (compId && ESPN_TSDB_SLUGS[compId] === slug) {
          evs.forEach(ev => {
            ev.idLeague = compId;
            ev._league = { id: compId, label: labels[slug] || ev.strLeague };
          });
        }
        events = events.concat(evs);
      } catch (e) { dbg('ESPN ' + slug + ' saison ' + seasonYear + ' KO : ' + (e && e.message || e)); }
    }
  }
  // 2b-ter) ESPN : tous les matchs d'une équipe (même sans compétition ni date)
  if (q && !compId) {
    const notes = [];
    try {
      const teamHits = await espnFindTeams(q);
      if (!teamHits.length) {
        notes.push('aucun club trouvé pour « ' + q + ' »');
      } else {
        dbg('ESPN équipes : ' + teamHits.map(t => t.name + ' (' + t.league + ')').join(', '));
        const years = [];
        if (seasonSel) years.push(seasonYear);
        else {
          const nowY = new Date();
          const curSeason = (nowY.getMonth() + 1) >= 7 ? nowY.getFullYear() : nowY.getFullYear() - 1;
          years.push(curSeason, curSeason - 1, curSeason - 2);
        }
        const relevant = teamHits.filter(t => (t._rank || 0) <= 1);
        const base = relevant.length ? relevant : teamHits.slice(0, 1);
        const wanted = new Set(base.map(t => t.id));
        const chosen = teamHits.filter(t => wanted.has(t.id)).slice(0, 3);
        const tasks = [];
        chosen.forEach(t => years.forEach(y => tasks.push(async () => await espnTeamSeasonEvents(t, y))));
        const lists = await runBatchesGroups(tasks, 4);
        let count = 0;
        lists.forEach(l => { if (Array.isArray(l)) { count += l.length; events = events.concat(l); } });
        const names = chosen.map(t => {
          const lb = ESPN_SLUG_LABELS[t.league] || espnCompLabel(t.league) || t.league;
          return t.name + ' (' + lb + ')';
        }).join(', ');
        notes.push(names + ' · saisons ' + years.join(', ') + ' → ' + count + ' match(s)');
      }
    } catch (e) {
      dbg('ESPN équipe KO : ' + (e && e.message || e));
      notes.push('échec ESPN : ' + (e && e.message || e));
    }
    _lastEspnNote = notes.length ? '📡 ESPN : ' + notes.join(' · ') : '';
  } else {
    _lastEspnNote = '';
  }
  // 2c) Base locale embarquée (data/of-*.json, ~8700 matchs, instantané/hors-ligne)
  {
    const OF_INDEX_KEYS = { '4480': 'ucl', '4429': 'wc', '4331': 'bundesliga', '4335': 'laliga', '4332': 'seriea', '4328': 'epl' };
    const OF_LABELS = { ucl: 'Ligue des Champions', wc: 'Coupe du Monde FIFA', euro: 'UEFA Euro', copa: 'Copa América', bundesliga: 'Bundesliga', laliga: 'La Liga', seriea: 'Serie A', epl: 'Premier League' };
    let keys = Object.keys(OF_LABELS);
    if (compId && OF_INDEX_KEYS[compId]) keys = [OF_INDEX_KEYS[compId]];
    else if (compId) keys = [];
    else if (q) {
      const hit = Object.entries(OF_LABELS).filter(([, l]) => normalizeStr(l).includes(q)).map(([k]) => k);
      if (hit.length) keys = hit.concat(Object.keys(OF_LABELS).filter(k => !hit.includes(k)));
    }
    const idxList = await runBatches(keys.map(k => async () => [{ k, evs: await loadOFIndex(k) }]), 4);
    idxList.forEach(({ k, evs }) => {
      evs.forEach(e => {
        const year = parseInt((e.date || '').slice(0, 4), 10);
        if (seasonYear && year && Math.abs(year - seasonYear) > 1) return;
        events.push({
          idEvent: 'of-' + e.id, _source: 'of',
          strEvent: e.home + ' vs ' + e.away,
          dateEvent: e.date, strTime: e.time,
          strHomeTeam: e.home, strAwayTeam: e.away,
          intHomeScore: e.hs, intAwayScore: e.as,
          htHome: e.htH, htAway: e.htA,
          strVenue: e.venue || '', strLeague: OF_LABELS[k] + ' ' + (e.league || ''),
          intRound: null, idLeague: Object.keys(OF_INDEX_KEYS).find(id => OF_INDEX_KEYS[id] === k) || k,
          _league: { id: k, label: OF_LABELS[k] }, _season: e.league,
        });
      });
    });
  }
  _searchPool = events.slice();
  // 3) Filtres : compétition choisie + texte sur équipes/ligue
  const srcCount = { tsdb: 0, of: 0, fd: 0, ss: 0, espn: 0 };
  events.forEach(ev => {
    if (ev._source === 'of') srcCount.of++;
    else if (ev._source === 'fd') srcCount.fd++;
    else if (ev._source === 'ss') srcCount.ss++;
    else if (ev._source === 'espn') srcCount.espn++;
    else srcCount.tsdb++;
  });
  const seen = new Set();
  const found = [];
  const pairSeen = new Map();
  events.forEach(ev => {
    if (!ev.idEvent || seen.has(ev.idEvent)) return;
    if (compId) {
      const evLeague = String(ev.idLeague || (ev._league && ev._league.id) || '');
      const ssMapped = ev._source === 'ss' ? SS_TOURNAMENT_TO_TSDB[evLeague] : null;
      if (evLeague !== String(compId) && evLeague !== String(FD_CODES[compId] || '') && ssMapped !== String(compId)) return;
    }
    const hn = normalizeStr(ev.strHomeTeam || '');
    const an = normalizeStr(ev.strAwayTeam || '');
    const ln = normalizeStr((ev._league && ev._league.label) || '') + ' ' + normalizeStr(ev.strLeague || '');
    if (q && !(hn.includes(q) || an.includes(q) || q.includes(hn) || q.includes(an) || ln.includes(q))) return;
    const pk = matchPairKey(ev);
    if (pk && ev.dateEvent) {
      const isDup = (pairSeen.get(pk) || []).some(d => {
        const diff = Math.round((new Date(ev.dateEvent + 'T00:00:00') - new Date(d + 'T00:00:00')) / 86400000);
        return !isNaN(diff) && Math.abs(diff) <= 1;
      });
      if (isDup) return;
      const arr = pairSeen.get(pk) || [];
      arr.push(ev.dateEvent);
      pairSeen.set(pk, arr);
    }
    seen.add(ev.idEvent);
    found.push(ev);
  });
  found.sort((a, b) => (b.dateEvent || '').localeCompare(a.dateEvent || ''));
  _searchCache[JSON.stringify([q, compId, seasonSel, singleDate, from, to])] = found;
  const tag = ' — sources: TSDB ' + srcCount.tsdb + ' • openfootball ' + srcCount.of + (srcCount.espn ? ' • ESPN ' + srcCount.espn : '') + (srcCount.fd ? ' • football-data ' + srcCount.fd : '') + (srcCount.ss ? ' • SofaScore ' + srcCount.ss : '');
  dbg('résultats: ' + found.length + ' (' + tag + ')');
  renderSearchResults(found, box, q || (compId ? 'compétition' : 'recherche') + tag);
}

function matchPairKey(ev) {
  const canon = n => {
    const s = String(n || '').trim();
    if (!s) return '';
    const t = findTeam(s);
    return normalizeStr((t && t.name) || s);
  };
  const h = canon(ev.strHomeTeam), a = canon(ev.strAwayTeam);
  if (!h || !a) return '';
  return h < a ? h + '|' + a : a + '|' + h;
}
const SEARCH_PAGE = 40;
function renderSearchResults(list, box, q) {
  if (!list || !list.length) {
    box.innerHTML = (_lastEspnNote ? '<p class="text-[10px] text-muted mb-1">' + esc(_lastEspnNote) + '</p>' : '') + '<p class="text-[11px]">❌ Aucun match trouvé pour « ' + esc(q) + ' ». Astuce : saisis d\'abord la date du match (l\'app scanne alors tous les matchs du monde ce jour-là, C1 et internationaux compris), ou essaie un autre nom, ou cherche sur <a class="text-accent underline" target="_blank" rel="noopener" href="https://www.lequipe.fr/recherche?q=' + encodeURIComponent(q) + '">L\'Équipe ↗</a>.</p>';
    return;
  }
  box._all = list;
  box._q = q;
  box._shown = Math.min(SEARCH_PAGE, list.length);
  paintSearchResults(box);
}
function paintSearchResults(box) {
  const all = box._all || [];
  const list = all.slice(0, box._shown || SEARCH_PAGE);
  let html = (_lastEspnNote ? '<p class="text-[10px] text-muted mb-1">' + esc(_lastEspnNote) + '</p>' : '')
    + '<p class="text-[11px] text-muted mb-1">' + all.length + ' match(s) trouvé(s)'
    + (all.length > list.length ? ' — ' + list.length + ' affichés' : '')
    + ' — clique sur celui que tu as vu au stade :</p>';
  html += list.map((ev, i) => {
    const hs = ev.intHomeScore !== null && ev.intHomeScore !== undefined ? ev.intHomeScore : '-';
    const as = ev.intAwayScore !== null && ev.intAwayScore !== undefined ? ev.intAwayScore : '-';
    const time = (ev.strTime || '').slice(0, 5).replace(':', 'h');
    const played = ev.intHomeScore !== null && ev.intHomeScore !== undefined;
    const leagueLabel = ev.strLeague || (ev._league && ev._league.label) || '';
    const srcTag = ev._source === 'of' ? '📜' : ev._source === 'fd' ? '🔑' : ev._source === 'ss' ? '⚽' : ev._source === 'espn' ? '📡' : '🌐';
    return '<button type="button" data-ev-idx="' + i + '" class="w-full text-left px-2 py-1.5 rounded-lg border border-[var(--border-card)] hover:border-[var(--accent)] transition mb-1">'
      + '<div class="text-[11px] font-bold">' + esc(ev.strHomeTeam || '?') + ' ' + hs + ' - ' + as + ' ' + esc(ev.strAwayTeam || '?') + '</div>'
      + '<div class="text-[10px] text-muted">' + srcTag + ' ' + esc(leagueLabel) + ' • ' + esc(ev.dateEvent || '') + (time ? ' ' + time : '') + (ev.intRound ? ' • J' + esc(ev.intRound) : '') + (ev.strVenue ? ' • 🏟️ ' + esc(ev.strVenue) : '') + ' • ' + (played ? '✅ joué' : '📅 à venir') + '</div>'
      + '</button>';
  }).join('');
  if (all.length > list.length) {
    html += '<button type="button" data-more="1" class="w-full px-2 py-1.5 rounded-lg border border-[var(--accent)] text-[11px] font-bold mb-1">⬇️ Afficher ' + Math.min(60, all.length - list.length) + ' match(s) de plus (' + (all.length - list.length) + ' restants)</button>';
  }
  box.innerHTML = html;
  box.querySelectorAll('button[data-ev-idx]').forEach(btn => {
    btn.addEventListener('click', () => fillFromEvent(list[parseInt(btn.dataset.evIdx, 10)]));
  });
  const more = box.querySelector('button[data-more]');
  if (more) more.addEventListener('click', () => { box._shown = (box._shown || SEARCH_PAGE) + 60; paintSearchResults(box); });
}

/* ---------- Divergences entre sources : on demande validation à l'utilisateur ---------- */
const CONFLICT_FIELDS = [
  ['date', 'Date'], ['time', 'Heure'], ['competition', 'Compétition'], ['round', 'Tour / Journée'],
  ['referee', 'Arbitre'], ['homeName', 'Équipe domicile'], ['awayName', 'Équipe extérieure'],
  ['homeScore', 'Score domicile'], ['homeHt', 'Mi-temps domicile'],
  ['awayScore', 'Score extérieur'], ['awayHt', 'Mi-temps extérieur'],
  ['stadium', 'Stade'], ['city', 'Ville'], ['attendance', 'Affluence'],
  ['homeCoach', 'Entraîneur domicile'], ['awayCoach', 'Entraîneur extérieur'],
];
let _srcProposals = [];
let _searchPool = [];
let _lastEspnNote = '';
function sourceLabel(src) {
  return src === 'of' ? 'openfootball' : src === 'ss' ? 'SofaScore' : src === 'espn' ? 'ESPN'
    : src === 'fd' ? 'football-data.org' : 'TheSportsDB';
}
function snapForm(f) {
  const o = {};
  CONFLICT_FIELDS.forEach(pair => { const el = f.elements[pair[0]]; o[pair[0]] = el ? String(el.value || '').trim() : ''; });
  return o;
}
function normForField(k, v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (k === 'attendance' || k === 'homeScore' || k === 'awayScore' || k === 'homeHt' || k === 'awayHt') return s.replace(/[^0-9]/g, '');
  if (k === 'time') return s.replace(/[^0-9]/g, '').slice(0, 4);
  if (k === 'homeName' || k === 'awayName') {
    const team = s ? findTeam(s) : null;
    return normalizeStr((team && team.name) || s);
  }
  return normalizeStr(s);
}
function recordSnapshot(label, f, before) {
  if (!label || !before) return;
  const after = snapForm(f);
  const changed = {};
  CONFLICT_FIELDS.forEach(pair => {
    const k = pair[0];
    if (after[k] && normForField(k, after[k]) !== normForField(k, before[k] || '')) changed[k] = after[k];
  });
  if (Object.keys(changed).length) _srcProposals.push({ label: label, values: changed });
}
async function recordSource(label, f, fn) {
  const before = snapForm(f);
  const out = await fn();
  recordSnapshot(label, f, before);
  return out;
}
function buildSourceConflicts(f) {
  const byField = {};
  _srcProposals.forEach(p => {
    if (!p || !p.values) return;
    CONFLICT_FIELDS.forEach(pair => {
      const k = pair[0];
      const v = p.values[k];
      if (v === undefined || v === null || String(v).trim() === '') return;
      if (!byField[k]) byField[k] = [];
      byField[k].push({ value: String(v).trim(), norm: normForField(k, v), source: p.label });
    });
  });
  const out = [];
  CONFLICT_FIELDS.forEach(pair => {
    const k = pair[0], label = pair[1];
    const list = byField[k];
    if (!list || !list.length) return;
    const groups = {};
    const order = [];
    list.forEach(it => {
      if (!groups[it.norm]) { groups[it.norm] = { norm: it.norm, value: it.value, sources: [] }; order.push(it.norm); }
      if (groups[it.norm].sources.indexOf(it.source) === -1) groups[it.norm].sources.push(it.source);
    });
    if (order.length < 2) return;
    const cur = f.elements[k] ? String(f.elements[k].value || '').trim() : '';
    const curNorm = normForField(k, cur);
    const opts = order.map(n => groups[n]);
    opts.sort((a, b) => (a.norm === curNorm ? -1 : (b.norm === curNorm ? 1 : 0)));
    out.push({
      field: k, label: label,
      options: opts.map(o => ({ value: o.value, sources: o.sources, selected: o.norm === curNorm })),
    });
  });
  return out;
}
function askSourceValidation(conflicts) {
  return new Promise(resolve => {
    const modal = document.getElementById('conflictModal');
    const body = document.getElementById('conflictBody');
    const applyBtn = document.getElementById('conflictApplyBtn');
    const keepBtn = document.getElementById('conflictKeepBtn');
    if (!modal || !body || !applyBtn || !keepBtn) { resolve(null); return; }
    body.innerHTML = conflicts.map((c, i) =>
      '<div class="p-2.5 rounded-xl border border-[var(--border-card)]">'
      + '<div class="text-[11px] font-bold mb-1">' + esc(c.label) + '</div>'
      + c.options.map((o, oi) =>
        '<label class="flex items-start gap-2 py-1 cursor-pointer text-[11px] leading-tight">'
        + '<input type="radio" name="cf' + i + '" value="' + oi + '"' + (o.selected ? ' checked' : '') + ' class="mt-0.5 shrink-0">'
        + '<span><span class="font-bold">' + esc(o.value || '(vide)') + '</span>'
        + '<span class="text-muted"> · ' + esc(o.sources.join(' / ')) + '</span></span></label>'
      ).join('')
      + '</div>'
    ).join('');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    const close = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      applyBtn.onclick = null;
      keepBtn.onclick = null;
    };
    applyBtn.onclick = () => {
      const out = {};
      conflicts.forEach((c, i) => {
        const sel = body.querySelector('input[name="cf' + i + '"]:checked');
        if (sel) out[c.field] = c.options[parseInt(sel.value, 10)].value;
      });
      close();
      resolve(out);
    };
    keepBtn.onclick = () => { close(); resolve(null); };
  });
}
async function checkSourceConflicts(f, ev) {
  const conflicts = buildSourceConflicts(f);
  if (!conflicts.length) { dbg('sources cohérentes : aucune divergence'); return; }
  dbg('divergences entre sources : ' + conflicts.map(c => c.field).join(', '));
  const box = document.getElementById('matchSearchResults');
  if (box) box.innerHTML = '<p class="text-[11px] text-accent font-bold">⚠️ Les sources ne sont pas d\'accord sur ' + conflicts.length + ' champ(s) : valide dans la fenêtre qui vient de s\'ouvrir.</p>';
  const choices = await askSourceValidation(conflicts);
  if (!choices) { dbg('divergences : valeurs en place conservées'); return; }
  Object.keys(choices).forEach(k => { if (f.elements[k]) f.elements[k].value = choices[k]; });
  dbg('valeurs validées : ' + JSON.stringify(choices));
}

async function fillFromEvent(ev) {
  dbg('clic match: ' + (ev.strHomeTeam || '?') + ' vs ' + (ev.strAwayTeam || '?') + ' source=' + (ev._source || 'tsdb') + ' id=' + ev.idEvent);
  lastEvent = ev;
  _srcProposals = [];
  try {
  const box = document.getElementById('matchSearchResults');
  const f = document.getElementById('matchForm');
  const g = (el, v) => { if (el && v !== undefined && v !== null && v !== '') el.value = v; };
  g(f.elements['date'], ev.dateEvent || '');
  g(f.elements['time'], (ev.strTime || '').slice(0, 5));
  g(f.elements['homeName'], ev.strHomeTeam || '');
  g(f.elements['awayName'], ev.strAwayTeam || '');
  g(f.elements['homeScore'], ev.intHomeScore);
  g(f.elements['awayScore'], ev.intAwayScore);
  g(f.elements['competition'], ev.strLeague || (ev._league && ev._league.label) || '');
  g(f.elements['round'], ev.intRound ? 'Journée ' + ev.intRound : '');
  g(f.elements['stadium'], ev.strVenue || '');
  if (ev._source === 'of' || ev._source === 'ss') {
    g(f.elements['homeHt'], ev.htHome);
    g(f.elements['awayHt'], ev.htAway);
  }
  _srcProposals.push({ label: sourceLabel(ev._source) + ' (résultat de recherche)', values: snapForm(f) });
  try {
    const pk0 = matchPairKey(ev);
    (_searchPool || []).forEach(o => {
      if (!o || !o.idEvent || o.idEvent === ev.idEvent) return;
      if (pk0 && matchPairKey(o) !== pk0) return;
      if (o.dateEvent && ev.dateEvent) {
        const diff = Math.abs(new Date(o.dateEvent + 'T00:00:00') - new Date(ev.dateEvent + 'T00:00:00')) / 86400000;
        if (diff > 1.5) return;
      }
      _srcProposals.push({
        label: sourceLabel(o._source) + (o._source === ev._source ? ' (autre fiche)' : ''),
        values: {
          date: o.dateEvent || '', time: (o.strTime || '').slice(0, 5),
          competition: o.strLeague || (o._league && o._league.label) || '',
          round: o.intRound ? 'Journée ' + o.intRound : '',
          homeScore: o.intHomeScore !== null && o.intHomeScore !== undefined ? String(o.intHomeScore) : '',
          awayScore: o.intAwayScore !== null && o.intAwayScore !== undefined ? String(o.intAwayScore) : '',
          homeHt: o.htHome !== null && o.htHome !== undefined ? String(o.htHome) : '',
          awayHt: o.htAway !== null && o.htAway !== undefined ? String(o.htAway) : '',
          stadium: o.strVenue || '', city: o.strCity || '',
        },
      });
    });
  } catch (e) { dbg('fiches alternatives: ' + (e && e.message || e)); }
  const bilan = { details: false, compos: false, stats: false, timeline: false, classement: false };
  box.innerHTML = '<p class="text-[11px] text-muted">⏳ Chargement des détails multi-sources (stade, arbitre, compos, stats, fil du match, classement)…</p>';
  await new Promise(r => setTimeout(r, 800));
  if (ev._source === 'ss') {
    try { await recordSource('SofaScore (fiche détaillée)', f, () => ssEnrich(ev, f, bilan)); } catch (e) { dbg('ssEnrich: ' + e.message); }
  }
  if (ev._source === 'espn' && ev._espnId) {
    try {
      dbg('match ESPN id=' + ev._espnId + ' (' + ev._espnSlug + ') -> détails riches');
      await recordSource('ESPN (fiche détaillée)', f, () => espnEnrich({ id: ev._espnId, slug: ev._espnSlug, homeId: ev._espnHomeId, awayId: ev._espnAwayId, venue: ev.strVenue || '' }, f, bilan, ev));
    } catch (e) { dbg('ESPN: ' + (e && e.message || e)); }
  }
  if (ev._source === 'of') {
    // 1) ESPN (sans clé, CORS ouvert) : compos, stats, fil du match, stade/arbitre/affluence
    let rich = false;
    try {
      const found = await espnFindEvent(ev.strHomeTeam, ev.strAwayTeam, ev.dateEvent, (ev._league && ev._league.label) || ev.strLeague || '');
      if (found) {
        dbg('match OF trouvé dans ESPN id=' + found.id + ' (' + found.slug + ') -> détails riches');
        await recordSource('ESPN (fiche détaillée)', f, () => espnEnrich(found, f, bilan, ev));
        rich = !!(bilan.compos || bilan.stats || bilan.timeline || bilan.details);
      } else { dbg("match OF absent d'ESPN — repli SofaScore"); }
    } catch (e) { dbg('ESPN: ' + (e && e.message || e)); }
    // 2) Repli SofaScore
    if (!rich) {
      try {
        const ssEv = await ssFindEvent(ev.strHomeTeam, ev.strAwayTeam, ev.dateEvent, (ev._league && ev._league.label) || '');
        if (ssEv) {
          dbg('match OF trouvé aussi dans SofaScore id=' + ssEv._ssId + ' -> détails riches');
          await recordSource('SofaScore (fiche détaillée)', f, () => ssEnrich(ssEv, f, bilan));
        } else { dbg('match OF non trouvé dans SofaScore non plus'); }
      } catch (e) { dbg('ssFindEvent: ' + (e && e.message || e)); }
    }
  }
  try {
    const snapD = snapForm(f);
    if (ev._source === 'fd' && ev._fdId) {
      const d = await fdMatchDetails(ev._fdId);
      if (d) {
        g(f.elements['stadium'], d.venue && d.venue.name);
        g(f.elements['city'], d.venue && d.venue.city);
        const refs = (d.referees || []).map(r => r.name).filter(Boolean);
        if (refs.length) g(f.elements['referee'], refs.join(', '));
        g(f.elements['attendance'], d.attendance ? String(d.attendance) : '');
      }
    } else if (ev._source !== 'of' && ev._source !== 'espn') {
    const s = await tsdbGet('lookupevent.php?id=' + ev.idEvent);
    const d = (s.events && s.events[0]) || {};
    g(f.elements['stadium'], d.strVenue || ev.strVenue);
    g(f.elements['city'], d.strCity || '');
    g(f.elements['referee'], d.strReferee || '');
    g(f.elements['attendance'], d.strAttendance ? String(d.strAttendance).replace(/[^0-9]/g, ' ') : '');
    if (d.strLeague) g(f.elements['competition'], d.strLeague);
    if (d.intRound) g(f.elements['round'], 'Journée ' + d.intRound);
    bilan.details = true;
    if (ev._source !== 'fd' && ev._source !== 'of') {
      // 4 appels de détails EN PARALLÈLE (compos, stats, timeline, classement)
      const season = ev._season || tsdbSeason(ev.dateEvent || '');
      const [sl, ss, tl, tb] = await Promise.allSettled([
        tsdbGet('lookuplineup.php?id=' + ev.idEvent),
        tsdbGet('lookupeventstats.php?id=' + ev.idEvent),
        tsdbGet('lookuptimeline.php?id=' + ev.idEvent),
        (ev._league && ev._league.id && season) ? tsdbGet('lookuptable.php?l=' + ev._league.id + '&s=' + encodeURIComponent(season)) : Promise.resolve(null),
      ]);
      if (sl.status === 'fulfilled') {
        const lu = sl.value.lineup || [];
        const home = lu.filter(p => String(p.strHomeTeam) === '1').map(p => (p.strPosition ? p.strPosition + ': ' : '') + (p.strPlayer || '')).filter(Boolean);
        const away = lu.filter(p => String(p.strHomeTeam) !== '1').map(p => (p.strPosition ? p.strPosition + ': ' : '') + (p.strPlayer || '')).filter(Boolean);
        if (home.length) f.elements['homeLineup'].value = home.join('\n');
        if (away.length) f.elements['awayLineup'].value = away.join('\n');
        if (home.length || away.length) bilan.compos = true;
      }
      if (ss.status === 'fulfilled') {
        const STAT_MAP = { 'shots': 'statShots', 'total shots': 'statShots', 'shots on goal': 'statSot', 'possession': 'statPoss', 'corners': 'statCorners', 'fouls': 'statFouls', 'offsides': 'statOffsides' };
        (ss.value.eventstats || []).forEach(st => {
          const key = STAT_MAP[normalizeStr(st.strStat)];
          if (!key) return;
          if (key === 'statPoss') {
            if (st.intHome) f.elements['statPossHome'].value = String(st.intHome).replace('%', '').trim();
            if (st.intAway) f.elements['statPossAway'].value = String(st.intAway).replace('%', '').trim();
          } else {
            if (st.intHome !== null && st.intHome !== undefined && st.intHome !== '') f.elements[key + 'Home'].value = st.intHome;
            if (st.intAway !== null && st.intAway !== undefined && st.intAway !== '') f.elements[key + 'Away'].value = st.intAway;
          }
        });
        if (f.elements['statShotsHome'].value !== '0' || f.elements['statPossHome'].value !== '50') bilan.stats = true;
      }
      if (tl.status === 'fulfilled') {
        const TYPE_MAP = { 'goal': 'goal', 'penalty': 'pen', 'own goal': 'own', 'yellow card': 'yellow', 'red card': 'red', 'substitution': 'sub', 'var': 'var' };
        const evs = (tl.value.timeline || []).map(t => ({
          minute: t.intTime || '',
          type: TYPE_MAP[normalizeStr(t.strTimeline)] || 'goal',
          player: t.strPlayer || '',
          team: String(t.strHome) === 'Yes' ? 'home' : 'away',
          detail: (t.strAssist ? 'passeur : ' + t.strAssist + ' — ' : '') + (t.strTimelineDetail || ''),
        })).filter(e => e.minute);
        if (evs.length) { renderEventsInputs(evs); bilan.timeline = true; }
      }
      if (tb.status === 'fulfilled' && tb.value) {
        const rows = tb.value.table || [];
        const find = name => rows.find(r => {
          const rn = normalizeStr(r.strTeam || ''), nn = normalizeStr(name || '');
          return rn && nn && (rn.includes(nn) || nn.includes(rn));
        });
        const h = find(ev.strHomeTeam), a = find(ev.strAwayTeam);
        if (h || a) {
          bilan.classement = true;
          pendingEnrich.context = {
            league: ev.strLeague || (ev._league && ev._league.label) || '',
            season: season,
            home: h ? { team: h.strTeam, rank: h.intRank, points: h.intPoints, played: h.intPlayed } : null,
            away: a ? { team: a.strTeam, rank: a.intRank, points: a.intPoints, played: a.intPlayed } : null,
          };
        }
      }
    }
    }
  recordSnapshot(ev._source === 'fd' ? 'football-data.org (fiche détaillée)' : 'TheSportsDB (fiche détachée)', f, snapD);
  } catch (e) { /* détails partiels : on garde ce qu'on a */ }
  // Matchs historiques (openfootball) : tenter football-data (si clé) par équipes + saison
  const snapOF = snapForm(f);
  if (ev._source === 'of' && fdKey()) {
    const year = parseInt((ev.dateEvent || '').slice(0, 4), 10);
    for (const code of ['CL', 'WC', 'EC', 'FL1', 'PL', 'PD', 'SA', 'BL1']) {
      const list = await fdMatches(code, year);
      const hit = list.find(m =>
        normalizeStr(m.strHomeTeam).includes(normalizeStr(ev.strHomeTeam)) && normalizeStr(m.strAwayTeam).includes(normalizeStr(ev.strAwayTeam))
        && (!ev.dateEvent || m.dateEvent === ev.dateEvent || Math.abs(new Date(m.dateEvent) - new Date(ev.dateEvent)) < 864e5));
      if (hit) {
        g(f.elements['referee'], '');
        const d = await fdMatchDetails(hit._fdId);
        if (d) {
          g(f.elements['stadium'], d.venue && d.venue.name);
          g(f.elements['city'], d.venue && d.venue.city);
          const refs = (d.referees || []).map(r => r.name).filter(Boolean);
          if (refs.length) g(f.elements['referee'], refs.join(', '));
          g(f.elements['attendance'], d.attendance ? String(d.attendance) : '');
          if (d.matchday) g(f.elements['round'], 'Journée ' + d.matchday);
          bilan.details = true;
        }
        break;
      }
    }
  }
  recordSnapshot('football-data.org (repli)', f, snapOF);
  // Couleurs, entraîneurs, stade de repli via la base de référence locale
  const snapRef = snapForm(f);
  const m = { homeName: f.elements['homeName'].value, awayName: f.elements['awayName'].value };
  const ref = autoCompleteMatch(m);
  if (ref.home) {
    f.elements['homeColor'].value = ref.home.color;
    g(f.elements['homeCoach'], ref.home.coach);
    if (!f.elements['stadium'].value) g(f.elements['stadium'], ref.home.stadium);
    if (!f.elements['city'].value) g(f.elements['city'], ref.home.city);
  }
  if (ref.away) {
    f.elements['awayColor'].value = ref.away.color;
    g(f.elements['awayCoach'], ref.away.coach);
  }
  recordSnapshot('Base locale (référence)', f, snapRef);
  // Entraîneur en poste à la date du match (Wikidata) : complète les équipes absentes de la base locale
  try { await recordSource('Wikidata (entraîneur à la date)', f, () => fillCoachFields(f, ev)); } catch (e) { dbg('entraîneurs: ' + (e && e.message || e)); }
  // Divergences entre sources : l'utilisateur tranche avant enregistrement
  try { await checkSourceConflicts(f, ev); } catch (e) { dbg('validation des sources: ' + (e && e.message || e)); }
  const hs = ev.intHomeScore !== null && ev.intHomeScore !== undefined ? ev.intHomeScore : '';
  const as = ev.intAwayScore !== null && ev.intAwayScore !== undefined ? ev.intAwayScore : '';
  if (!f.elements['notes'].value.trim()) {
    const scorers = [];
    document.querySelectorAll('#eventsContainer .event-row').forEach(r => {
      const t = r.querySelector('[data-ev="type"]').value, p = r.querySelector('[data-ev="player"]').value.trim(), m = r.querySelector('[data-ev="minute"]').value;
      if (t === 'goal' && p) scorers.push(m + "' " + p);
    });
    f.elements['notes'].value = 'Match ' + (f.elements['homeName'].value) + ' ' + (f.elements['homeScore'].value) + '-' + (f.elements['awayScore'].value) + ' ' + (f.elements['awayName'].value)
      + ' — ' + (f.elements['date'].value) + (f.elements['competition'].value ? ', ' + f.elements['competition'].value : '') + (f.elements['stadium'].value ? ' au ' + f.elements['stadium'].value : '') + '.'
      + (scorers.length ? '\nButs : ' + scorers.join(', ') : '');
  }
  const ok = Object.entries(bilan).filter(([, v]) => v).map(([k]) => ({ details: 'détails', compos: 'compos', stats: 'stats', timeline: 'fil du match', classement: 'classement' }[k]));
  box.innerHTML = '<p class="text-[10px] text-muted mb-1">Sources récupérées : ' + (ok.length ? '✅ ' + ok.join(', ') : '⚠️ aucune (sources indisponibles — réessaie dans 30 s)') + '</p>';
  const tabsMsg = (bilan.compos ? '3(compos) ' : '') + (bilan.timeline ? '4(fil) ' : '') + (bilan.stats ? '5(stats) ' : '');
  box.innerHTML += '<p class="text-[11px] text-accent font-bold">✅ Onglet 1 rempli. Détails: ' + (tabsMsg || 'non dispo pour ce match (source 📜)') + ' — Match chargé + enrichi (compos, stats, fil du match, classement) — valide/corrige puis enregistre. « ' + esc(ev.strHomeTeam || '') + ' ' + hs + '-' + as + ' ' + esc(ev.strAwayTeam || '') + ' » chargé dans le formulaire — vérifie, ajoute tes stats/notes, puis enregistre.</p>'
    + '<p class="text-[10px] text-muted mt-1">Sources : TheSportsDB • <a class="text-accent underline" target="_blank" rel="noopener" href="' + (ref.home ? ref.home.site : 'https://www.lequipe.fr') + '">site du club ↗</a> • <a class="text-accent underline" target="_blank" rel="noopener" href="https://www.lequipe.fr/Football/">L\'Équipe ↗</a> • <a class="text-accent underline" target="_blank" rel="noopener" href="https://www.fff.fr">FFF ↗</a></p>' + '<p class="mt-1"><button type="button" id="retryDetailsBtn" class="px-2 py-1 rounded-lg text-[10px] font-bold border border-[var(--border-card)] hover:border-[var(--accent)] transition">🔄 Retirer les détails (si throttlé)</button></p>';
  const rb = box.querySelector('#retryDetailsBtn');
  if (rb) rb.addEventListener('click', () => { if (lastEvent) fillFromEvent(lastEvent); });
  dbg('remplissage terminé OK');
  if (bilan.compos || bilan.stats || bilan.timeline) switchTab('lineups');
  else switchTab('identity');
  dbg('onglets remplis: ' + (tabsMsg || 'aucun détail riche'));
  } catch (err) {
    dbg('ERREUR fillFromEvent: ' + (err && err.stack || err));
    box.innerHTML = '<p class="text-[11px]" style="color:#ff6b6b">❌ Erreur: ' + esc(err && err.message || err) + ' — ouvre le panneau 🐞 pour le détail.</p>';
  }
}

/* ============================================================
   FICHE A4 + TERRAIN HORIZONTAL
   ============================================================ */
function renderSheetView() {
  const sel = document.getElementById('sheetMatchSelect');
  sel.innerHTML = matches.length
    ? matches.map(m => `<option value="${m.id}" ${m.id === currentSheetId ? 'selected' : ''}>${esc(m.homeName)} vs ${esc(m.awayName)} — ${esc(m.competition || '')}</option>`).join('')
    : '<option value="">Aucun match</option>';
  if (!currentSheetId && matches.length) currentSheetId = matches[matches.length - 1].id;
  if (currentSheetId) sel.value = currentSheetId;
  renderActiveSheet();
}

function renderActiveSheet() {
  const container = document.getElementById('activeSheetContainer');
  const m = matches.find(x => x.id === currentSheetId);
  if (!m) { container.innerHTML = '<div class="ui-card p-8 text-center text-muted text-sm">Aucun match sélectionné.</div>'; return; }
  container.innerHTML = buildA4Sheet(m);
}

/* Positions des joueurs sur le terrain (coordonnées en % du conteneur) */
function lineupPositions(formation, side) {
  const parts = (formation || '4-3-3').split('-').map(Number);
  const lines = parts.length === 4 ? parts : [1, 4, 3, 3];
  const pos = [];
  const xFor = (lineIdx) => side === 'home' ? 7 + lineIdx * 13.5 : 93 - lineIdx * 13.5;
  lines.forEach((count, li) => {
    for (let j = 0; j < count; j++) {
      const spread = Math.min(72 / Math.max(count, 1), 20);
      const y = 50 + (j - (count - 1) / 2) * spread;
      pos.push({ x: xFor(li), y: Math.max(6, Math.min(94, y)) });
    }
  });
  return pos;
}

function shortName(p) {
  const parts = String(p || '').trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : parts[0] || '?';
}

function buildPitch(m) {
  const homeXI = (m.homeLineup || '').split('\n').map(s => s.trim()).filter(Boolean);
  const awayXI = (m.awayLineup || '').split('\n').map(s => s.trim()).filter(Boolean);
  const homePos = lineupPositions(m.homeFormation, 'home');
  const awayPos = lineupPositions(m.awayFormation, 'away');
  const player = (name, i, pos, color) => `
    <div class="pitch-player" style="left:${pos.x}%;top:${pos.y}%">
      <div class="pitch-dot" style="background:${color}">${i + 1}</div>
      <div class="pitch-name">${esc(shortName(name))}</div>
    </div>`;
  return `
  <div class="fm-card">
    <div class="flex items-center justify-between mb-2">
      <div class="text-[9px] font-extrabold" style="color:${m.homeColor || '#60df70'}">${esc(m.homeName)} — ${esc(m.homeFormation || '4-3-3')}</div>
      <div class="text-[9px] font-extrabold" style="color:${m.awayColor || '#94a3b8'}">— ${esc(m.awayFormation || '4-3-3')} ${esc(m.awayName)}</div>
    </div>
    <div class="pitch">
      <div class="pitch-line pitch-mid"></div>
      <div class="pitch-line pitch-circle"></div>
      <div class="pitch-spot"></div>
      <div class="pitch-line pitch-box left"></div>
      <div class="pitch-line pitch-box right"></div>
      <div class="pitch-line pitch-box6 left"></div>
      <div class="pitch-line pitch-box6 right"></div>
      <div class="pitch-line pitch-arc"></div>
      <div class="pitch-line pitch-arc right"></div>
      ${homeXI.slice(0, 11).map((p, i) => player(p, i, homePos[i] || { x: 20, y: 50 }, m.homeColor || '#60df70')).join('')}
      ${awayXI.slice(0, 11).map((p, i) => player(p, i, awayPos[i] || { x: 80, y: 50 }, m.awayColor || '#94a3b8')).join('')}
    </div>
  </div>`;
}

function buildA4Sheet(m) {
  const events = (m.events || []).slice().sort((a, b) => num(a.minute) - num(b.minute));
  const homeXI = (m.homeLineup || '').split('\n').map(s => s.trim()).filter(Boolean);
  const awayXI = (m.awayLineup || '').split('\n').map(s => s.trim()).filter(Boolean);
  const homeSubs = (m.homeSubs || '').split('\n').map(s => s.trim()).filter(Boolean);
  const awaySubs = (m.awaySubs || '').split('\n').map(s => s.trim()).filter(Boolean);

  const statRows = [
    ['Possession %', m.statPossHome, m.statPossAway],
    ['Tirs', m.statShotsHome, m.statShotsAway],
    ['Tirs cadrés', m.statSotHome, m.statSotAway],
    ['Corners', m.statCornersHome, m.statCornersAway],
    ['Fautes', m.statFoulsHome, m.statFoulsAway],
    ['Hors-jeux', m.statOffsidesHome, m.statOffsidesAway],
  ];

  return `
  <div class="a4-sheet">
    <div class="fm-card flex items-center justify-between">
      <div>
        <div class="text-[9px] font-bold text-muted uppercase tracking-widest">${esc(m.competition || 'Match amical')}${m.round ? ' • ' + esc(m.round) : ''}</div>
        <div class="text-[10px] text-muted mt-0.5">${fmtDate(m.date)}${m.time ? ' à ' + esc(m.time) : ''}</div>
      </div>
      ${m.rating ? `<div class="text-right"><div class="text-lg font-black text-accent">${esc(m.rating)}<span class="text-xs text-muted">/10</span></div><div class="text-[8px] text-muted uppercase">Ma note</div></div>` : ''}
    </div>

    <div class="fm-card flex items-center justify-between gap-3 py-3">
      <div class="flex items-center gap-2 flex-1 min-w-0">
        <span class="w-4 h-4 rounded-full shrink-0" style="background:${m.homeColor || '#60df70'}"></span>
        <span class="text-sm font-black truncate">${esc(m.homeName)}</span>
      </div>
      <div class="text-center shrink-0">
        <div class="text-2xl font-black leading-none">${esc(m.homeScore)} - ${esc(m.awayScore)}</div>
        <div class="text-[8px] text-muted mt-0.5">MT : ${esc(m.homeHt)} - ${esc(m.awayHt)}</div>
      </div>
      <div class="flex items-center gap-2 flex-1 min-w-0 justify-end">
        <span class="text-sm font-black truncate">${esc(m.awayName)}</span>
        <span class="w-4 h-4 rounded-full shrink-0" style="background:${m.awayColor || '#64748b'}"></span>
      </div>
    </div>

    <div class="grid grid-cols-2 gap-2">
      <div class="fm-card">
        <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-1">🏟️ Stade</div>
        <div class="text-[10px] font-bold">${esc(m.stadium || '—')}${m.city ? ' (' + esc(m.city) + ')' : ''}</div>
        ${m.attendance ? `<div class="text-[9px] text-muted">Affluence : ${esc(m.attendance)}</div>` : ''}
        ${m.stand || m.seat ? `<div class="text-[9px] text-muted">${esc(m.stand || '')}${m.stand && m.seat ? ' • ' : ''}${esc(m.seat || '')}</div>` : ''}
      </div>
      <div class="fm-card">
        <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-1">🟨 Arbitre</div>
        <div class="text-[10px] font-bold">${esc(m.referee || '—')}</div>
        ${m.ticketPrice ? `<div class="text-[9px] text-muted">Billet : ${esc(m.ticketPrice)} €</div>` : ''}
      </div>
    </div>

    ${m.context ? `<div class="fm-card">
      <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-1.5">📊 Contexte — classement ${esc(m.context.league || '')} ${esc(m.context.season || '')}</div>
      <div class="flex items-center justify-between text-[9px]"><span class="font-bold">${esc(m.context.home ? m.context.home.team : m.homeName)}</span><span class="text-muted">#${esc(m.context.home ? m.context.home.rank : '?')} • ${esc(m.context.home ? m.context.home.points : '?')} pts${m.context.home && m.context.home.played ? ' (' + esc(m.context.home.played) + ' j)' : ''}</span></div>
      <div class="flex items-center justify-between text-[9px]"><span class="font-bold">${esc(m.context.away ? m.context.away.team : m.awayName)}</span><span class="text-muted">#${esc(m.context.away ? m.context.away.rank : '?')} • ${esc(m.context.away ? m.context.away.points : '?')} pts${m.context.away && m.context.away.played ? ' (' + esc(m.context.away.played) + ' j)' : ''}</span></div>
    </div>` : ''}

    ${buildPitch(m)}

    <div class="grid grid-cols-2 gap-2">
      <div class="fm-card">
        <div class="text-[8px] font-bold uppercase tracking-wider mb-1.5" style="color:${m.homeColor || 'var(--accent)'}">${esc(m.homeName)} — ${esc(m.homeFormation || '4-3-3')}</div>
        ${m.homeCoach ? `<div class="text-[8px] text-muted mb-1.5">Entraîneur : ${esc(m.homeCoach)}</div>` : ''}
        <div class="space-y-0.5">
          ${homeXI.map(p => `<div class="text-[9px] font-medium leading-tight">${esc(p)}</div>`).join('') || '<div class="text-[9px] text-muted">Non renseigné</div>'}
        </div>
        ${homeSubs.length ? `<div class="mt-1.5 pt-1.5 border-t border-[var(--border-card)]"><div class="text-[7px] font-bold text-muted uppercase mb-0.5">Remplaçants</div>${homeSubs.map(p => `<div class="text-[8px] text-muted leading-tight">${esc(p)}</div>`).join('')}</div>` : ''}
      </div>
      <div class="fm-card">
        <div class="text-[8px] font-bold uppercase tracking-wider mb-1.5" style="color:${m.awayColor || 'var(--text-muted)'}">${esc(m.awayName)} — ${esc(m.awayFormation || '4-3-3')}</div>
        ${m.awayCoach ? `<div class="text-[8px] text-muted mb-1.5">Entraîneur : ${esc(m.awayCoach)}</div>` : ''}
        <div class="space-y-0.5">
          ${awayXI.map(p => `<div class="text-[9px] font-medium leading-tight">${esc(p)}</div>`).join('') || '<div class="text-[9px] text-muted">Non renseigné</div>'}
        </div>
        ${awaySubs.length ? `<div class="mt-1.5 pt-1.5 border-t border-[var(--border-card)]"><div class="text-[7px] font-bold text-muted uppercase mb-0.5">Remplaçants</div>${awaySubs.map(p => `<div class="text-[8px] text-muted leading-tight">${esc(p)}</div>`).join('')}</div>` : ''}
      </div>
    </div>

    ${events.length ? `
    <div class="fm-card">
      <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-2">⏱️ Fil du match</div>
      <div class="space-y-1">
        ${events.map(e => `
          <div class="flex items-center gap-2 text-[9px]">
            <span class="font-black w-8 shrink-0">${esc(e.minute)}'</span>
            <span class="shrink-0">${eventIcon(e.type)}</span>
            <span class="font-semibold truncate">${esc(e.player || '')}</span>
            <span class="text-muted text-[8px] ml-auto shrink-0">${esc(e.team === 'home' ? m.homeName : m.awayName)}${e.detail ? ' — ' + esc(e.detail) : ''}</span>
          </div>
        `).join('')}
      </div>
    </div>` : ''}

    <div class="fm-card">
      <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-2">📊 Statistiques</div>
      <div class="space-y-2">
        ${statRows.map(([label, hv, av]) => {
          const h = num(hv), a = num(av), total = h + a;
          const hp = total > 0 ? (h / total) * 100 : 50;
          const ap = total > 0 ? 100 - hp : 50;
          return `
          <div>
            <div class="flex justify-between text-[9px] font-bold mb-0.5">
              <span>${h}</span><span class="text-muted font-semibold">${label}</span><span>${a}</span>
            </div>
            <div class="stat-track">
              <div class="stat-home" style="width:${hp}%"></div>
              <div class="stat-away" style="width:${ap}%"></div>
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>

    ${m.notes ? `
    <div class="fm-card flex-1">
      <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-1.5">📝 Mes notes</div>
      <div class="text-[10px] leading-relaxed">${esc(m.notes).replace(/\n/g, '<br>')}</div>
    </div>` : ''}

    <div class="text-center text-[7px] text-muted pt-1">Mon Carnet de Stade v${APP_VERSION} — Fiche générée le ${new Date().toLocaleDateString('fr-FR')}</div>
  </div>`;
}

function eventIcon(type) {
  const map = { goal: '⚽', assist: '🅰️', yellow: '🟨', red: '🟥', sub: '🔄', var: '📺', pen: '🎯', own: '😅' };
  return map[type] || '•';
}

function openSheet(id) {
  currentSheetId = id;
  switchView('sheet');
}

/* ============================================================
   MODALE FORMULAIRE
   ============================================================ */
function openForm(id) {
  editingId = id;
  pendingEnrich = {};
  const modal = document.getElementById('matchFormModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('formModalTitle').textContent = id ? 'Modifier le match' : 'Nouveau match (ajout individuel)';
  document.getElementById('deleteMatchBtn').classList.toggle('hidden', !id);
  resetForm();
  if (id) fillForm(matches.find(m => m.id === id));
  switchTab('identity');
  document.getElementById('matchSearchResults').innerHTML = '';
  ['matchSearchInput', 'matchSearchDate', 'matchSearchFrom', 'matchSearchTo', 'matchSearchSeason'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  const cs = document.getElementById('matchSearchComp'); if (cs) cs.value = '';
  renderEventsInputs(id ? (matches.find(m => m.id === id).events || []) : []);
}
function closeForm() {
  document.getElementById('matchFormModal').classList.add('hidden');
  document.getElementById('matchFormModal').classList.remove('flex');
  editingId = null;
}

function resetForm() {
  document.getElementById('matchForm').reset();
  document.getElementById('eventsContainer').innerHTML = '';
}

function fillForm(m) {
  if (!m) return;
  const f = document.getElementById('matchForm');
  const fields = ['competition','round','referee','date','time','homeName','homeColor','homeScore','homeHt','homeCoach','awayName','awayColor','awayScore','awayHt','awayCoach','stadium','city','attendance','stand','seat','ticketPrice','homeLineup','awayLineup','homeSubs','awaySubs','rating','notes','statPossHome','statPossAway','statShotsHome','statShotsAway','statSotHome','statSotAway','statCornersHome','statCornersAway','statFoulsHome','statFoulsAway','statOffsidesHome','statOffsidesAway'];
  fields.forEach(name => { if (f.elements[name] && m[name] !== undefined) f.elements[name].value = m[name]; });
  const hf = f.querySelector('[data-lineup-select="home"]'); if (hf && m.homeFormation) hf.value = m.homeFormation;
  const af = f.querySelector('[data-lineup-select="away"]'); if (af && m.awayFormation) af.value = m.awayFormation;
}

function switchTab(tab) {
  document.querySelectorAll('.form-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('[data-tab-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.tabPanel !== tab));
}

function renderEventsInputs(events) {
  const c = document.getElementById('eventsContainer');
  c.innerHTML = '';
  events.forEach((e, i) => c.appendChild(eventRow(e, i)));
  if (!events.length) c.appendChild(eventRow(null, 0));
}

function eventRow(e, i) {
  const div = document.createElement('div');
  div.className = 'event-row';
  div.innerHTML = `
    <input type="text" data-ev="minute" placeholder="Min" value="${e ? esc(e.minute) : ''}" class="px-2 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-card)] text-xs">
    <select data-ev="type" class="px-2 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-card)] text-xs">
      ${['goal','assist','yellow','red','sub','var','pen','own'].map(t => `<option value="${t}" ${e && e.type === t ? 'selected' : ''}>${eventIcon(t)} ${t}</option>`).join('')}
    </select>
    <input type="text" data-ev="player" placeholder="Joueur" value="${e ? esc(e.player) : ''}" class="px-2 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-card)] text-xs">
    <select data-ev="team" class="px-2 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-card)] text-xs">
      <option value="home" ${e && e.team === 'home' ? 'selected' : ''}>Domicile</option>
      <option value="away" ${e && e.team === 'away' ? 'selected' : ''}>Extérieur</option>
    </select>
    <input type="text" data-ev="detail" placeholder="Détail" value="${e ? esc(e.detail) : ''}" class="px-2 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border-card)] text-xs">
    <button type="button" class="ev-remove w-7 h-7 rounded-lg text-xs border border-[var(--border-card)] hover:bg-red-400/20 hover:text-red-400 transition" title="Supprimer">&times;</button>
  `;
  div.querySelector('.ev-remove').addEventListener('click', () => div.remove());
  return div;
}

function collectEvents() {
  const rows = document.querySelectorAll('#eventsContainer .event-row');
  const out = [];
  rows.forEach(r => {
    const minute = r.querySelector('[data-ev="minute"]').value.trim();
    const type = r.querySelector('[data-ev="type"]').value;
    const player = r.querySelector('[data-ev="player"]').value.trim();
    const team = r.querySelector('[data-ev="team"]').value;
    const detail = r.querySelector('[data-ev="detail"]').value.trim();
    if (minute || player || detail) out.push({ minute, type, player, team, detail });
  });
  return out;
}

function saveForm(e) {
  e.preventDefault();
  const f = document.getElementById('matchForm');
  const g = name => f.elements[name] ? f.elements[name].value.trim() : '';
  const data = {
    id: editingId || uid(),
    competition: g('competition'), round: g('round'), referee: g('referee'),
    date: g('date'), time: g('time'),
    homeName: g('homeName'), homeColor: f.elements['homeColor'].value,
    homeScore: g('homeScore') || '0', homeHt: g('homeHt') || '0', homeCoach: g('homeCoach'),
    awayName: g('awayName'), awayColor: f.elements['awayColor'].value,
    awayScore: g('awayScore') || '0', awayHt: g('awayHt') || '0', awayCoach: g('awayCoach'),
    stadium: g('stadium'), city: g('city'), attendance: g('attendance'),
    stand: g('stand'), seat: g('seat'), ticketPrice: g('ticketPrice'),
    homeFormation: f.querySelector('[data-lineup-select="home"]').value,
    awayFormation: f.querySelector('[data-lineup-select="away"]').value,
    homeLineup: g('homeLineup'), awayLineup: g('awayLineup'),
    homeSubs: g('homeSubs'), awaySubs: g('awaySubs'),
    events: collectEvents(),
    statPossHome: g('statPossHome') || '50', statPossAway: g('statPossAway') || '50',
    statShotsHome: g('statShotsHome') || '0', statShotsAway: g('statShotsAway') || '0',
    statSotHome: g('statSotHome') || '0', statSotAway: g('statSotAway') || '0',
    statCornersHome: g('statCornersHome') || '0', statCornersAway: g('statCornersAway') || '0',
    statFoulsHome: g('statFoulsHome') || '0', statFoulsAway: g('statFoulsAway') || '0',
    statOffsidesHome: g('statOffsidesHome') || '0', statOffsidesAway: g('statOffsidesAway') || '0',
    rating: g('rating'), notes: g('notes'),
  };
  if (pendingEnrich.context) data.context = pendingEnrich.context;
  if (editingId) {
    const idx = matches.findIndex(m => m.id === editingId);
    if (idx >= 0) matches[idx] = data;
  } else {
    matches.push(data);
  }
  saveMatches();
  closeForm();
  currentSheetId = data.id;
  renderDashboard(); renderMatchesList(); renderSheetView(); renderStats();
}

function deleteMatch() {
  if (!editingId) return;
  if (!confirm('Supprimer définitivement ce match ?')) return;
  matches = matches.filter(m => m.id !== editingId);
  saveMatches();
  closeForm();
  if (currentSheetId === editingId) currentSheetId = matches.length ? matches[matches.length - 1].id : null;
  renderDashboard(); renderMatchesList(); renderSheetView(); renderStats();
}

/* ============================================================
   IMPORT / EXPORT / IMPRESSION
   ============================================================ */
/* ---------- Export Excel : générateur XLSX autonome (aucune librairie, fonctionne hors-ligne) ---------- */
let _crcTable = null;
function crc32(bytes) {
  if (!_crcTable) {
    _crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      _crcTable[n] = c >>> 0;
    }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = _crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  files.forEach(f => {
    const nameB = enc.encode(f.name);
    const dataB = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(dataB);
    const lh = new Uint8Array(30 + nameB.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataB.length, true);
    lv.setUint32(22, dataB.length, true);
    lv.setUint16(26, nameB.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameB, 30);
    parts.push(lh, dataB);
    const ch = new Uint8Array(46 + nameB.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataB.length, true);
    cv.setUint32(24, dataB.length, true);
    cv.setUint16(28, nameB.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameB, 46);
    central.push(ch);
    offset += lh.length + dataB.length;
  });
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new Blob(parts.concat(central, [eocd]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}
function xlCol(n) {
  let s = '';
  n = n + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function xlSheetXml(rows, widths) {
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
  if (widths && widths.length) {
    x += '<cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>';
  }
  x += '<sheetData>';
  rows.forEach((row, ri) => {
    x += '<row r="' + (ri + 1) + '">';
    (row || []).forEach((v, ci) => {
      if (v === null || v === undefined || v === '') return;
      const ref = xlCol(ci) + (ri + 1);
      const style = ri === 0 ? ' s="1"' : '';
      if (typeof v === 'number' && isFinite(v)) x += '<c r="' + ref + '"' + style + '><v>' + v + '</v></c>';
      else x += '<c r="' + ref + '"' + style + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
    });
    x += '</row>';
  });
  x += '</sheetData></worksheet>';
  return x;
}
function buildXlsx(sheets) {
  const W = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const RID = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = [];
  let ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
  sheets.forEach((s, i) => {
    ct += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
  });
  ct += '</Types>';
  files.push({ name: '[Content_Types].xml', data: ct });
  files.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="' + RID + '/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>' });
  let wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + W + '" xmlns:r="' + RID + '"><sheets>';
  sheets.forEach((s, i) => { wb += '<sheet name="' + xmlEsc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; });
  wb += '</sheets></workbook>';
  files.push({ name: 'xl/workbook.xml', data: wb });
  let rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  sheets.forEach((s, i) => { rels += '<Relationship Id="rId' + (i + 1) + '" Type="' + RID + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; });
  rels += '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + RID + '/styles" Target="styles.xml"/>';
  rels += '</Relationships>';
  files.push({ name: 'xl/_rels/workbook.xml.rels', data: rels });
  files.push({ name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="' + W + '">'
    + '<fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>' });
  sheets.forEach((s, i) => { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: xlSheetXml(s.rows, s.widths) }); });
  return zipStore(files);
}
function xlNum(v) {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v).replace(',', '.').trim();
  const n = Number(s);
  return isFinite(n) && s !== '' ? n : String(v);
}
function xlList(v) {
  return String(v || '').split(/[\n\r,;]+/).map(s => s.trim()).filter(Boolean).join(', ');
}
async function exportExcel() {
  if (!matches || !matches.length) { alert('Aucun match enregistré pour le moment.'); return; }
  const list = matches.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const head = ['Date', 'Heure', 'Compétition', 'Tour / Journée', 'Arbitre',
    'Équipe domicile', 'Score domicile', 'Mi-temps domicile', 'Entraîneur domicile', 'Formation domicile',
    'Équipe extérieure', 'Score extérieure', 'Mi-temps extérieure', 'Entraîneur extérieur', 'Formation extérieure',
    'Stade', 'Ville', 'Affluence', 'Tribune', 'Place', 'Prix billet (€)',
    'Note du match', 'Ressenti / souvenirs',
    'Possession dom. (%)', 'Possession ext. (%)', 'Tirs dom.', 'Tirs ext.', 'Tirs cadrés dom.', 'Tirs cadrés ext.',
    'Corners dom.', 'Corners ext.', 'Fautes dom.', 'Fautes ext.', 'Hors-jeu dom.', 'Hors-jeu ext.',
    'Composition domicile', 'Remplaçants domicile', 'Composition extérieure', 'Remplaçants extérieurs', 'ID'];
  const rows = [head];
  list.forEach(m => {
    rows.push([
      m.date || '', (m.time || '').slice(0, 5), m.competition || '', m.round || '', m.referee || '',
      m.homeName || '', xlNum(m.homeScore), xlNum(m.homeHt), m.homeCoach || '', m.homeFormation || '',
      m.awayName || '', xlNum(m.awayScore), xlNum(m.awayHt), m.awayCoach || '', m.awayFormation || '',
      m.stadium || '', m.city || '', xlNum(m.attendance), m.stand || '', m.seat || '', xlNum(m.ticketPrice),
      xlNum(m.rating), xlList(m.notes),
      xlNum(m.statPossHome), xlNum(m.statPossAway), xlNum(m.statShotsHome), xlNum(m.statShotsAway),
      xlNum(m.statSotHome), xlNum(m.statSotAway), xlNum(m.statCornersHome), xlNum(m.statCornersAway),
      xlNum(m.statFoulsHome), xlNum(m.statFoulsAway), xlNum(m.statOffsidesHome), xlNum(m.statOffsidesAway),
      xlList(m.homeLineup), xlList(m.homeSubs), xlList(m.awayLineup), xlList(m.awaySubs), m.id || '',
    ]);
  });
  const widths = [11, 7, 20, 14, 18, 20, 8, 8, 18, 12, 20, 8, 8, 18, 12, 22, 14, 9, 10, 8, 10, 8, 34,
    9, 9, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 40, 30, 40, 30, 14];

  const evHead = ['Date', 'Compétition', 'Match', 'Minute', 'Type', 'Équipe', 'Joueur', 'Détail'];
  const evRows = [evHead];
  list.forEach(m => {
    (m.events || []).forEach(e => {
      evRows.push([m.date || '', m.competition || '', (m.homeName || '') + ' - ' + (m.awayName || ''),
        String(e.minute || ''), String(e.type || ''), e.team === 'away' ? (m.awayName || 'extérieur') : (m.homeName || 'domicile'),
        e.player || '', e.detail || '']);
    });
  });

  const joues = list.filter(m => m.homeScore !== '' && m.homeScore !== undefined);
  const buts = list.reduce((n, m) => n + (parseInt(m.homeScore, 10) || 0) + (parseInt(m.awayScore, 10) || 0), 0);
  const notes = list.map(m => parseFloat(String(m.rating || '').replace(',', '.'))).filter(n => isFinite(n) && n > 0);
  const prix = list.map(m => parseFloat(String(m.ticketPrice || '').replace(',', '.'))).filter(n => isFinite(n));
  const stades = new Set(list.map(m => normalizeStr(m.stadium || '')).filter(Boolean));
  const villes = new Set(list.map(m => normalizeStr(m.city || '')).filter(Boolean));
  const comps = new Set(list.map(m => normalizeStr(m.competition || '')).filter(Boolean));
  const bilanRows = [
    ['Indicateur', 'Valeur'],
    ['Matchs enregistrés', list.length],
    ['Matchs avec score', joues.length],
    ['Buts vus au total', buts],
    ['Moyenne de buts par match', list.length ? Math.round((buts / list.length) * 100) / 100 : 0],
    ['Stades différents', stades.size],
    ['Villes différentes', villes.size],
    ['Compétitions différentes', comps.size],
    ['Note moyenne du match (sur 10)', notes.length ? Math.round((notes.reduce((a, b) => a + b, 0) / notes.length) * 10) / 10 : ''],
    ['Total dépensé en billets (€)', Math.round(prix.reduce((a, b) => a + b, 0) * 100) / 100],
    ['Événements saisis (buts, cartons…)', evRows.length - 1],
    ['Premier match', list.length ? (list[0].date || '') : ''],
    ['Dernier match', list.length ? (list[list.length - 1].date || '') : ''],
    ['Export généré le', new Date().toLocaleString('fr-FR')],
    ['Application', 'Mon Carnet de Stade v' + (typeof APP_VERSION !== 'undefined' ? APP_VERSION : '')],
  ];

  const blob = buildXlsx([
    { name: 'Matchs', rows, widths },
    { name: 'Evenements', rows: evRows, widths: [11, 18, 34, 8, 10, 18, 20, 26] },
    { name: 'Bilan', rows: bilanRows, widths: [32, 22] },
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'carnet-de-stade-' + stamp + '.xlsx';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  dbg('export Excel : ' + list.length + ' match(s), ' + (evRows.length - 1) + ' événement(s)');
}

function exportJson() {
  const blob = new Blob([JSON.stringify(matches, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'carnet-de-stade.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function askImportMode(count) {
  return new Promise(resolve => {
    const modal = document.getElementById('importModal');
    const txt = document.getElementById('importModalText');
    const bMerge = document.getElementById('importMergeBtn');
    const bReplace = document.getElementById('importReplaceBtn');
    const bCancel = document.getElementById('importCancelBtn');
    if (!modal || !txt || !bMerge || !bReplace || !bCancel) {
      resolve(confirm('Le fichier contient ' + count + ' match(s). Remplacer tout le carnet actuel (' + matches.length + ' match(s)) ?'));
      return;
    }
    txt.textContent = 'Le fichier contient ' + count + ' match(s), ton carnet en compte ' + matches.length
      + '. « Fusionner » ajoute les nouveaux matchs et ignore les doublons (même date et mêmes équipes), sans rien perdre.';
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    const done = mode => { modal.classList.add('hidden'); modal.classList.remove('flex'); resolve(mode); };
    bMerge.onclick = () => done('merge');
    bReplace.onclick = () => done('replace');
    bCancel.onclick = () => done('cancel');
  });
}
function importPairKey(m) {
  return matchPairKey({ strHomeTeam: (m && m.homeName) || '', strAwayTeam: (m && m.awayName) || '' }) + '|' + ((m && m.date) || '');
}
function mergeImported(list) {
  let added = 0, updated = 0, skipped = 0;
  const existingKeys = {};
  matches.forEach(m => { existingKeys[importPairKey(m)] = true; });
  (list || []).forEach(m => {
    if (!m || typeof m !== 'object' || (!m.homeName && !m.awayName)) { skipped++; return; }
    if (!m.id) m.id = uid();
    const idx = matches.findIndex(x => x.id === m.id);
    if (idx >= 0) { matches[idx] = m; updated++; return; }
    const key = importPairKey(m);
    if (existingKeys[key]) { skipped++; return; }
    existingKeys[key] = true;
    matches.push(m);
    added++;
  });
  saveMatches();
  renderDashboard(); renderMatchesList(); renderSheetView(); renderStats(); renderStoragePanel();
  return { added: added, updated: updated, skipped: skipped };
}
function importJson(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data)) { alert('Format JSON invalide.'); return; }
      const mode = await askImportMode(data.length);
      if (mode === 'cancel') return;
      if (mode === 'replace') {
        if (!confirm('Remplacer les ' + matches.length + ' match(s) du carnet par les ' + data.length + ' du fichier ? Cette action est définitive.')) return;
        matches = data;
        saveMatches();
        renderDashboard(); renderMatchesList(); renderSheetView(); renderStats(); renderStoragePanel();
        alert(data.length + ' match(s) importés (remplacement complet).');
        return;
      }
      const res = mergeImported(data);
      alert('Fusion terminée : ' + res.added + ' match(s) ajouté(s), ' + res.updated + ' mis à jour, ' + res.skipped + ' ignoré(s).');
    } catch (e) { alert('Erreur de lecture du fichier JSON.'); }
  };
  reader.readAsText(file);
}

function printAll() {
  const container = document.getElementById('printAllContainer');
  container.innerHTML = matches.map(m => buildA4Sheet(m)).join('');
  document.body.classList.add('printing-all');
  setTimeout(() => { window.print(); document.body.classList.remove('printing-all'); }, 100);
}

function printSingle() {
  if (!currentSheetId) return;
  window.print();
}

/* ============================================================
   INITIALISATION
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  loadMatches();
  initDb();
  askPersistStorage();
  const xlsBtn = document.getElementById('exportExcelBtn');
  if (xlsBtn) xlsBtn.addEventListener('click', exportExcel);
  initTheme();

  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
  document.getElementById('debugToggleBtn').addEventListener('click', () => {
    const p = document.getElementById('debugPanel');
    p.style.display = p.style.display === 'none' ? 'block' : 'none';
  });
  document.getElementById('clearCacheBtn').addEventListener('click', async () => {
    if (!confirm('Vider le cache et recharger la dernière version ?')) return;
    try { if ('serviceWorker' in navigator) { const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.unregister(); } } catch (e) {}
    try { if (window.caches) { const ks = await caches.keys(); for (const k of ks) await caches.delete(k); } } catch (e) {}
    localStorage.removeItem(THEME_KEY);
    location.reload(true);
  });
  document.getElementById('openFormNewBtn').addEventListener('click', () => openForm(null));
  document.getElementById('closeFormModalBtn').addEventListener('click', closeForm);
  document.getElementById('cancelFormBtn').addEventListener('click', closeForm);
  document.getElementById('deleteMatchBtn').addEventListener('click', deleteMatch);
  document.getElementById('matchSearchBtn').addEventListener('click', searchRealMatches);
  document.getElementById('matchSearchInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); searchRealMatches(); } });
  const compSel = document.getElementById('matchSearchComp');
  if (compSel) compSel.innerHTML = '<option value="">Toutes les compétitions</option>'
    + TSDB_LEAGUES.map(l => '<option value="' + l.id + '">' + esc(l.label) + '</option>').join('')
    + ESPN_COMPETITIONS.map(c => '<option value="' + c.slug + '">' + esc(c.label) + '</option>').join('');
  const seasonSel = document.getElementById('matchSearchSeason');
  if (seasonSel) {
    const yNow = new Date().getFullYear();
    let opts = '<option value="">Saison auto (date ou en cours)</option>';
    for (let y = yNow; y >= 2012; y--) opts += '<option value="' + y + '">' + y + '-' + (y + 1) + '</option>';
    seasonSel.innerHTML = opts;
  }
  const keyInput = document.getElementById('matchSearchApiKey');
  if (keyInput) {
    keyInput.value = localStorage.getItem('fd_api_key') || '';
    keyInput.addEventListener('change', () => localStorage.setItem('fd_api_key', keyInput.value.trim()));
  }
  document.getElementById('matchForm').addEventListener('submit', saveForm);
  document.getElementById('addEventBtn').addEventListener('click', () => {
    document.getElementById('eventsContainer').appendChild(eventRow(null, 0));
  });
  document.getElementById('exportJsonBtn').addEventListener('click', exportJson);
  document.getElementById('importJsonInput').addEventListener('change', e => {
    if (e.target.files[0]) importJson(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('importExcelInput').addEventListener('change', e => {
    if (e.target.files[0]) importExcelFile(e.target.files[0]);
    e.target.value = '';
  });
  document.getElementById('printAllFromDashBtn').addEventListener('click', printAll);
  document.getElementById('printAllFromListBtn').addEventListener('click', printAll);
  document.getElementById('printAllFromSheetBtn').addEventListener('click', printAll);
  document.getElementById('printSingleBtn').addEventListener('click', printSingle);
  document.getElementById('editCurrentMatchBtn').addEventListener('click', () => { if (currentSheetId) openForm(currentSheetId); });
  document.getElementById('sheetMatchSelect').addEventListener('change', e => { currentSheetId = e.target.value; renderActiveSheet(); });
  document.getElementById('searchInput').addEventListener('input', renderMatchesList);
  document.getElementById('filterCompetition').addEventListener('change', renderMatchesList);
  document.getElementById('filterTeam').addEventListener('change', renderMatchesList);
  document.getElementById('filterStadium').addEventListener('change', renderMatchesList);

  document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => switchView(b.dataset.nav)));
  document.querySelectorAll('.form-tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  if (!matches.length) {
    matches = [demoMatch()];
    saveMatches();
  }
  if (matches.length) currentSheetId = matches[matches.length - 1].id;

  const vEl = document.getElementById('appVersion');
  if (vEl) vEl.textContent = 'v' + APP_VERSION;
  const vEl2 = document.getElementById('appVersionTitle');
  if (vEl2) vEl2.textContent = 'v' + APP_VERSION;

  switchView('dashboard');
});

function demoMatch() {
  return {
    id: uid(),
    competition: 'Ligue 1',
    round: 'Journée 26 • Le Classique',
    referee: 'Clément Turpin',
    date: '2025-03-16',
    time: '20:45',
    homeName: 'Paris SG',
    homeColor: '#004170',
    homeScore: '3',
    homeHt: '1',
    homeCoach: 'Luis Enrique',
    awayName: 'Olympique de Marseille',
    awayColor: '#2FAEE0',
    awayScore: '1',
    awayHt: '1',
    awayCoach: 'Roberto De Zerbi',
    stadium: 'Parc des Princes',
    city: 'Paris',
    attendance: '47 511',
    stand: 'Virage Boulogne',
    seat: 'Rang 14, siège 22',
    ticketPrice: '85',
    homeFormation: '4-3-3',
    awayFormation: '4-2-3-1',
    homeLineup: 'Unai Simón\nAchraf Hakimi — Marquinhos — Willian Pacho — Nuno Mendes\nVitinha — João Neves — Fabián Ruiz\nOusmane Dembélé — Bradley Barcola — Désiré Doué',
    awayLineup: 'Pau López\nPol Lirola — Leonardo Balerdi — Chancel Mbemba — Ulisses Garcia\nValentin Carboni — Luis Henrique\nJonathan Rowe — Amine Gouiri — Luis Henrique\nAdrien Rabiot',
    homeSubs: 'Gianluigi Donnarumma\nPresnel Kimpembe\nLee Kang-in',
    awaySubs: 'Brice Samba\nBilal Nadir\nNeal Maupay',
    events: [
      { minute: '23', type: 'goal', player: 'Ousmane Dembélé', team: 'home', detail: 'Frappe croisée après un une-deux' },
      { minute: '41', type: 'goal', player: 'Amine Gouiri', team: 'away', detail: 'Penalty transformé' },
      { minute: '58', type: 'yellow', player: 'Leonardo Balerdi', team: 'away', detail: 'Tacle par derrière' },
      { minute: '67', type: 'sub', player: 'Désiré Doué → Lee Kang-in', team: 'home', detail: '' },
      { minute: '74', type: 'goal', player: 'Bradley Barcola', team: 'home', detail: 'Tête sur corner' },
      { minute: '82', type: 'goal', player: 'Vitinha', team: 'home', detail: 'Reprise de volée' },
      { minute: '89', type: 'red', player: 'Chancel Mbemba', team: 'away', detail: 'Second jaune' },
    ],
    statPossHome: '58', statPossAway: '42',
    statShotsHome: '18', statShotsAway: '9',
    statSotHome: '7', statSotAway: '4',
    statCornersHome: '8', statCornersAway: '3',
    statFoulsHome: '9', statFoulsAway: '14',
    statOffsidesHome: '2', statOffsidesAway: '3',
    rating: '9',
    notes: 'Ambiance électrique au Virage Boulogne. Le but de Barcola sur corner a fait trembler tout le stade. Dembélé encore décisif. Match référence de la saison !',
  };
}
