// Motor da corrida. Fica fora da tela (React) porque, com a tela bloqueada,
// as posições do GPS chegam por uma tarefa de segundo plano e não pela tela.
import { AppState } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as LegacyLocation from 'expo-location';
import { LocationProfile, LocationUpdatesHandle, defineLocationTask } from 'expo-location/next';

import { PaceTracker, paceForSpeech } from './pace';
import { Coach, DEFAULT_SETTINGS } from './coach';
import { cue, speak } from './feedback';

export type Mode = 'parado' | 'gps' | 'simulacao';
export type GpsSource = 'segundo-plano' | 'tela-ligada' | null;

export type RunState = {
  mode: Mode;
  gpsSource: GpsSource;
  pace: number | null;
  meters: number;
  startedAt: number | null;
  accuracy: number | null;
  lastFixAt: number | null;
  pointsTotal: number;
  pointsBackground: number; // posições recebidas com o app fora da tela (bloqueado)
  fastest: number;
  slowest: number;
  log: string[];
  error: string | null;
};

const TASK_NAME = 'rairun-location';
const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let state: RunState = {
  mode: 'parado',
  gpsSource: null,
  pace: null,
  meters: 0,
  startedAt: null,
  accuracy: null,
  lastFixAt: null,
  pointsTotal: 0,
  pointsBackground: 0,
  fastest: DEFAULT_SETTINGS.fastestSecPerKm,
  slowest: DEFAULT_SETTINGS.slowestSecPerKm,
  log: [],
  error: null,
};

const listeners = new Set<(s: RunState) => void>();
const tracker = new PaceTracker();
const coach = new Coach({ ...DEFAULT_SETTINGS });
let lastKmAnnounced = 0;
let legacySub: LegacyLocation.LocationSubscription | null = null;
let backgroundHandle: LocationUpdatesHandle | null = null;
let simTimer: ReturnType<typeof setInterval> | null = null;

function setState(patch: Partial<RunState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function getState() {
  return state;
}

export function subscribe(listener: (s: RunState) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setRange(fastest: number, slowest: number) {
  coach.settings = { ...coach.settings, fastestSecPerKm: fastest, slowestSecPerKm: slowest };
  setState({ fastest, slowest });
}

function addLog(at: number, text: string) {
  const hora = new Date(at).toLocaleTimeString('pt-BR');
  const fundo = AppState.currentState !== 'active' ? ' 🔒' : '';
  setState({ log: [`${hora}${fundo}  ${text}`, ...state.log].slice(0, 12) });
}

/** Avalia o pace, fala se precisar e anuncia cada quilômetro. */
function evaluate(pace: number | null, at: number) {
  setState({ pace });
  const action = coach.update(pace, at);
  if (action) {
    cue(action.zone, action.text);
    addLog(at, action.text);
  }
  const km = Math.floor(state.meters / 1000);
  if (km > lastKmAnnounced) {
    lastKmAnnounced = km;
    const elapsed = state.startedAt ? (at - state.startedAt) / 1000 : 0;
    const avg = elapsed / (state.meters / 1000);
    const text = `${km} ${km === 1 ? 'quilômetro' : 'quilômetros'}. Pace médio ${paceForSpeech(avg)}.`;
    setTimeout(() => speak(text), action ? 3500 : 0);
    addLog(at, text);
  }
}

function handlePosition(lat: number, lon: number, time: number, accuracy: number | null) {
  if (state.mode !== 'gps') return;
  tracker.add({ lat, lon, time, accuracy });
  setState({
    accuracy,
    lastFixAt: time,
    meters: tracker.totalMeters,
    pointsTotal: state.pointsTotal + 1,
    pointsBackground: state.pointsBackground + (AppState.currentState !== 'active' ? 1 : 0),
  });
  evaluate(tracker.currentPace(), time);
}

// A tarefa precisa ser definida no início do app (fora de qualquer tela).
if (!IS_EXPO_GO) {
  try {
    defineLocationTask({
      taskName: TASK_NAME,
      onPosition: (p) =>
        handlePosition(p.coordinates.latitude, p.coordinates.longitude, p.timestamp, p.horizontalAccuracy),
      onError: (e) => setState({ error: `GPS (segundo plano): ${e.message}` }),
    });
  } catch (e) {
    console.warn('defineLocationTask falhou', e);
  }
}

function resetRun(mode: Mode, gpsSource: GpsSource) {
  tracker.reset();
  coach.reset();
  lastKmAnnounced = 0;
  setState({
    mode,
    gpsSource,
    pace: null,
    meters: 0,
    startedAt: Date.now(),
    accuracy: null,
    lastFixAt: null,
    pointsTotal: 0,
    pointsBackground: 0,
    log: [],
    error: null,
  });
}

export async function startGps() {
  const perm = await LegacyLocation.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    setState({ error: 'Permissão de localização negada. Libere em Ajustes > RaiRun > Localização.' });
    return;
  }

  if (!IS_EXPO_GO) {
    // App instalado: GPS em segundo plano (continua com a tela bloqueada).
    try {
      resetRun('gps', 'segundo-plano');
      backgroundHandle = new LocationUpdatesHandle(TASK_NAME).withProfile(LocationProfile.FITNESS);
      if (await backgroundHandle.hasStarted()) await backgroundHandle.stop();
      await backgroundHandle.start();
      speak('Corrida iniciada. Pode bloquear a tela.');
      return;
    } catch (e) {
      backgroundHandle = null;
      setState({ error: `Segundo plano indisponível (${String(e)}). Usando GPS com tela ligada.` });
    }
  }

  // Expo Go (ou falha acima): GPS só com a tela ligada.
  resetRun('gps', 'tela-ligada');
  legacySub = await LegacyLocation.watchPositionAsync(
    { accuracy: LegacyLocation.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
    (loc) => handlePosition(loc.coords.latitude, loc.coords.longitude, loc.timestamp, loc.coords.accuracy ?? null),
    (reason) => setState({ error: `GPS: ${reason}` }),
  );
  speak('Corrida iniciada. Mantenha a tela ligada.');
}

/** Simulação: inventa um pace que oscila entre 5:35 e 7:05 para testar em casa. */
export function startSimulation() {
  resetRun('simulacao', null);
  const t0 = Date.now();
  simTimer = setInterval(() => {
    const at = Date.now();
    const secs = (at - t0) / 1000;
    const simPace = 380 + 45 * Math.sin((2 * Math.PI * secs) / 90);
    setState({ meters: state.meters + 1000 / simPace });
    evaluate(simPace, at);
  }, 1000);
  speak('Simulação iniciada.');
}

export async function stop() {
  legacySub?.remove();
  legacySub = null;
  if (backgroundHandle) {
    try {
      await backgroundHandle.stop();
    } catch {}
    backgroundHandle = null;
  }
  if (simTimer) clearInterval(simTimer);
  simTimer = null;
  const km = (state.meters / 1000).toFixed(2).replace('.', ',');
  setState({ mode: 'parado' });
  speak(`Corrida encerrada. ${km} quilômetros.`);
}

export const isExpoGo = IS_EXPO_GO;
