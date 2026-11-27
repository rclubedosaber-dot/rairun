// Saídas para o corredor: bipe, voz e vibração.
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';

import type { Zone } from './coach';

const SOUNDS: Partial<Record<Zone, number>> = {
  lento: require('../assets/sounds/acelere.wav'),
  rapido: require('../assets/sounds/diminua.wav'),
  ok: require('../assets/sounds/ok.wav'),
};

const players: Partial<Record<Zone, AudioPlayer>> = {};

/** Prepara o áudio: toca no modo silencioso, em segundo plano e abaixa a música durante a fala. */
export async function setupAudio() {
  await setAudioModeAsync({
    playsInSilentMode: true,
    interruptionMode: 'duckOthers',
    shouldPlayInBackground: true,
  });
  for (const zone of Object.keys(SOUNDS) as Zone[]) {
    if (!players[zone]) players[zone] = createAudioPlayer(SOUNDS[zone]!);
  }
}

export function speak(text: string) {
  Speech.stop();
  Speech.speak(text, { language: 'pt-BR', rate: 1.0 });
}

function beep(zone: Zone) {
  const p = players[zone];
  if (!p) return;
  p.seekTo(0)
    .catch(() => {})
    .finally(() => p.play());
}

async function vibrate(zone: Zone) {
  try {
    if (zone === 'lento') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setTimeout(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning), 350);
    } else if (zone === 'rapido') {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    } else if (zone === 'ok') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  } catch {
    // Vibração indisponível (por exemplo, com o app em segundo plano): ignora.
  }
}

/** Bipe + vibração e, logo depois, a fala. */
export function cue(zone: Zone, text: string) {
  beep(zone);
  vibrate(zone);
  setTimeout(() => speak(text), 450);
}
