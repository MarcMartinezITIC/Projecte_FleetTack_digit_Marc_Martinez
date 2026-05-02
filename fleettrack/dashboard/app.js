'use strict';

// ── Estat global ──────────────────────────────────────────────
const state = {
  vehicles:       [],
  gpsLogs:        new Map(),
  alerts:         [],
  selectedId:     CONFIG.VEHICLES[0].id,
  activeTab:      'detail',
  tick:           0,
  alertsToday:    0,
  incidentsActive: 0,
};

// Offset de desviació fixat per vehicle quan entra en alerta
const _deviationOffset = new Map();

// ── Càlculs GPS ───────────────────────────────────────────────
function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function interpolateRoute(waypoints, progress) {
  const n = waypoints.length - 1;
  const t = Math.max(0, Math.min(1, progress)) * n;
  const i = Math.min(Math.floor(t), n - 1);
  const f = t - i;
  const a = waypoints[i];
  const b = waypoints[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

function distToNearestSegment(lat, lon, waypoints) {
  let min = Infinity;
  for (let i = 0; i < waypoints.length; i++) {
    const d = haversineM(lat, lon, waypoints[i][0], waypoints[i][1]);
    if (d < min) min = d;
  }
  return min;
}

// ── Inicialització de vehicles ────────────────────────────────
function initVehicles() {
  CONFIG.VEHICLES.forEach(cfg => {
    state.vehicles.push({
      id:       cfg.id,
      driver:   cfg.driver,
      route:    cfg.route,
      color:    cfg.color,
      progress: Math.random() * 0.4,
      speed:    75 + Math.random() * 40,
      temp:     17 + Math.random() * 5,
      status:   'ok',
    });
    state.gpsLogs.set(cfg.id, []);
  });
}

// ── Simulació ─────────────────────────────────────────────────
function simulate() {
  state.tick++;

  // Transicions d'estat cada 60 cicles
  if (state.tick % 60 === 0) {
    state.vehicles.forEach(v => {
      const r = Math.random();
      let newStatus = v.status;
      if      (v.status === 'ok'   && r < 0.08)  newStatus = 'warn';
      else if (v.status === 'warn' && r < 0.12)  newStatus = 'alert';
      else if ((v.status === 'warn' || v.status === 'alert') && r < 0.25) newStatus = 'ok';

      if (newStatus !== v.status) {
        v.status = newStatus;
        if (newStatus === 'alert') {
          _deviationOffset.set(v.id, { dlat: (Math.random() - 0.5) * 0.04, dlon: (Math.random() - 0.5) * 0.04 });
          _addAlert('DEVIATION', `Desviació de ruta detectada`, v.id);
          state.alertsToday++;
          state.incidentsActive++;
        } else if (newStatus === 'warn') {
          _addAlert('LONG_STOP', `Vehicle aturat`, v.id);
          state.alertsToday++;
          state.incidentsActive++;
        } else {
          state.incidentsActive = Math.max(0, state.incidentsActive - 1);
          _deviationOffset.delete(v.id);
        }
      }
    });
  }

  // Actualitzar cada vehicle
  state.vehicles.forEach(v => {
    const waypoints = CONFIG.ROUTES[v.route].waypoints;

    if (v.status === 'ok') {
      v.progress += 0.0008 + Math.random() * 0.0004;
      v.speed = Math.max(70, Math.min(115, v.speed + (Math.random() - 0.5) * 10));
    } else if (v.status === 'warn') {
      v.speed = 0;
    } else {
      // Alert: avança però fora de ruta
      v.progress += 0.0005 + Math.random() * 0.0003;
      v.speed = Math.max(50, Math.min(90, v.speed + (Math.random() - 0.5) * 8));
    }

    v.temp = Math.max(15, Math.min(30, v.temp + (Math.random() - 0.5) * 0.6));

    if (v.progress >= 0.99) v.progress = 0;

    // Calcular posició actual
    const [baseLat, baseLon] = interpolateRoute(waypoints, v.progress);
    const offset = _deviationOffset.get(v.id) || { dlat: 0, dlon: 0 };
    const lat = baseLat + offset.dlat + (Math.random() - 0.5) * 0.001;
    const lon = baseLon + offset.dlon + (Math.random() - 0.5) * 0.001;

    v.deviation_m = (v.status === 'alert')
      ? distToNearestSegment(lat, lon, waypoints)
      : 0;

    // Afegir al log GPS
    const log = state.gpsLogs.get(v.id);
    log.push({ ts: Date.now(), lat, lon, spd: Math.round(v.speed), temp: v.temp });
    if (log.length > CONFIG.GPS_LOG_MAX) log.shift();
  });

  renderAll();
}

function _addAlert(type, title, vehicleId) {
  const icons = { DEVIATION: '⚠️', LONG_STOP: '🛑', TEMP_ALARM: '🌡️', TAMPER: '🔓' };
  state.alerts.unshift({ type, title, vehicle: vehicleId, ts: Date.now(), icon: icons[type] || '⚡' });
  if (state.alerts.length > CONFIG.ALERT_MAX) state.alerts.pop();
}

// Mapa Canvas
const canvas  = document.getElementById('mapCanvas');
const ctx     = canvas.getContext('2d');

// Bounding box de Catalunya
const MAP_LAT_MIN = 40.50, MAP_LAT_MAX = 42.85;
const MAP_LON_MIN =  0.15, MAP_LON_MAX =  3.33;

const CITIES = [
  { name: 'Barcelona', lat: 41.385, lon: 2.173 },
  { name: 'Girona',    lat: 41.980, lon: 2.820 },
  { name: 'Tarragona', lat: 41.120, lon: 1.250 },
  { name: 'Lleida',    lat: 41.620, lon: 0.620 },
];

function project(lat, lon) {
  const x = (lon - MAP_LON_MIN) / (MAP_LON_MAX - MAP_LON_MIN) * canvas.width;
  const y = (1 - (lat - MAP_LAT_MIN) / (MAP_LAT_MAX - MAP_LAT_MIN)) * canvas.height;
  return [x, y];
}

function resizeCanvas() {
  const container = canvas.parentElement;
  canvas.width  = container.clientWidth;
  canvas.height = container.clientHeight;
}

function drawMap() {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0D1420';
  ctx.fillRect(0, 0, W, H);

  // Grid lleuger
  ctx.strokeStyle = 'rgba(42,53,72,0.4)';
  ctx.lineWidth = 0.5;
  for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // Totes les rutes (línia discontínua grisa)
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = 'rgba(100,116,139,0.25)';
  ctx.lineWidth = 1.5;
  for (const key of Object.keys(CONFIG.ROUTES)) {
    const wps = CONFIG.ROUTES[key].waypoints;
    ctx.beginPath();
    wps.forEach(([lat, lon], i) => {
      const [x, y] = project(lat, lon);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Vehicles
  state.vehicles.forEach(v => {
    const waypoints = CONFIG.ROUTES[v.route].waypoints;
    const log = state.gpsLogs.get(v.id);
    if (!log || log.length < 2) return;

    // Traçar recorregut fet (últimes 40 posicions)
    const trail = log.slice(-40);
    ctx.beginPath();
    trail.forEach(({ lat, lon }, i) => {
      const [x, y] = project(lat, lon);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = v.color + '80';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Posició actual
    const last = log[log.length - 1];
    const [cx, cy] = project(last.lat, last.lon);
    const r = v.id === state.selectedId ? 9 : 7;

    // Halo parpellejant si alert
    if (v.status === 'alert') {
      const alpha = 0.3 + 0.3 * Math.sin(Date.now() / 300);
      ctx.beginPath();
      ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(239,68,68,${alpha})`;
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = v.color;
    ctx.fill();
    if (v.id === state.selectedId) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // ID sobre el vehicle
    ctx.fillStyle = '#fff';
    ctx.font = `bold 10px 'Space Mono'`;
    ctx.textAlign = 'center';
    ctx.fillText(v.id, cx, cy - r - 4);
  });

  // Ciutats
  CITIES.forEach(({ name, lat, lon }) => {
    const [x, y] = project(lat, lon);
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(100,116,139,0.6)';
    ctx.fill();
    ctx.fillStyle = 'rgba(100,116,139,0.9)';
    ctx.font = '10px DM Sans';
    ctx.textAlign = 'left';
    ctx.fillText(name, x + 7, y + 4);
  });
}

// Clic al canvas → seleccionar vehicle més proper (radi 30px)
canvas.addEventListener('click', e => {
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  let best = null, bestDist = 30;

  state.vehicles.forEach(v => {
    const log = state.gpsLogs.get(v.id);
    if (!log || !log.length) return;
    const last = log[log.length - 1];
    const [cx, cy] = project(last.lat, last.lon);
    const d = Math.hypot(cx - mx, cy - my);
    if (d < bestDist) { bestDist = d; best = v.id; }
  });

  if (best) { state.selectedId = best; renderAll(); }
});

// ── Sidebar ───────────────────────────────────────────────────
function renderSidebar() {
  const list = document.getElementById('vehicleList');
  list.innerHTML = state.vehicles.map(v => `
    <div class="vehicle-card status-${v.status} ${v.id === state.selectedId ? 'selected' : ''}"
         onclick="selectVehicle('${v.id}')">
      <div class="vc-id" style="color:${v.color}">${v.id}</div>
      <div class="vc-driver">${v.driver}</div>
      <div class="vc-route">${CONFIG.ROUTES[v.route].name}</div>
      <div class="vc-meta">
        <span class="vc-speed">${Math.round(v.speed)} km/h</span>
        <span class="vc-temp">${v.temp.toFixed(1)}°C</span>
      </div>
    </div>
  `).join('');

  const ok    = state.vehicles.filter(v => v.status === 'ok').length;
  const warn  = state.vehicles.filter(v => v.status === 'warn').length;
  const alert = state.vehicles.filter(v => v.status === 'alert').length;

  document.getElementById('fleetSummary').innerHTML = `
    <div class="fleet-summary">
      <div class="summary-row">
        <span><span class="summary-dot" style="background:var(--ok)"></span>Operatius</span>
        <span class="summary-count" style="color:var(--ok)">${ok}</span>
      </div>
      <div class="summary-row">
        <span><span class="summary-dot" style="background:var(--warn)"></span>Aturats</span>
        <span class="summary-count" style="color:var(--warn)">${warn}</span>
      </div>
      <div class="summary-row">
        <span><span class="summary-dot" style="background:var(--danger)"></span>Alertes</span>
        <span class="summary-count" style="color:var(--danger)">${alert}</span>
      </div>
    </div>
  `;
}

function selectVehicle(id) {
  state.selectedId = id;
  renderAll();
}
window.selectVehicle = selectVehicle;

// ── KPI Row ───────────────────────────────────────────────────
function renderKPIs() {
  const moving   = state.vehicles.filter(v => v.speed > 0);
  const avgSpeed = moving.length
    ? Math.round(moving.reduce((s, v) => s + v.speed, 0) / moving.length)
    : 0;

  const kpis = [
    { label: 'Vehicles actius',   value: moving.length,           color: 'var(--ok)' },
    { label: 'Incidents actius',  value: state.incidentsActive,   color: state.incidentsActive > 0 ? 'var(--danger)' : 'var(--ok)' },
    { label: 'Alertes avui',      value: state.alertsToday,       color: state.alertsToday > 0 ? 'var(--warn)' : 'var(--ok)' },
    { label: 'Vel. mitjana',      value: avgSpeed + ' km/h',      color: 'var(--accent2)' },
  ];

  document.getElementById('kpiRow').innerHTML = kpis.map(k => `
    <div class="kpi-card">
      <div class="kpi-label">${k.label}</div>
      <div class="kpi-value" style="color:${k.color}">${k.value}</div>
      <div class="kpi-bar" style="background:${k.color}"></div>
    </div>
  `).join('');
}

// ── Right Panel ───────────────────────────────────────────────
function renderTabBar() {
  const tabs = [
    { id: 'detail',  label: 'Detall' },
    { id: 'log',     label: 'GPS Log' },
    { id: 'alerts',  label: 'Alertes' },
  ];
  document.getElementById('tabBar').innerHTML = tabs.map(t => `
    <div class="panel-tab ${t.id === state.activeTab ? 'active' : ''}"
         onclick="setTab('${t.id}')">${t.label}</div>
  `).join('');
}
function setTab(id) { state.activeTab = id; renderAll(); }
window.setTab = setTab;

function renderPanel() {
  renderTabBar();
  const content = document.getElementById('panelContent');
  if      (state.activeTab === 'detail')  renderDetailTab(content);
  else if (state.activeTab === 'log')     renderLogTab(content);
  else                                    renderAlertsTab(content);
}

function renderDetailTab(content) {
  const v = state.vehicles.find(v => v.id === state.selectedId);
  if (!v) return;
  const routeName = CONFIG.ROUTES[v.route].name;
  const pct = Math.round(v.progress * 100);
  const remaining = (1 - v.progress);
  // Estimar ETA en minuts a 90 km/h de mitjana
  // Longitud aproximada de la ruta en km (haversine primer-últim punt × 1.3)
  const wps = CONFIG.ROUTES[v.route].waypoints;
  let routeLen = 0;
  for (let i = 0; i < wps.length - 1; i++) {
    routeLen += haversineM(wps[i][0], wps[i][1], wps[i+1][0], wps[i+1][1]);
  }
  const etaMin = Math.round((routeLen / 1000 * remaining) / 90 * 60);

  content.innerHTML = `
    <div class="detail-header">
      <div class="detail-id" style="color:${v.color}">${v.id}</div>
      <div class="detail-route">${routeName}</div>
      <span class="detail-status status-${v.status}">
        ${{ ok:'● Operatiu', warn:'■ Aturat', alert:'▲ Alerta' }[v.status]}
      </span>
      <div class="progress-bar-wrap" style="margin-top:10px">
        <div class="progress-bar-fill" style="width:${pct}%;background:${v.color}"></div>
      </div>
      <div class="detail-eta">ETA estimada: ~${etaMin} min · ${pct}% completat</div>
    </div>
    <div class="metrics-grid">
      <div class="metric-cell">
        <div class="metric-label">Velocitat</div>
        <div class="metric-value ${v.speed > 100 ? 'danger' : ''}">${Math.round(v.speed)} <small>km/h</small></div>
      </div>
      <div class="metric-cell">
        <div class="metric-label">Temperatura</div>
        <div class="metric-value">${v.temp.toFixed(1)} <small>°C</small></div>
      </div>
      <div class="metric-cell">
        <div class="metric-label">Conductor</div>
        <div class="metric-value" style="font-size:12px;font-family:var(--font-ui)">${v.driver}</div>
      </div>
      <div class="metric-cell">
        <div class="metric-label">Progrés</div>
        <div class="metric-value">${pct} <small>%</small></div>
      </div>
    </div>
    <div class="mini-chart-wrap">
      <div class="mini-chart-label">Velocitat — últims 30 punts</div>
      <canvas id="miniChart"></canvas>
    </div>
  `;

  drawMiniChart(v);
}

function drawMiniChart(v) {
  const el = document.getElementById('miniChart');
  if (!el) return;
  const log = state.gpsLogs.get(v.id) || [];
  const pts = log.slice(-30).map(e => e.spd);
  if (pts.length < 2) return;

  el.width  = el.offsetWidth;
  el.height = 70;
  const c = el.getContext('2d');
  const W = el.width, H = el.height;
  const max = Math.max(...pts, 10);
  const min = Math.min(...pts, 0);

  const grad = c.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, v.color + '80');
  grad.addColorStop(1, v.color + '00');

  c.beginPath();
  pts.forEach((s, i) => {
    const x = (i / (pts.length - 1)) * W;
    const y = H - ((s - min) / (max - min + 1)) * H * 0.85 - 4;
    i === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
  });
  const lastX = W, lastY = H;
  c.lineTo(lastX, H); c.lineTo(0, H);
  c.closePath();
  c.fillStyle = grad;
  c.fill();

  c.beginPath();
  pts.forEach((s, i) => {
    const x = (i / (pts.length - 1)) * W;
    const y = H - ((s - min) / (max - min + 1)) * H * 0.85 - 4;
    i === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
  });
  c.strokeStyle = v.color;
  c.lineWidth = 2;
  c.stroke();
}

function renderLogTab(content) {
  const log = (state.gpsLogs.get(state.selectedId) || []).slice().reverse().slice(0, 20);
  content.innerHTML = log.length
    ? log.map(e => {
        const t = new Date(e.ts);
        const ts = `${t.getHours().toString().padStart(2,'0')}:${t.getMinutes().toString().padStart(2,'0')}:${t.getSeconds().toString().padStart(2,'0')}`;
        return `<div class="gps-log-entry">
          <span class="col-ts">${ts}</span>
          <span class="col-lat">${e.lat.toFixed(4)}</span>
          <span class="col-lon">${e.lon.toFixed(4)}</span>
          <span class="col-spd">${e.spd} km/h</span>
        </div>`;
      }).join('')
    : '<p style="color:var(--muted);font-size:12px;padding:8px 0">Sense dades GPS encara</p>';
}

function renderAlertsTab(content) {
  content.innerHTML = state.alerts.length
    ? state.alerts.map(a => {
        const t = new Date(a.ts);
        const ts = `${t.getHours().toString().padStart(2,'0')}:${t.getMinutes().toString().padStart(2,'0')}`;
        return `<div class="alert-item">
          <div class="alert-icon">${a.icon}</div>
          <div class="alert-body">
            <div class="alert-title">${a.title}</div>
            <div class="alert-vehicle">${a.vehicle}</div>
            <div class="alert-meta">${ts}</div>
          </div>
        </div>`;
      }).join('')
    : '<p style="color:var(--muted);font-size:12px;padding:8px 0">Cap alerta registrada</p>';
}

// ── Render complet ────────────────────────────────────────────
function renderAll() {
  renderSidebar();
  renderKPIs();
  drawMap();
  renderPanel();
}

// ── Inicialització ────────────────────────────────────────────
initVehicles();
resizeCanvas();
window.addEventListener('resize', () => { resizeCanvas(); drawMap(); });

// Rellotge
setInterval(() => {
  const now = new Date();
  const h = now.getHours().toString().padStart(2, '0');
  const m = now.getMinutes().toString().padStart(2, '0');
  const s = now.getSeconds().toString().padStart(2, '0');
  const el = document.getElementById('clock');
  if (el) el.textContent = `${h}:${m}:${s}`;
}, 1000);

// Bucle de simulació
setInterval(simulate, CONFIG.UPDATE_INTERVAL_MS);

// Primer render
renderAll();
