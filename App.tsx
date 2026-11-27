import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { formatDuration, formatPace } from './src/pace';
import { DEFAULT_SETTINGS, Zone, zoneFor } from './src/coach';
import { cue, setupAudio } from './src/feedback';
import * as engine from './src/engine';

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

function useRunState() {
  const [s, setS] = useState(engine.getState());
  useEffect(() => engine.subscribe(setS), []);
  return s;
}

export default function App() {
  const s = useRunState();
  const [now, setNow] = useState(Date.now());
  const [audioError, setAudioError] = useState<string | null>(null);

  useEffect(() => {
    setupAudio().catch((e) => setAudioError(`Áudio: ${String(e)}`));
  }, []);

  // Relógio da tela.
  useEffect(() => {
    if (s.mode === 'parado') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [s.mode]);

  // Tela sempre acesa só quando o GPS depende dela (Expo Go) ou na simulação.
  const needsKeepAwake = s.mode === 'simulacao' || (s.mode === 'gps' && s.gpsSource === 'tela-ligada');
  useEffect(() => {
    if (needsKeepAwake) activateKeepAwakeAsync();
    else deactivateKeepAwake();
  }, [needsKeepAwake]);

  const zone: Zone =
    s.mode === 'parado'
      ? 'parado'
      : zoneFor(s.pace, { ...DEFAULT_SETTINGS, fastestSecPerKm: s.fastest, slowestSecPerKm: s.slowest });
  const elapsed = s.startedAt && s.mode !== 'parado' ? now - s.startedAt : 0;
  const fixAge = s.lastFixAt ? Math.max(0, Math.round((now - s.lastFixAt) / 1000)) : null;
  const error = s.error ?? audioError;

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>
          RaiRun <Text style={styles.subtitle}>prova de conceito · {engine.isExpoGo ? 'Expo Go' : 'app instalado'}</Text>
        </Text>

        <View style={[styles.paceBox, { backgroundColor: ZONE_COLORS[zone] }]}>
          <Text style={styles.paceLabel}>PACE ATUAL (min/km)</Text>
          <Text style={styles.paceValue}>{formatPace(s.pace)}</Text>
          <Text style={styles.zoneLabel}>{s.mode === 'parado' ? 'Parado' : ZONE_LABEL[zone]}</Text>
          {s.mode === 'simulacao' && <Text style={styles.tag}>SIMULAÇÃO</Text>}
          {s.mode === 'gps' && (
            <Text style={styles.tag}>
              {s.gpsSource === 'segundo-plano' ? 'GPS EM SEGUNDO PLANO · PODE BLOQUEAR' : 'GPS COM TELA LIGADA'}
            </Text>
          )}
        </View>

        <View style={styles.statsRow}>
          <Stat label="Distância" value={`${(s.meters / 1000).toFixed(2).replace('.', ',')} km`} />
          <Stat label="Tempo" value={formatDuration(elapsed)} />
          <Stat label="Precisão GPS" value={s.mode === 'gps' && s.accuracy != null ? `±${Math.round(s.accuracy)} m` : '—'} />
        </View>

        {s.mode === 'gps' && (
          <View style={styles.diag}>
            <Text style={styles.diagText}>Pontos do GPS: {s.pointsTotal}</Text>
            <Text style={styles.diagText}>Com a tela bloqueada: {s.pointsBackground}</Text>
            <Text style={styles.diagText}>Último ponto: {fixAge == null ? '—' : `há ${fixAge} s`}</Text>
          </View>
        )}

        <Text style={styles.section}>Faixa de pace desejada (min/km)</Text>
        <PaceStepper
          label="Mais rápido"
          value={s.fastest}
          onChange={(v) => engine.setRange(Math.min(v, s.slowest - 5), s.slowest)}
        />
        <PaceStepper
          label="Mais lento"
          value={s.slowest}
          onChange={(v) => engine.setRange(s.fastest, Math.max(v, s.fastest + 5))}
        />

        {s.mode === 'parado' ? (
          <>
            <Button label="▶  Iniciar corrida (GPS)" color="#1f9d55" onPress={() => engine.startGps()} />
            <Button label="🧪  Simular corrida (testar em casa)" color="#2f6fdb" onPress={() => engine.startSimulation()} />
            <Button
              label="🔊  Testar bipe, voz e vibração"
              color="#374151"
              onPress={() => cue('lento', 'Teste de voz. Pace 6 e 15. Acelere.')}
            />
          </>
        ) : (
          <Button label="■  Parar" color="#c0392b" onPress={() => engine.stop()} />
        )}

        {error && <Text style={styles.error}>{error}</Text>}

        <Text style={styles.section}>Últimas orientações (🔒 = tela bloqueada)</Text>
        {s.log.length === 0 ? (
          <Text style={styles.logEmpty}>Nenhuma ainda.</Text>
        ) : (
          s.log.map((l, i) => (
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
  subtitle: { color: '#9ca3af', fontSize: 13, fontWeight: '400' },
  paceBox: { borderRadius: 20, paddingVertical: 24, alignItems: 'center' },
  paceLabel: { color: '#ffffffcc', fontSize: 13, fontWeight: '600', letterSpacing: 1 },
  paceValue: { color: '#fff', fontSize: 84, fontWeight: '800', fontVariant: ['tabular-nums'] },
  zoneLabel: { color: '#fff', fontSize: 20, fontWeight: '700' },
  tag: { color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 1.5, marginTop: 6, opacity: 0.85 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 18 },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: '#fff', fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { color: '#9ca3af', fontSize: 12, marginTop: 2 },
  diag: { backgroundColor: '#1f2937', borderRadius: 12, padding: 12, marginBottom: 6 },
  diagText: { color: '#d1d5db', fontSize: 14, fontVariant: ['tabular-nums'] },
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
