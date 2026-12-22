export type ScanFeedbackKind = 'found' | 'duplicate' | 'surplus';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freqHz: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType,
  gainPeak = 0.08,
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqHz, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

/**
 * Короткий звуковой сигнал через Web Audio API (без внешних mp3-файлов) + тактильный отклик.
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

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    if (kind === 'found') {
      scheduleTone(ctx, 880, 0, 0.07, 'sine', 0.08);
      scheduleTone(ctx, 1175, 0.065, 0.09, 'sine', 0.09);
    } else if (kind === 'duplicate') {
      scheduleTone(ctx, 540, 0, 0.06, 'triangle', 0.06);
      scheduleTone(ctx, 540, 0.08, 0.06, 'triangle', 0.06);
    } else {
      scheduleTone(ctx, 330, 0, 0.11, 'sawtooth', 0.07);
      scheduleTone(ctx, 235, 0.12, 0.16, 'sawtooth', 0.08);
    }
  } catch {
    // ignore audio errors under strict autoplay policies
  }
}
