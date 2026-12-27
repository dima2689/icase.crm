import {
  getSharedScannerAudioContext,
  scheduleSharedScannerTone,
} from '../../utils/scannerAudio';

export type ScanFeedbackKind = 'found' | 'duplicate' | 'surplus';

/**
 * Короткий звуковой сигнал через единый глобальный синглтон `AudioContext` (`scannerAudio.ts`) + тактильный отклик.
 * Исключает создание второго экземпляра `AudioContext` при работе в разделе инвентаризации.
 */
export function triggerScanFeedback(kind: ScanFeedbackKind, soundEnabled = true): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (kind === 'found') {
        navigator.vibrate(50);
      } else if (kind === 'duplicate') {
        navigator.vibrate(30);
      } else {
        navigator.vibrate([80, 40, 80]);
      }
    }
  } catch {
    // ignore vibration errors on unsupported browsers
  }

  if (!soundEnabled) return;

  const ctx = getSharedScannerAudioContext({ ignoreGlobalMute: true });
  if (!ctx) return;

  try {
    if (kind === 'found') {
      scheduleSharedScannerTone(ctx, {
        type: 'sine',
        frequencyHz: 880,
        startOffsetSec: 0,
        durationSec: 0.07,
        peakGain: 0.08,
      });
      scheduleSharedScannerTone(ctx, {
        type: 'sine',
        frequencyHz: 1175,
        startOffsetSec: 0.065,
        durationSec: 0.09,
        peakGain: 0.09,
      });
    } else if (kind === 'duplicate') {
      scheduleSharedScannerTone(ctx, {
        type: 'triangle',
        frequencyHz: 540,
        startOffsetSec: 0,
        durationSec: 0.06,
        peakGain: 0.06,
      });
      scheduleSharedScannerTone(ctx, {
        type: 'triangle',
        frequencyHz: 540,
        startOffsetSec: 0.08,
        durationSec: 0.06,
        peakGain: 0.06,
      });
    } else {
      scheduleSharedScannerTone(ctx, {
        type: 'sawtooth',
        frequencyHz: 330,
        startOffsetSec: 0,
        durationSec: 0.11,
        peakGain: 0.07,
      });
      scheduleSharedScannerTone(ctx, {
        type: 'sawtooth',
        frequencyHz: 235,
        startOffsetSec: 0.12,
        durationSec: 0.16,
        peakGain: 0.08,
      });
    }
  } catch {
    // ignore audio errors under strict autoplay policies
  }
}
