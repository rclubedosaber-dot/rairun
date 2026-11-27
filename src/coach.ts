// O "treinador": decide quando falar para acelerar, reduzir ou manter o ritmo.
import { paceForSpeech } from './pace';

export type Zone = 'lento' | 'rapido' | 'ok' | 'parado';

export type CoachSettings = {
  fastestSecPerKm: number; // limite mais rápido da faixa (ex.: 6:00 = 360)
  slowestSecPerKm: number; // limite mais lento da faixa (ex.: 6:30 = 390)
  stableMs: number; // tempo fora/dentro da faixa antes de falar
  repeatMs: number; // repetir a correção se continuar fora da faixa
  keepEncouragingMs: number; // lembrete de "mantenha" quando dentro da faixa
};

export const DEFAULT_SETTINGS: CoachSettings = {
  fastestSecPerKm: 360,
  slowestSecPerKm: 390,
  stableMs: 8000,
  repeatMs: 30000,
  keepEncouragingMs: 120000,
};

export type CoachAction = {
  zone: Zone;
  text: string;
};

export function zoneFor(pace: number | null, s: CoachSettings): Zone {
  if (pace == null) return 'parado';
  if (pace > s.slowestSecPerKm) return 'lento';
  if (pace < s.fastestSecPerKm) return 'rapido';
  return 'ok';
}

export class Coach {
  private candidate: Zone = 'parado';
  private candidateSince = 0;
  private spokenZone: Zone | null = null;
  private spokenAt = 0;

  constructor(public settings: CoachSettings = DEFAULT_SETTINGS) {}

  reset() {
    this.candidate = 'parado';
    this.candidateSince = 0;
    this.spokenZone = null;
    this.spokenAt = 0;
  }

  /** Chamado a cada atualização de pace. Retorna uma fala, ou null. */
  update(pace: number | null, now: number): CoachAction | null {
    const zone = zoneFor(pace, this.settings);
    if (zone !== this.candidate) {
      this.candidate = zone;
      this.candidateSince = now;
      return null;
    }
    // Espera a zona ficar estável para não falar por causa de um ruído do GPS.
    if (now - this.candidateSince < this.settings.stableMs) return null;
    if (zone === 'parado' || pace == null) return null;

    const changed = zone !== this.spokenZone;
    const elapsed = now - this.spokenAt;
    const p = paceForSpeech(pace);

    if (zone === 'lento' && (changed || elapsed >= this.settings.repeatMs)) {
      return this.say(zone, now, `Pace ${p}. Acelere.`);
    }
    if (zone === 'rapido' && (changed || elapsed >= this.settings.repeatMs)) {
      return this.say(zone, now, `Pace ${p}. Diminua o ritmo.`);
    }
    if (zone === 'ok') {
      if (changed) return this.say(zone, now, `Pace ${p}. Ritmo certo, mantenha.`);
      if (elapsed >= this.settings.keepEncouragingMs) {
        return this.say(zone, now, `Pace ${p}. Mantenha.`);
      }
    }
    return null;
  }

  private say(zone: Zone, now: number, text: string): CoachAction {
    this.spokenZone = zone;
    this.spokenAt = now;
    return { zone, text };
  }
}
