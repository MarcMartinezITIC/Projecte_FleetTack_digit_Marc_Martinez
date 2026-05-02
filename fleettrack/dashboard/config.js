// Configuració del dashboard FleetTrack
// En producció real, substituir per l'endpoint real d'AWS IoT Core
const CONFIG = {
  VEHICLE_IDS:    ['FT-001', 'FT-003', 'FT-007', 'FT-011', 'FT-014'],
  UPDATE_INTERVAL_MS: 2000,
  GPS_LOG_MAX:    200,
  ALERT_MAX:      50,
  DEVIATION_THRESHOLD_M: 500,
  STOP_THRESHOLD_MIN:    15,
  ROUTES: {
    BCN_GIR: { name: 'Barcelona → Girona',    waypoints: [[41.385,2.173],[41.42,2.24],[41.53,2.44],[41.61,2.56],[41.70,2.64],[41.79,2.74],[41.98,2.82]] },
    BCN_TAR: { name: 'Barcelona → Tarragona', waypoints: [[41.385,2.173],[41.32,2.07],[41.22,1.85],[41.18,1.72],[41.12,1.25]] },
    BCN_LLE: { name: 'Barcelona → Lleida',    waypoints: [[41.385,2.173],[41.53,2.01],[41.58,1.74],[41.60,1.30],[41.61,0.98],[41.62,0.62]] },
    GIR_TAR: { name: 'Girona → Tarragona',    waypoints: [[41.98,2.82],[41.70,2.64],[41.53,2.44],[41.39,2.17],[41.22,1.85],[41.12,1.25]] },
    LLE_BCN: { name: 'Lleida → Barcelona',    waypoints: [[41.62,0.62],[41.60,0.98],[41.58,1.30],[41.55,1.74],[41.45,2.01],[41.385,2.173]] },
  },
  VEHICLES: [
    { id:'FT-001', driver:'Jordi Puig',   route:'BCN_GIR', color:'#00D4AA' },
    { id:'FT-003', driver:'Anna Serra',   route:'BCN_TAR', color:'#3B82F6' },
    { id:'FT-007', driver:'Marc Vidal',   route:'BCN_LLE', color:'#F97316' },
    { id:'FT-011', driver:'Laura Mas',    route:'GIR_TAR', color:'#EF4444' },
    { id:'FT-014', driver:'Pau Ferrer',   route:'LLE_BCN', color:'#A855F7' },
  ],
};
