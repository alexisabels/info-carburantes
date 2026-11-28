// Para cada estación, calcula la distancia mínima al trazado y la
// posición (km recorridos) en la que estaría parando ahí. Devuelve solo
// las que están dentro del desvío máximo permitido.
//
// Algoritmo en dos pasos:
//   1. BBox del trazado + buffer (≈maxDetour). Descarta a millones por
//      segundo (~12k estaciones nacionales → suelen quedar 50-2000).
//   2. Para las supervivientes, distancia al segmento más cercano del
//      polyline (punto-segmento en proyección local, suficiente a esta
//      escala).
//
// Acumulamos en paralelo la distancia recorrida hasta cada vértice
// (`cumulative[i]` = metros desde el origen hasta el vértice i). Eso da
// gratis la "posición en la ruta" sin recalcular nada.

import { calculateDistance } from "./locationUtils";

const KM_PER_DEG_LAT = 111.32;
const buildBboxBuffer = (centerLat, bufferKm) => {
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const safeCos = Math.max(cosLat, 0.1);
  return {
    lat: bufferKm / KM_PER_DEG_LAT,
    lng: bufferKm / (KM_PER_DEG_LAT * safeCos),
  };
};

const cumulativeMeters = (geometry) => {
  const cum = new Float64Array(geometry.length);
  cum[0] = 0;
  for (let i = 1; i < geometry.length; i++) {
    const prev = geometry[i - 1];
    const cur = geometry[i];
    cum[i] =
      cum[i - 1] + calculateDistance(prev[0], prev[1], cur[0], cur[1]) * 1000;
  }
  return cum;
};

// Devuelve { stations: [{...station, detour, alongMeters, alongIndex}], totalMeters }
// `stations` viene filtrado por desvío y enriquecido con métricas de ruta.
export const stationsAlongRoute = ({
  allStations,
  geometry,
  maxDetourKm = 2,
}) => {
  if (
    !Array.isArray(allStations) ||
    !Array.isArray(geometry) ||
    geometry.length < 2
  ) {
    return { stations: [], totalMeters: 0 };
  }

  // BBox del trazado + buffer para corte rápido. Usamos la latitud media
  // para calcular el factor coseno del buffer en longitud (a 40º vs 0º hay
  // un 24% de diferencia en la conversión deg→km).
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of geometry) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  const midLat = (minLat + maxLat) / 2;
  const buffer = buildBboxBuffer(midLat, maxDetourKm + 0.5);
  const bboxMinLat = minLat - buffer.lat;
  const bboxMaxLat = maxLat + buffer.lat;
  const bboxMinLng = minLng - buffer.lng;
  const bboxMaxLng = maxLng + buffer.lng;

  const cum = cumulativeMeters(geometry);
  const totalMeters = cum[cum.length - 1];

  const out = [];
  for (const station of allStations) {
    const lat = parseFloat(String(station.Latitud).replace(",", "."));
    const lng = parseFloat(String(station["Longitud (WGS84)"]).replace(",", "."));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < bboxMinLat || lat > bboxMaxLat) continue;
    if (lng < bboxMinLng || lng > bboxMaxLng) continue;

    // Distancia punto-segmento en proyección local (km). El trazado llega
    // downsampled y en rectas largas hay huecos de >1 km entre vértices:
    // medir solo contra vértices descartaba estaciones pegadas a la autovía.
    const kx = KM_PER_DEG_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 0.1);
    let bestKm = Infinity;
    let bestIdx = 0;
    for (let i = 1; i < geometry.length; i++) {
      const [alat, alng] = geometry[i - 1];
      const [blat, blng] = geometry[i];
      // Recorte barato: si la estación queda fuera de la caja del segmento
      // (+ buffer) no hace falta la aritmética.
      if (lat < Math.min(alat, blat) - buffer.lat) continue;
      if (lat > Math.max(alat, blat) + buffer.lat) continue;
      if (lng < Math.min(alng, blng) - buffer.lng) continue;
      if (lng > Math.max(alng, blng) + buffer.lng) continue;
      const ax = (alng - lng) * kx;
      const ay = (alat - lat) * KM_PER_DEG_LAT;
      const bx = (blng - lng) * kx;
      const by = (blat - lat) * KM_PER_DEG_LAT;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
      const km = Math.hypot(ax + t * dx, ay + t * dy);
      if (km < bestKm) {
        bestKm = km;
        bestIdx = t > 0.5 ? i : i - 1;
        if (bestKm < 0.05) break; // ya estamos prácticamente encima
      }
    }
    if (bestKm <= maxDetourKm) {
      out.push({
        ...station,
        detour: bestKm,
        alongMeters: cum[bestIdx],
        alongIndex: bestIdx,
      });
    }
  }

  return { stations: out, totalMeters };
};
