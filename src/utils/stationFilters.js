// Predicado único de filtrado de estaciones: lo usan la lista
// (GasolineraTable) y el mapa (MapView) para que ambos enseñen exactamente
// las mismas gasolineras con los mismos filtros.
import {
  DEFAULT_FILTERS,
  SERVICE_DEFS,
  FUEL_DEFS,
} from "../components/FilterBar/FilterBar";
import { isOpenNow, is24h } from "./formatHorario";
import { hidesStationsWithoutPrice, hasFuelPrice } from "./fuelLabels";

export const parsePrice = (raw) => {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s || s === "-") return null;
  const num = parseFloat(s.replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
};

const servesAll = (station, ids, defs) => {
  for (const id of ids) {
    const def = defs.find((d) => d.id === id);
    if (!def) continue;
    if (parsePrice(station[def.campo]) === null) return false;
  }
  return true;
};

export const filterStations = (list, filters, selectedFuel) => {
  if (!list?.length) return [];
  const f = filters || DEFAULT_FILTERS;
  const onlyWithPrice = hidesStationsWithoutPrice(selectedFuel);

  return list.filter((e) => {
    if (onlyWithPrice && !hasFuelPrice(e, selectedFuel)) return false;

    if (f.brands.length > 0) {
      const r = (e["Rótulo"] || "").trim();
      if (!f.brands.includes(r)) return false;
    }

    if (f.services.length > 0 && !servesAll(e, f.services, SERVICE_DEFS)) {
      return false;
    }
    if (
      f.fuelsAvailable.length > 0 &&
      !servesAll(e, f.fuelsAvailable, FUEL_DEFS)
    ) {
      return false;
    }

    const tipo = e["Tipo Venta"];
    if (f.access === "public" && tipo === "R") return false;
    if (f.access === "restricted" && tipo !== "R") return false;

    if (f.margin !== "all" && e["Margen"] !== f.margin) return false;

    if (f.schedule === "open") {
      // Las indeterminables (null) se mantienen para no esconder de más.
      if (isOpenNow(e.Horario) === false) return false;
    } else if (f.schedule === "24h") {
      if (!is24h(e.Horario)) return false;
    }

    return true;
  });
};

// Normaliza filtros restaurados (p. ej. desde sessionStorage) para que
// siempre tengan todas las claves con el tipo esperado.
export const normalizeFilters = (raw) => {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_FILTERS };
  const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  const str = (v, allowed, def) => (allowed.includes(v) ? v : def);
  return {
    brands: arr(raw.brands),
    services: arr(raw.services),
    fuelsAvailable: arr(raw.fuelsAvailable),
    access: str(raw.access, ["all", "public", "restricted"], DEFAULT_FILTERS.access),
    schedule: str(raw.schedule, ["all", "open", "24h"], DEFAULT_FILTERS.schedule),
    margin: str(raw.margin, ["all", "D", "I"], DEFAULT_FILTERS.margin),
  };
};
