/* ============================================================
   Analyse avancée et tableaux croisés dynamiques
   ============================================================ */

const STATS_DIMENSIONS = {
  competition: { label: 'Compétition', value: m => m.competition || 'Match amical' },
  season: { label: 'Saison', value: m => statsSeason(m) },
  year: { label: 'Année', value: m => (m.date || '').slice(0, 4) || 'Sans date' },
  stadium: { label: 'Stade', value: m => m.stadium || 'Non renseigné' },
  city: { label: 'Ville', value: m => m.city || 'Non renseignée' },
  homeTeam: { label: 'Équipe domicile', value: m => m.homeName || 'Non renseignée' },
  awayTeam: { label: 'Équipe extérieur', value: m => m.awayName || 'Non renseignée' },
  referee: { label: 'Arbitre', value: m => m.referee || 'Non renseigné' },
  rating: {
    label: 'Note',
    value: m => {
      const rating = statsNumber(m.rating);
      return rating === null ? 'Non notée' : String(Math.round(rating));
    }
  }
};

const STATS_METRICS = {
  count: { label: 'Matchs', aggregate: 'count' },
  goals: {
    label: 'Buts', aggregate: 'sum',
    value: m => (statsNumber(m.homeScore) || 0) + (statsNumber(m.awayScore) || 0)
  },
  avgRating: {
    label: 'Note moyenne', aggregate: 'avg',
    value: m => statsNumber(m.rating)
  },
  avgAttendance: {
    label: 'Affluence moyenne', aggregate: 'avg',
    value: m => statsNumber(m.attendance)
  },
  ticketTotal: {
    label: 'Billets (€)', aggregate: 'sum',
    value: m => statsNumber(m.ticketPrice)
  },
  shots: {
    label: 'Tirs', aggregate: 'sum',
    value: m => (statsNumber(m.statShotsHome) || 0) + (statsNumber(m.statShotsAway) || 0)
  },
  sot: {
    label: 'Tirs cadrés', aggregate: 'sum',
    value: m => (statsNumber(m.statSotHome) || 0) + (statsNumber(m.statSotAway) || 0)
  },
  corners: {
    label: 'Corners', aggregate: 'sum',
    value: m => (statsNumber(m.statCornersHome) || 0) + (statsNumber(m.statCornersAway) || 0)
  }
};

let statsPivotState = {
  row: 'competition',
  col: 'season',
  metric: 'count',
  filters: { q: '', competition: '', team: '', stadium: '', season: '' },
  drill: null
};

function statsNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return isFinite(value) ? value : null;
  let cleaned = String(value).replace(/[^0-9,.-]/g, '');
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    else cleaned = cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  }
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  const parsed = parseFloat(cleaned);
  return isFinite(parsed) ? parsed : null;
}

function statsSeason(match) {
  const date = String(match.date || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return 'Sans date';
  const year = parseInt(date.slice(0, 4), 10);
  const month = parseInt(date.slice(5, 7), 10);
  if (!year || !month) return 'Sans date';
  return month >= 7 ? year + '/' + (year + 1) : (year - 1) + '/' + year;
}

function statsDimensionValue(key, match) {
  const dimension = STATS_DIMENSIONS[key];
  return dimension ? dimension.value(match) : '';
}

function statsCompareValues(a, b) {
  const aEmpty = /^(Sans|Non)/.test(a);
  const bEmpty = /^(Sans|Non)/.test(b);
  if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
  return String(a).localeCompare(String(b), 'fr', { numeric: true });
}

function statsFilteredMatches() {
  const filters = statsPivotState.filters;
  const query = filters.q.trim().toLowerCase();
  return matches.filter(match => {
    if (filters.competition && statsDimensionValue('competition', match) !== filters.competition) return false;
    if (filters.team && match.homeName !== filters.team && match.awayName !== filters.team) return false;
    if (filters.stadium && statsDimensionValue('stadium', match) !== filters.stadium) return false;
    if (filters.season && statsSeason(match) !== filters.season) return false;
    if (query) {
      const haystack = [
        match.homeName, match.awayName, match.stadium, match.city, match.competition,
        match.referee, match.homeCoach, match.awayCoach, match.homeLineup,
        match.awayLineup, match.notes
      ].join(' ').toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function statsAggregate(list, metricKey) {
  const metric = STATS_METRICS[metricKey] || STATS_METRICS.count;
  if (metric.aggregate === 'count') return list.length;
  const values = list.map(metric.value).filter(value => value !== null && value !== undefined && isFinite(value));
  if (!values.length) return null;
  if (metric.aggregate === 'avg') return values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + value, 0);
}

function statsFormatMetric(metricKey, value) {
  if (value === null || value === undefined || !isFinite(value)) return '-';
  if (metricKey === 'avgRating') return value.toFixed(1).replace('.', ',') + '/10';
  if (metricKey === 'ticketTotal') return value.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
  if (metricKey === 'avgAttendance') return Math.round(value).toLocaleString('fr-FR');
  return Math.round(value).toLocaleString('fr-FR');
}

function statsFillSelect(id, values, current, allLabel) {
  const element = document.getElementById(id);
  if (!element) return;
  const unique = [...new Set(values.concat(current ? [current] : []))].filter(Boolean).sort(statsCompareValues);
  element.innerHTML = '<option value="">' + allLabel + '</option>' + unique.map(value =>
    '<option value="' + esc(value) + '" ' + (value === current ? 'selected' : '') + '>' + esc(value) + '</option>'
  ).join('');
  element.value = current || '';
}

function populateStatsFilters() {
  const filters = statsPivotState.filters;
  const competitions = matches.map(match => statsDimensionValue('competition', match));
  const teams = matches.flatMap(match => [match.homeName, match.awayName]).filter(Boolean);
  const stadiums = matches.map(match => statsDimensionValue('stadium', match));
  const seasons = matches.map(statsSeason);
  statsFillSelect('statsFilterCompetition', competitions, filters.competition, 'Toutes les compétitions');
  statsFillSelect('statsFilterTeam', teams, filters.team, 'Toutes les équipes');
  statsFillSelect('statsFilterStadium', stadiums, filters.stadium, 'Tous les stades');
  statsFillSelect('statsFilterSeason', seasons, filters.season, 'Toutes les saisons');
  const search = document.getElementById('statsFilterSearch');
  if (search && search.value !== filters.q) search.value = filters.q;
}

function syncStatsPivotControls() {
  const rows = document.getElementById('statsPivotRows');
  const cols = document.getElementById('statsPivotCols');
  const metric = document.getElementById('statsPivotMetric');
  if (rows) rows.value = statsPivotState.row;
  if (cols) cols.value = statsPivotState.col;
  if (metric) metric.value = statsPivotState.metric;
}

function statsFilterChanged() {
  statsPivotState.filters = {
    q: (document.getElementById('statsFilterSearch') || {}).value || '',
    competition: (document.getElementById('statsFilterCompetition') || {}).value || '',
    team: (document.getElementById('statsFilterTeam') || {}).value || '',
    stadium: (document.getElementById('statsFilterStadium') || {}).value || '',
    season: (document.getElementById('statsFilterSeason') || {}).value || ''
  };
  statsPivotState.drill = null;
  renderStats();
}

function statsPivotChanged() {
  statsPivotState.row = (document.getElementById('statsPivotRows') || {}).value || 'competition';
  statsPivotState.col = (document.getElementById('statsPivotCols') || {}).value || 'season';
  statsPivotState.metric = (document.getElementById('statsPivotMetric') || {}).value || 'count';
  statsPivotState.drill = null;
  renderStats();
}

function resetStatsFilters() {
  statsPivotState.filters = { q: '', competition: '', team: '', stadium: '', season: '' };
  statsPivotState.drill = null;
  ['statsFilterSearch', 'statsFilterCompetition', 'statsFilterTeam', 'statsFilterStadium', 'statsFilterSeason'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.value = '';
  });
  renderStats();
}

function statsDrillMatches() {
  const drill = statsPivotState.drill;
  if (!drill) return [];
  const list = statsFilteredMatches();
  if (drill.mode === 'dimension') {
    return list.filter(match => statsDimensionValue(drill.dimension, match) === drill.value);
  }
  return list.filter(match => {
    const rowMatch = drill.rowValue === '__TOUT__' || statsDimensionValue(drill.rowKey, match) === drill.rowValue;
    const colMatch = drill.colValue === '__TOUT__' || statsDimensionValue(drill.colKey, match) === drill.colValue;
    return rowMatch && colMatch;
  });
}

function statsDrillTitle() {
  const drill = statsPivotState.drill;
  if (!drill) return '';
  if (drill.mode === 'dimension') {
    return STATS_DIMENSIONS[drill.dimension].label + ' : ' + drill.value;
  }
  const rowLabel = drill.rowValue === '__TOUT__' ? 'Tous' : drill.rowValue;
  const colLabel = drill.colValue === '__TOUT__' ? 'Tous' : drill.colValue;
  return STATS_DIMENSIONS[drill.rowKey].label + ' : ' + rowLabel + ' • ' + STATS_DIMENSIONS[drill.colKey].label + ' : ' + colLabel;
}

function renderStatsDrill() {
  const panel = document.getElementById('statsDrillPanel');
  if (!panel) return;
  if (!statsPivotState.drill) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }
  const list = statsDrillMatches().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  panel.innerHTML = `
    <div class="flex items-start justify-between gap-3 mb-3">
      <div>
        <h3 class="text-sm font-black">🔎 ${esc(statsDrillTitle())}</h3>
        <p class="text-[11px] text-muted mt-1">${list.length} match(s) dans cette sélection. Clique sur un match pour ouvrir sa fiche.</p>
      </div>
      <button type="button" data-stats-close-drill="1" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-[var(--border-card)] hover:border-[var(--accent)] transition">Fermer</button>
    </div>
    <div class="max-h-96 overflow-y-auto space-y-2">
      ${list.length ? list.map(match => `
        <button type="button" onclick="openSheet('${esc(match.id)}')" class="w-full text-left ui-card p-3 hover:border-[var(--accent)] transition">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold truncate">${esc(match.homeName)} ${esc(match.homeScore)} - ${esc(match.awayScore)} ${esc(match.awayName)}</span>
            ${match.rating ? `<span class="text-accent text-[11px] font-extrabold shrink-0">⭐ ${esc(match.rating)}/10</span>` : ''}
          </div>
          <div class="text-[10px] text-muted mt-1">${fmtDate(match.date)} • ${esc(match.competition || 'Match amical')}${match.stadium ? ' • ' + esc(match.stadium) : ''}</div>
        </button>
      `).join('') : '<p class="text-xs text-muted">Aucun match dans cette sélection.</p>'}
    </div>
  `;
  panel.classList.remove('hidden');
}

function drillStatsDimension(dimension, value) {
  if (!STATS_DIMENSIONS[dimension]) return;
  statsPivotState.drill = { mode: 'dimension', dimension: dimension, value: value };
  renderStatsDrill();
  const panel = document.getElementById('statsDrillPanel');
  if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function drillStatsCell(rowKey, colKey, rowValue, colValue) {
  if (!STATS_DIMENSIONS[rowKey] || !STATS_DIMENSIONS[colKey]) return;
  statsPivotState.drill = {
    mode: 'pivot', rowKey: rowKey, colKey: colKey,
    rowValue: rowValue || '__TOUT__', colValue: colValue || '__TOUT__'
  };
  renderStatsDrill();
  const panel = document.getElementById('statsDrillPanel');
  if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeStatsDrill() {
  statsPivotState.drill = null;
  renderStatsDrill();
}

function renderStatsPivotTable(list) {
  const container = document.getElementById('statsPivotTable');
  if (!container) return;
  const rowKey = statsPivotState.row;
  const colKey = statsPivotState.col;
  const metricKey = statsPivotState.metric;
  const rowDimension = STATS_DIMENSIONS[rowKey];
  const colDimension = STATS_DIMENSIONS[colKey];
  if (!list.length) {
    container.innerHTML = '<p class="text-xs text-muted p-4">Aucun match ne correspond aux filtres. Modifie-les pour alimenter le tableau croisé.</p>';
    return;
  }

  const rows = [...new Set(list.map(rowDimension.value))].sort(statsCompareValues);
  const cols = [...new Set(list.map(colDimension.value))].sort(statsCompareValues);
  const cellLists = new Map();
  const rowLists = new Map();
  const colLists = new Map();
  const keyOf = (row, col) => row + '\u0001' + col;
  list.forEach(match => {
    const row = rowDimension.value(match);
    const col = colDimension.value(match);
    const cellKey = keyOf(row, col);
    if (!cellLists.has(cellKey)) cellLists.set(cellKey, []);
    cellLists.get(cellKey).push(match);
    if (!rowLists.has(row)) rowLists.set(row, []);
    rowLists.get(row).push(match);
    if (!colLists.has(col)) colLists.set(col, []);
    colLists.get(col).push(match);
  });

  const drillButton = (row, col, content, className) => {
    return '<button type="button" data-stats-drill="1" data-stats-row="' + esc(row) + '" data-stats-col="' + esc(col) + '" class="' + className + '" title="Voir les matchs de cette cellule">' + content + '</button>';
  };
  const valueCell = (row, col) => {
    const cellList = cellLists.get(keyOf(row, col)) || [];
    const formatted = statsFormatMetric(metricKey, statsAggregate(cellList, metricKey));
    if (!cellList.length) return '<span class="stats-pivot-empty">' + formatted + '</span>';
    return drillButton(row, col, formatted, 'stats-pivot-cell');
  };
  const totalCell = (row, col, listForTotal, className) => {
    const formatted = statsFormatMetric(metricKey, statsAggregate(listForTotal, metricKey));
    return drillButton(row, col, formatted, className);
  };

  const header = '<thead><tr><th class="stats-pivot-corner"><span>' + esc(rowDimension.label) + '</span><span class="block text-[9px] font-normal normal-case">' + esc(colDimension.label) + '</span></th>'
    + cols.map(col => '<th>' + drillButton('__TOUT__', col, esc(col), 'stats-pivot-head-button') + '</th>').join('')
    + '<th>Total</th></tr></thead>';
  const body = '<tbody>' + rows.map(row => `
    <tr>
      <th>${drillButton(row, '__TOUT__', esc(row), 'stats-pivot-row-button')}</th>
      ${cols.map(col => '<td>' + valueCell(row, col) + '</td>').join('')}
      <td class="stats-pivot-total">${totalCell(row, '__TOUT__', rowLists.get(row) || [], 'stats-pivot-total-button')}</td>
    </tr>
  `).join('') + '</tbody>';
  const footer = '<tfoot><tr><th>Total</th>'
    + cols.map(col => '<td class="stats-pivot-total">' + totalCell('__TOUT__', col, colLists.get(col) || [], 'stats-pivot-total-button') + '</td>').join('')
    + '<td class="stats-pivot-total">' + totalCell('__TOUT__', '__TOUT__', list, 'stats-pivot-total-button') + '</td></tr></tfoot>';

  container.innerHTML = '<div class="stats-pivot-wrap"><table class="stats-pivot-table">' + header + body + footer + '</table></div>'
    + '<p class="text-[10px] text-muted mt-2">Clique sur une cellule, une ligne ou une colonne pour explorer les matchs. Les moyennes ignorent les valeurs absentes et les totaux additionnent les valeurs renseignées.</p>';
}

function renderStats() {
  populateStatsFilters();
  syncStatsPivotControls();
  const source = statsFilteredMatches();
  const total = source.length;
  const totalGoals = source.reduce((sum, match) => sum + (statsNumber(match.homeScore) || 0) + (statsNumber(match.awayScore) || 0), 0);
  const rated = source.filter(match => statsNumber(match.rating) !== null);
  const avgRating = rated.length ? rated.reduce((sum, match) => sum + statsNumber(match.rating), 0) / rated.length : null;
  const stadiums = new Set(source.map(match => match.stadium).filter(Boolean)).size;

  document.getElementById('statsScopeText').textContent = total + ' match(s) analysé(s) sur ' + matches.length;
  document.getElementById('statsKpiGrid').innerHTML = [
    { label: 'Matchs vécus', val: total, icon: '⚽' },
    { label: 'Buts vus', val: totalGoals, icon: '🥅' },
    { label: 'Buts / match (moy.)', val: total ? (totalGoals / total).toFixed(1).replace('.', ',') : '0', icon: '📊' },
    { label: 'Note moyenne', val: statsFormatMetric('avgRating', avgRating), icon: '⭐' },
    { label: 'Stades visités', val: stadiums, icon: '🏟️' }
  ].map(k => `
    <div class="ui-card p-4 sm:p-5 flex items-center gap-3">
      <div class="w-11 h-11 rounded-xl bg-accent-soft flex items-center justify-center text-2xl shrink-0">${k.icon}</div>
      <div>
        <div class="text-2xl sm:text-3xl font-black leading-none">${k.val}</div>
        <div class="text-[11px] text-muted mt-1 font-semibold">${k.label}</div>
      </div>
    </div>
  `).join('');

  const barChart = (elId, entries, labelFn, dimension) => {
    const element = document.getElementById(elId);
    if (!element) return;
    if (!entries.length) {
      element.innerHTML = '<p class="text-xs text-muted">Aucune donnée.</p>';
      return;
    }
    const max = Math.max(...entries.map(entry => entry[1]), 1);
    element.innerHTML = entries.map(([key, value]) => `
      <button type="button" data-stats-dimension="${dimension}" data-stats-value="${esc(key)}" class="w-full text-left group">
        <div class="flex justify-between text-xs font-semibold mb-1">
          <span class="truncate pr-2 group-hover:text-accent transition">${esc(labelFn ? labelFn(key) : key)}</span><span class="text-muted shrink-0">${value}</span>
        </div>
        <div class="hbar"><div style="width:${Math.max(4, (value / max) * 100)}%"></div></div>
      </button>
    `).join('');
  };

  const byYear = {};
  source.forEach(match => {
    const year = (match.date || '').slice(0, 4);
    if (year) byYear[year] = (byYear[year] || 0) + 1;
  });
  barChart('statsByYear', Object.entries(byYear).sort((a, b) => b[0].localeCompare(a[0])), year => 'Année ' + year, 'year');

  const byComp = {};
  source.forEach(match => {
    const competition = statsDimensionValue('competition', match);
    byComp[competition] = (byComp[competition] || 0) + 1;
  });
  barChart('statsByComp', Object.entries(byComp).sort((a, b) => b[1] - a[1]).slice(0, 8), null, 'competition');

  const byStadium = {};
  source.forEach(match => {
    if (match.stadium) byStadium[match.stadium] = (byStadium[match.stadium] || 0) + 1;
  });
  barChart('statsByStadium', Object.entries(byStadium).sort((a, b) => b[1] - a[1]).slice(0, 8), null, 'stadium');

  const byRating = {};
  rated.forEach(match => {
    const rating = String(Math.round(statsNumber(match.rating)));
    byRating[rating] = (byRating[rating] || 0) + 1;
  });
  barChart('statsByRating', Object.entries(byRating).sort((a, b) => parseInt(a[0]) - parseInt(b[0])), rating => '⭐ ' + rating + '/10', 'rating');

  renderStatsPivotTable(source);
  renderStatsDrill();

  const recent = source.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 5);
  document.getElementById('statsRecent').innerHTML = recent.length ? recent.map(match => `
    <button type="button" onclick="openSheet('${esc(match.id)}')" class="w-full text-left flex items-center justify-between gap-2 text-xs border-b border-[var(--border-card)] pb-2 last:border-0 hover:text-accent transition">
      <span class="min-w-0">
        <span class="font-bold">${esc(match.homeName)} ${esc(match.homeScore)} - ${esc(match.awayScore)} ${esc(match.awayName)}</span>
        <span class="text-muted block text-[10px]">${esc(match.competition || '')} • ${fmtDate(match.date)}</span>
      </span>
      ${match.rating ? `<span class="text-accent font-extrabold shrink-0">⭐ ${esc(match.rating)}/10</span>` : ''}
    </button>
  `).join('') : '<p class="text-xs text-muted">Aucun match enregistré.</p>';
}

function initStatsAdvanced() {
  ['statsFilterSearch', 'statsFilterCompetition', 'statsFilterTeam', 'statsFilterStadium', 'statsFilterSeason'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.addEventListener(id === 'statsFilterSearch' ? 'input' : 'change', statsFilterChanged);
  });
  ['statsPivotRows', 'statsPivotCols', 'statsPivotMetric'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.addEventListener('change', statsPivotChanged);
  });
  const reset = document.getElementById('statsResetFiltersBtn');
  if (reset) reset.addEventListener('click', resetStatsFilters);
  const view = document.getElementById('viewStats');
  if (view) view.addEventListener('click', event => {
    const close = event.target.closest('[data-stats-close-drill]');
    if (close) {
      closeStatsDrill();
      return;
    }
    const cell = event.target.closest('[data-stats-drill]');
    if (cell) {
      drillStatsCell(statsPivotState.row, statsPivotState.col, cell.dataset.statsRow, cell.dataset.statsCol);
      return;
    }
    const chart = event.target.closest('[data-stats-dimension]');
    if (chart) drillStatsDimension(chart.dataset.statsDimension, chart.dataset.statsValue);
  });
  renderStats();
}

document.addEventListener('DOMContentLoaded', initStatsAdvanced);
