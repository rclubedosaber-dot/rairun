import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { setAudioModeAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { PaceTracker, formatDuration, formatPace } from './src/pace';
import { Coach, DEFAULT_SETTINGS, Zone, zoneFor } from './src/coach';

type Mode = 'parado' | 'gps' | 'simulacao';

const ZONE_COLORS: Record<Zone, string> = {
  ok: '#1f9d55',
  lento: '#e67e22',
  rapido: '#2f6fdb',
  parado: '#6b7280',
};
const ZONE_LABEL: Record<Zone, string> = {
  ok: 'Ritmo certo',
  lento: 'Lento: acelere',
  rapido: 'Rápido: diminua',
  parado: 'Aguardando movimento',
};

function speak(text: string) {
  Speech.stop();
  Speech.speak(text, { language: 'pt-BR', rate: 1.0 });
}

async function vibrate(zone: Zone) {
  try {
    if (zone === 'lento') {
      // Dois toques: acelere
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setTimeout(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning), 350);
    } else if (zone === 'rapido') {
      // Um toque forte: diminua
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    } else if (zone === 'ok') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  } catch {
    // Vibração indisponível: ignora.
  }
}

export default function App() {
  const [mode, setMode] = useState<Mode>('parado');
  const [fastest, setFastest] = useState(DEFAULT_SETTINGS.fastestSecPerKm);
  const [slowest, setSlowest] = useState(DEFAULT_SETTINGS.slowestSecPerKm);
  const [pace, setPace] = useState<number | null>(null);
  const [meters, setMeters] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const tracker = useRef(new PaceTracker());
  const coach = useRef(new Coach({ ...DEFAULT_SETTINGS }));
  const subscription = useRef<Location.LocationSubscription | null>(null);
  const simTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const metersRef = useRef(0);

  // Mantém a faixa do treinador sincronizada com a tela.
  useEffect(() => {
    coach.current.settings = { ...coach.current.settings, fastestSecPerKm: fastest, slowestSecPerKm: slowest };
  }, [fastest, slowest]);

  // Áudio: tocar mesmo no modo silencioso e abaixar a música durante a fala.
  useEffect(() => {
    setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
      shouldPlayInBackground: true,
    }).catch((e) => setError(`Áudio: ${String(e)}`));
  }, []);

  // Relógio da tela.
  useEffect(() => {
    if (mode === 'parado') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mode]);

  // Limpeza ao fechar o app.
  useEffect(
    () => () => {
      subscription.current?.remove();
      if (simTimer.current) clearInterval(simTimer.current);
    },
    [],
  );

  function updateMeters(m: number) {
    metersRef.current = m;
    setMeters(m);
  }

  function handlePace(p: number | null, at: number) {
    setPace(p);
    const action = coach.current.update(p, at);
    if (action) {
      speak(action.text);
      vibrate(action.zone);
      const hora = new Date(at).toLocaleTimeString('pt-BR');
      setLog((old) => [`${hora}  ${action.text}`, ...old].slice(0, 8));
    }
  }

  function resetRun() {
    tracker.current.reset();
    coach.current.reset();
    setPace(null);
    updateMeters(0);
    setAccuracy(null);
    setLog([]);
    setError(null);
    setStartedAt(Date.now());
    setNow(Date.now());
  }

  async function startGps() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setError('Permissão de localização negada. Libere em Ajustes > Expo Go > Localização.');
      return;
    }
    resetRun();
    await activateKeepAwakeAsync();
    subscription.current = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
      (loc) => {
        setAccuracy(loc.coords.accuracy ?? null);
        tracker.current.add({
          lat: loc.coords.latitude,
          lon: loc.coords.longitude,
          time: loc.timestamp,
          accuracy: loc.coords.accuracy ?? null,
        });
        updateMeters(tracker.current.totalMeters);
        handlePace(tracker.current.currentPace(), loc.timestamp);
      },
      (reason) => setError(`GPS: ${reason}`),
    );
    setMode('gps');
    speak('Corrida iniciada. Boa corrida!');
  }

  // Simulação: inventa um pace que oscila entre 5:35 e 7:05 para testar a voz em casa.
  function startSimulation() {
    resetRun();
    activateKeepAwakeAsync();
    const t0 = Date.now();
    let dist = 0;
    simTimer.current = setInterval(() => {
      const at = Date.now();
      const secs = (at - t0) / 1000;
      const simPace = 380 + 45 * Math.sin((2 * Math.PI * secs) / 90);
      dist += 1000 / simPace;
      updateMeters(dist);
      handlePace(simPace, at);
    }, 1000);
    setMode('simulacao');
    speak('Simulação iniciada.');
  }

  function stop() {
    subscription.current?.remove();
    subscription.current = null;
    if (simTimer.current) clearInterval(simTimer.current);
    simTimer.current = null;
    deactivateKeepAwake();
    setMode('parado');
    const km = (metersRef.current / 1000).toFixed(2).replace('.', ',');
    speak(`Corrida encerrada. ${km} quilômetros.`);
  }

  const zone: Zone =
    mode === 'parado'
      ? 'parado'
      : zoneFor(pace, { ...DEFAULT_SETTINGS, fastestSecPerKm: fastest, slowestSecPerKm: slowest });
  const elapsed = startedAt && mode !== 'parado' ? now - startedAt : 0;

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>
          RaiRun <Text style={styles.subtitle}>prova de conceito</Text>
        </Text>

        <View style={[styles.paceBox, { backgroundColor: ZONE_COLORS[zone] }]}>
          <Text style={styles.paceLabel}>PACE ATUAL (min/km)</Text>
          <Text style={styles.paceValue}>{formatPace(pace)}</Text>
          <Text style={styles.zoneLabel}>{mode === 'parado' ? 'Parado' : ZONE_LABEL[zone]}</Text>
          {mode === 'simulacao' && <Text style={styles.simTag}>SIMULAÇÃO</Text>}
        </View>

        <View style={styles.statsRow}>
          <Stat label="Distância" value={`${(meters / 1000).toFixed(2).replace('.', ',')} km`} />
          <Stat label="Tempo" value={formatDuration(elapsed)} />
          <Stat label="Precisão GPS" value={mode === 'gps' && accuracy != null ? `±${Math.round(accuracy)} m` : '—'} />
        </View>

        <Text style={styles.section}>Faixa de pace desejada (min/km)</Text>
        <PaceStepper label="Mais rápido" value={fastest} onChange={(v) => setFastest(Math.min(v, slowest - 5))} />
        <PaceStepper label="Mais lento" value={slowest} onChange={(v) => setSlowest(Math.max(v, fastest + 5))} />

        {mode === 'parado' ? (
          <>
            <Button label="▶  Iniciar corrida (GPS)" color="#1f9d55" onPress={startGps} />
            <Button label="🧪  Simular corrida (testar em casa)" color="#2f6fdb" onPress={startSimulation} />
            <Button
              label="🔊  Testar voz e vibração"
              color="#374151"
              onPress={() => {
                speak('Teste de voz. Pace 6 e 15. Acelere.');
                vibrate('lento');
              }}
            />
          </>
        ) : (
          <Button label="■  Parar" color="#c0392b" onPress={stop} />
        )}

        {error && <Text style={styles.error}>{error}</Text>}

        <Text style={styles.section}>Últimas orientações</Text>
        {log.length === 0 ? (
          <Text style={styles.logEmpty}>Nenhuma ainda.</Text>
        ) : (
          log.map((l, i) => (
            <Text key={i} style={styles.logLine}>
              {l}
            </Text>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function PaceStepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <Pressable style={styles.stepBtn} onPress={() => onChange(Math.max(180, value - 5))}>
        <Text style={styles.stepBtnText}>−</Text>
      </Pressable>
      <Text style={styles.stepValue}>{formatPace(value)}</Text>
      <Pressable style={styles.stepBtn} onPress={() => onChange(Math.min(900, value + 5))}>
        <Text style={styles.stepBtnText}>+</Text>
      </Pressable>
    </View>
  );
}

function Button({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: color, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#111827', paddingTop: 50 },
  container: { padding: 20, paddingBottom: 60 },
  title: { color: '#fff', fontSize: 28, fontWeight: '800', marginBottom: 16 },
  subtitle: { color: '#9ca3af', fontSize: 14, fontWeight: '400' },
  paceBox: { borderRadius: 20, paddingVertical: 24, alignItems: 'center' },
  paceLabel: { color: '#ffffffcc', fontSize: 13, fontWeight: '600', letterSpacing: 1 },
  paceValue: { color: '#fff', fontSize: 84, fontWeight: '800', fontVariant: ['tabular-nums'] },
  zoneLabel: { color: '#fff', fontSize: 20, fontWeight: '700' },
  simTag: { color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 2, marginTop: 6, opacity: 0.8 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 18 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: '#fff', fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { color: '#9ca3af', fontSize: 12, marginTop: 2 },
  section: { color: '#d1d5db', fontSize: 15, fontWeight: '700', marginTop: 14, marginBottom: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  stepperLabel: { color: '#e5e7eb', fontSize: 16, flex: 1 },
  stepBtn: {
    backgroundColor: '#374151',
    width: 48,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: { color: '#fff', fontSize: 24, fontWeight: '700' },
  stepValue: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '700',
    width: 80,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  button: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 12 },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  error: { color: '#fca5a5', marginTop: 12 },
  logEmpty: { color: '#6b7280' },
  logLine: { color: '#e5e7eb', fontSize: 14, marginBottom: 4, fontVariant: ['tabular-nums'] },
});
