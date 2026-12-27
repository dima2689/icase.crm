/**
 * Единый синглтон звуковой отбивки сканера штрихкодов / IMEI на чистом Web Audio API.
 * - Переиспользует строго ОДИН общий `AudioContext` на всё приложение (независимо от числа сканов в POS, приёмке и инвентаризации).
 * - Автоматически отсоединяет (`disconnect()`) отработавшие узлы `OscillatorNode` и `GainNode` по событию `onended`.
 * - Безопасна в headless-окружениях (Vitest / Playwright), где `AudioContext` может отсутствовать.
 */

export const SCANNER_SOUND_STORAGE_KEY = 'crm_scanner_sound_enabled_v1';
export const SCANNER_SOUND_UPDATED_EVENT = 'crm-scanner-sound-updated';

let sharedAudioContext: AudioContext | null = null;
let audioContextCreationCount = 0;

export function isScannerSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SCANNER_SOUND_STORAGE_KEY);
    if (raw === null || raw === '') return true;
    if (raw === 'false' || raw === '0') return false;
    if (raw === 'true' || raw === '1') return true;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'boolean' ? parsed : true;
  } catch {
    return true;
  }
}

export function setScannerSoundEnabled(enabled: boolean): boolean {
  const next = Boolean(enabled);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SCANNER_SOUND_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(
        new CustomEvent(SCANNER_SOUND_UPDATED_EVENT, { detail: { enabled: next } }),
      );
    } catch {
      // Игнорируем ограничения приватного режима / квоты localStorage
    }
  }
  return next;
}

export function toggleScannerSound(): boolean {
  const next = !isScannerSoundEnabled();
  return setScannerSoundEnabled(next);
}

export function getSharedScannerAudioContext(options?: {
  ignoreGlobalMute?: boolean;
}): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!options?.ignoreGlobalMute && !isScannerSoundEnabled()) return null;

  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (typeof AudioCtxCtor !== 'function') return null;

    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new AudioCtxCtor();
      audioContextCreationCount += 1;
    }
    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch(() => undefined);
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function scheduleSharedScannerTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    frequencyHz: number;
    startOffsetSec: number;
    durationSec: number;
    peakGain: number;
  },
): void {
  const startTime = ctx.currentTime + options.startOffsetSec;
  const stopTime = startTime + options.durationSec;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = options.type;
  osc.frequency.setValueAtTime(options.frequencyHz, startTime);

  gain.gain.setValueAtTime(0.0005, startTime);
  gain.gain.exponentialRampToValueAtTime(
    options.peakGain,
    Math.min(startTime + 0.008, stopTime - 0.005),
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

  osc.connect(gain);
  gain.connect(ctx.destination);

  // Освобождаем ссылки аудиографа сразу после окончания сигнала, чтобы 1000+ сканов за смену не копили узлы в памяти
  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };

  osc.start(startTime);
  osc.stop(stopTime + 0.004);
}

/**
 * Чистый короткий высокий «пик» (~1200 Гц, 80 мс, плавное затухание gain) — успешный скан.
 */
export function playScanSuccess(): void {
  const ctx = getSharedScannerAudioContext();
  if (!ctx) return;
  try {
    scheduleSharedScannerTone(ctx, {
      type: 'sine',
      frequencyHz: 1200,
      startOffsetSec: 0,
      durationSec: 0.08,
      peakGain: 0.08,
    });
  } catch {
    // Безопасно игнорируем сбои аудиодрайвера / автовоспроизведения
  }
}

/**
 * Двойной низкий сигнал (~280 Гц, 120 мс + пауза 60 мс + ~220 Гц, 160 мс) — дубликат или ошибка скана.
 */
export function playScanError(): void {
  const ctx = getSharedScannerAudioContext();
  if (!ctx) return;
  try {
    scheduleSharedScannerTone(ctx, {
      type: 'sawtooth',
      frequencyHz: 280,
      startOffsetSec: 0,
      durationSec: 0.12,
      peakGain: 0.085,
    });
    scheduleSharedScannerTone(ctx, {
      type: 'sawtooth',
      frequencyHz: 220,
      startOffsetSec: 0.18,
      durationSec: 0.16,
      peakGain: 0.09,
    });
  } catch {
    // Безопасно игнорируем сбои аудиодрайвера / автовоспроизведения
  }
}

/**
 * Одиночный средний тон (~600 Гц, 120 мс) — предупреждение (например, несовпадение контрольной цифры Луна).
 */
export function playScanWarning(): void {
  const ctx = getSharedScannerAudioContext();
  if (!ctx) return;
  try {
    scheduleSharedScannerTone(ctx, {
      type: 'triangle',
      frequencyHz: 600,
      startOffsetSec: 0,
      durationSec: 0.12,
      peakGain: 0.08,
    });
  } catch {
    // Безопасно игнорируем сбои аудиодрайвера / автовоспроизведения
  }
}

export function getAudioContextCreationCountForTests(): number {
  return audioContextCreationCount;
}

/**
 * Сброс закэшированного `AudioContext` для изолированных unit-тестов.
 */
export function resetScannerAudioContextForTests(): void {
  if (sharedAudioContext && typeof sharedAudioContext.close === 'function') {
    try {
      void sharedAudioContext.close().catch(() => undefined);
    } catch {
      // ignore
    }
  }
  sharedAudioContext = null;
  audioContextCreationCount = 0;
}
