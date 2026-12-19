/* ============================================================
   Mon Carnet de Stade — Logique applicative
   ============================================================ */

const STORAGE_KEY = 'carnetDeStade_matches_v1';
const THEME_KEY = 'carnetDeStade_theme';

let matches = [];
let editingId = null;
let currentView = 'dashboard';
let currentSheetId = null;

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

/* ---------- Persistance ---------- */
function loadMatches() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    matches = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(matches)) matches = [];
  } catch (e) { matches = []; }
}
function saveMatches() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(matches));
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
  document.getElementById('viewDashboard').classList.toggle('hidden', view !== 'dashboard');
  document.getElementById('viewMatches').classList.toggle('hidden', view !== 'matches');
  document.getElementById('viewSheet').classList.toggle('hidden', view !== 'sheet');
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.nav === view);
  });
  if (view === 'dashboard') renderDashboard();
  if (view === 'matches') renderMatchesList();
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

  // Équipes les plus vues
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

  // Stades & compétitions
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

  // Meilleur match (note la plus haute, puis plus de buts)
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
  `).join('') : '<div class="col-span-full ui-card p-8 text-center text-muted text-sm">Aucun match trouvé. <button onclick="openForm(null)" class="text-accent font-bold underline">Ajouter un match</button></div>';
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
   FICHE A4 (style FotMob)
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

function buildA4Sheet(m) {
  const homeGoals = num(m.homeScore), awayGoals = num(m.awayScore);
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
    <!-- En-tête compétition -->
    <div class="fm-card flex items-center justify-between">
      <div>
        <div class="text-[9px] font-bold text-muted uppercase tracking-widest">${esc(m.competition || 'Match amical')}${m.round ? ' • ' + esc(m.round) : ''}</div>
        <div class="text-[10px] text-muted mt-0.5">${fmtDate(m.date)}${m.time ? ' à ' + esc(m.time) : ''}${m.weather ? ' • ' + esc(m.weather) : ''}</div>
      </div>
      ${m.rating ? `<div class="text-right"><div class="text-lg font-black text-accent">${esc(m.rating)}<span class="text-xs text-muted">/10</span></div><div class="text-[8px] text-muted uppercase">Ma note</div></div>` : ''}
    </div>

    <!-- Scoreboard -->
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

    <!-- Infos stade & arbitre -->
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

    <!-- Compositions -->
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

    <!-- Fil du match -->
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

    <!-- Statistiques -->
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

    <!-- Notes -->
    ${m.notes ? `
    <div class="fm-card flex-1">
      <div class="text-[8px] font-bold text-muted uppercase tracking-wider mb-1.5">📝 Mes notes</div>
      <div class="text-[10px] leading-relaxed">${esc(m.notes).replace(/\n/g, '<br>')}</div>
    </div>` : ''}

    <!-- Footer -->
    <div class="text-center text-[7px] text-muted pt-1">Mon Carnet de Stade — Fiche générée le ${new Date().toLocaleDateString('fr-FR')}</div>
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
  const modal = document.getElementById('matchFormModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('formModalTitle').textContent = id ? 'Modifier le match' : 'Nouveau match';
  document.getElementById('deleteMatchBtn').classList.toggle('hidden', !id);
  resetForm();
  if (id) fillForm(matches.find(m => m.id === id));
  switchTab('identity');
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
  const fields = ['competition','round','referee','date','time','weather','homeName','homeColor','homeScore','homeHt','homeCoach','awayName','awayColor','awayScore','awayHt','awayCoach','stadium','city','attendance','stand','seat','ticketPrice','homeLineup','awayLineup','homeSubs','awaySubs','rating','notes','statPossHome','statPossAway','statShotsHome','statShotsAway','statSotHome','statSotAway','statCornersHome','statCornersAway','statFoulsHome','statFoulsAway','statOffsidesHome','statOffsidesAway'];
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
    competition: g('competition'),
    round: g('round'),
    referee: g('referee'),
    date: g('date'),
    time: g('time'),
    weather: g('weather'),
    homeName: g('homeName'),
    homeColor: f.elements['homeColor'].value,
    homeScore: g('homeScore') || '0',
    homeHt: g('homeHt') || '0',
    homeCoach: g('homeCoach'),
    awayName: g('awayName'),
    awayColor: f.elements['awayColor'].value,
    awayScore: g('awayScore') || '0',
    awayHt: g('awayHt') || '0',
    awayCoach: g('awayCoach'),
    stadium: g('stadium'),
    city: g('city'),
    attendance: g('attendance'),
    stand: g('stand'),
    seat: g('seat'),
    ticketPrice: g('ticketPrice'),
    homeFormation: f.querySelector('[data-lineup-select="home"]').value,
    awayFormation: f.querySelector('[data-lineup-select="away"]').value,
    homeLineup: g('homeLineup'),
    awayLineup: g('awayLineup'),
    homeSubs: g('homeSubs'),
    awaySubs: g('awaySubs'),
    events: collectEvents(),
    statPossHome: g('statPossHome') || '50',
    statPossAway: g('statPossAway') || '50',
    statShotsHome: g('statShotsHome') || '0',
    statShotsAway: g('statShotsAway') || '0',
    statSotHome: g('statSotHome') || '0',
    statSotAway: g('statSotAway') || '0',
    statCornersHome: g('statCornersHome') || '0',
    statCornersAway: g('statCornersAway') || '0',
    statFoulsHome: g('statFoulsHome') || '0',
    statFoulsAway: g('statFoulsAway') || '0',
    statOffsidesHome: g('statOffsidesHome') || '0',
    statOffsidesAway: g('statOffsidesAway') || '0',
    rating: g('rating'),
    notes: g('notes'),
  };
  if (editingId) {
    const idx = matches.findIndex(m => m.id === editingId);
    if (idx >= 0) matches[idx] = data;
  } else {
    matches.push(data);
  }
  saveMatches();
  closeForm();
  currentSheetId = data.id;
  renderDashboard();
  renderMatchesList();
  renderSheetView();
}

function deleteMatch() {
  if (!editingId) return;
  if (!confirm('Supprimer définitivement ce match ?')) return;
  matches = matches.filter(m => m.id !== editingId);
  saveMatches();
  closeForm();
  if (currentSheetId === editingId) currentSheetId = matches.length ? matches[matches.length - 1].id : null;
  renderDashboard();
  renderMatchesList();
  renderSheetView();
}

/* ============================================================
   IMPORT / EXPORT / IMPRESSION
   ============================================================ */
function exportJson() {
  const blob = new Blob([JSON.stringify(matches, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'carnet-de-stade.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (Array.isArray(data)) {
        matches = data;
        saveMatches();
        renderDashboard();
        renderMatchesList();
        renderSheetView();
      } else { alert('Format JSON invalide.'); }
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
  initTheme();

  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
  document.getElementById('openFormNewBtn').addEventListener('click', () => openForm(null));
  document.getElementById('closeFormModalBtn').addEventListener('click', closeForm);
  document.getElementById('cancelFormBtn').addEventListener('click', closeForm);
  document.getElementById('deleteMatchBtn').addEventListener('click', deleteMatch);
  document.getElementById('matchForm').addEventListener('submit', saveForm);
  document.getElementById('addEventBtn').addEventListener('click', () => {
    document.getElementById('eventsContainer').appendChild(eventRow(null, 0));
  });
  document.getElementById('exportJsonBtn').addEventListener('click', exportJson);
  document.getElementById('importJsonInput').addEventListener('change', e => {
    if (e.target.files[0]) importJson(e.target.files[0]);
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

  // Données de démonstration si aucun match
  if (!matches.length) {
    matches = [demoMatch()];
    saveMatches();
  }
  if (matches.length) currentSheetId = matches[matches.length - 1].id;

  switchView('dashboard');
});

function demoMatch() {
  return {
    id: uid(),
    competition: 'Ligue 1 Uber Eats',
    round: 'Journée 26 • Le Classique',
    referee: 'Clément Turpin',
    date: '2025-03-16',
    time: '20:45',
    weather: '🌙 12°C, frais',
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
      { minute: '82', type: 'goal', player: 'Vitinha', team: 'home', detail: ' reprise de volée' },
      { minute: '89', type: 'red', player: 'Chancel Mbemba', team: 'away', detail: 'Second jaune' },
    ],
    statPossHome: '58',
    statPossAway: '42',
    statShotsHome: '18',
    statShotsAway: '9',
    statSotHome: '7',
    statSotAway: '4',
    statCornersHome: '8',
    statCornersAway: '3',
    statFoulsHome: '9',
    statFoulsAway: '14',
    statOffsidesHome: '2',
    statOffsidesAway: '3',
    rating: '9',
    notes: 'Ambiance électrique au Virage Boulogne. Le but de Barcola sur corner a fait trembler tout le stade. Dembélé encore décisif. Match référence de la saison !',
  };
}
