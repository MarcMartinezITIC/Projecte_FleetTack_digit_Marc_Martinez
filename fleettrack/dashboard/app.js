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

// ── Mapa Leaflet ──────────────────────────────────────────────
const map = L.map('map', {
  center: [41.7, 1.8],
  zoom: 8,
  zoomControl: false,
  attributionControl: false
});

L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
  maxZoom: 19
}).addTo(map);

const markers = new Map();
const polylines = new Map();

function updateMap() {
  state.vehicles.forEach(v => {
    const log = state.gpsLogs.get(v.id);
    if (!log || log.length === 0) return;
    const last = log[log.length - 1];
    const pos = [last.lat, last.lon];

    // Marker
    if (!markers.has(v.id)) {
      const icon = L.divIcon({
        className: 'custom-marker',
        html: `<div class="marker-dot" style="background:${v.color}; box-shadow: 0 0 10px ${v.color}"></div><div class="marker-id">${v.id}</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });
      const marker = L.marker(pos, { icon }).addTo(map);
      marker.on('click', () => { state.selectedId = v.id; renderAll(); });
      markers.set(v.id, marker);
    } else {
      const marker = markers.get(v.id);
      marker.setLatLng(pos);
      
      // Update icon classes for alert status
      const iconEl = marker.getElement();
      if (iconEl) {
        const dot = iconEl.querySelector('.marker-dot');
        if (v.status === 'alert') {
          dot.classList.add('pulse-alert');
        } else {
          dot.classList.remove('pulse-alert');
        }
        
        // Highlight selected
        if (v.id === state.selectedId) {
          dot.style.border = '2px solid white';
          dot.style.transform = 'scale(1.3)';
        } else {
          dot.style.border = 'none';
          dot.style.transform = 'scale(1)';
        }
      }
    }

    // Polyline (traçat)
    const trail = log.slice(-40).map(p => [p.lat, p.lon]);
    if (!polylines.has(v.id)) {
      const poly = L.polyline(trail, { color: v.color, weight: 3, opacity: 0.5, lineCap: 'round' }).addTo(map);
      polylines.set(v.id, poly);
    } else {
      polylines.get(v.id).setLatLngs(trail);
    }
  });

  // Dibuixar rutes teòriques (només un cop)
  if (!state._routesDrawn) {
    for (const key of Object.keys(CONFIG.ROUTES)) {
      const wps = CONFIG.ROUTES[key].waypoints;
      L.polyline(wps, { color: '#64748b', weight: 1.5, opacity: 0.2, dashArray: '5, 10' }).addTo(map);
    }
    state._routesDrawn = true;
  }
}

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
  updateMap();
  renderPanel();
}

// ── Inicialització ────────────────────────────────────────────
initVehicles();
window.addEventListener('resize', () => { map.invalidateSize(); });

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
