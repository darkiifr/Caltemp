// Leaf module (no imports): settings defaults are read while events.js initialises.

export const TRAVEL_MODES = {
  walk: { label: 'À pied', kmh: 4.8, overheadMinutes: 0 },
  bike: { label: 'Vélo', kmh: 15, overheadMinutes: 2 },
  transit: { label: 'Transports', kmh: 22, overheadMinutes: 8 },
  car: { label: 'Voiture', kmh: 32, overheadMinutes: 5 },
};

export const DEFAULT_TRAVEL_SETTINGS = {
  enabled: true,
  mode: 'transit',
  home: null, // { lat, lng, label }
  leadMinutes: 5,
};

export function normalizeTravelSettings(travel = {}) {
  const merged = { ...DEFAULT_TRAVEL_SETTINGS, ...(travel || {}) };
  const home = merged.home && Number.isFinite(Number(merged.home.lat)) && Number.isFinite(Number(merged.home.lng))
    ? { lat: Number(merged.home.lat), lng: Number(merged.home.lng), label: String(merged.home.label || '') }
    : null;
  return {
    enabled: merged.enabled !== false,
    mode: TRAVEL_MODES[merged.mode] ? merged.mode : DEFAULT_TRAVEL_SETTINGS.mode,
    home,
    leadMinutes: Math.max(0, Math.min(60, Number(merged.leadMinutes) || 0)),
  };
}

