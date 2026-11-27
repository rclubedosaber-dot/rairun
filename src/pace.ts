// Cálculo de distância e pace a partir dos pontos do GPS.

export type GpsPoint = {
  lat: number;
  lon: number;
  time: number; // milissegundos
  accuracy: number | null; // metros
};

const EARTH_RADIUS_M = 6371000;

/** Distância em metros entre dois pontos (fórmula de Haversine). */
export function distanceMeters(a: GpsPoint, b: GpsPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Formata segundos por km como "6:15". */
export function formatPace(secPerKm: number | null): string {
  if (secPerKm == null || !isFinite(secPerKm)) return '--:--';
  const total = Math.round(secPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Pace por extenso para a voz: "6 e 15", "6 minutos". */
export function paceForSpeech(secPerKm: number): string {
  const total = Math.round(secPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s === 0 ? `${m} minutos` : `${m} e ${s}`;
}

export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = m.toString().padStart(2, '0');
  const ss = s.toString().padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Acompanha a corrida: descarta pontos ruins do GPS, soma a distância total
 * e calcula o pace atual pela média dos últimos segundos (janela deslizante),
 * para o número não ficar pulando a cada passo.
 */
export class PaceTracker {
  private window: GpsPoint[] = [];
  private last: GpsPoint | null = null;
  totalMeters = 0;

  constructor(
    private windowMs = 20000, // usa os últimos 20 s para o pace
    private maxAccuracyM = 25, // ignora pontos com erro maior que 25 m
    private maxSpeedMps = 8, // ignora "saltos" acima de ~2:05/km
    private minWindowMeters = 15, // abaixo disso considera parado
  ) {}

  /** Adiciona um ponto. Retorna false se o ponto foi descartado. */
  add(p: GpsPoint): boolean {
    if (p.accuracy != null && p.accuracy > this.maxAccuracyM) return false;

    if (this.last) {
      const dt = (p.time - this.last.time) / 1000;
      if (dt <= 0) return false;
      const d = distanceMeters(this.last, p);
      if (d / dt > this.maxSpeedMps) return false;
      this.totalMeters += d;
    }
    this.last = p;
    this.window.push(p);
    const cutoff = p.time - this.windowMs;
    while (this.window.length > 2 && this.window[0].time < cutoff) {
      this.window.shift();
    }
    return true;
  }

  /** Pace atual em segundos por km, ou null se parado / sem dados. */
  currentPace(): number | null {
    if (this.window.length < 3) return null;
    let meters = 0;
    for (let i = 1; i < this.window.length; i++) {
      meters += distanceMeters(this.window[i - 1], this.window[i]);
    }
    if (meters < this.minWindowMeters) return null;
    const seconds = (this.window[this.window.length - 1].time - this.window[0].time) / 1000;
    return seconds / (meters / 1000);
  }

  reset() {
    this.window = [];
    this.last = null;
    this.totalMeters = 0;
  }
}
