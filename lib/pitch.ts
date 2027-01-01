import { NOTES, TUNING } from "./chords";

export const midiHz = (midi: number, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);

export function noteName(midi: number) {
  const key = Math.round(midi);
  return NOTES[((key % 12) + 12) % 12] + (Math.floor(key / 12) - 1);
}

/** Match in semitones. In particular the two E strings are two octaves apart. */
export function tuningReading(hz: number, lockedString?: number, a4 = 440) {
  if (!Number.isFinite(hz) || hz <= 0 || !Number.isFinite(a4) || a4 <= 0)
    throw new RangeError("频率必须是正数");
  const pitch = 69 + 12 * Math.log2(hz / a4);
  let index = 0;
  if (lockedString !== undefined) {
    if (!Number.isInteger(lockedString) || lockedString < 1 || lockedString > 6)
      throw new RangeError("吉他弦号应为 1 至 6");
    index = 6 - lockedString;
  } else {
    for (let i = 1; i < TUNING.length; i++) {
      if (Math.abs(pitch - TUNING[i]) < Math.abs(pitch - TUNING[index])) index = i;
    }
  }
  const midi = TUNING[index];
  return {
    string: 6 - index, midi, targetHz: midiHz(midi, a4),
    cents: 100 * (pitch - midi), note: noteName(midi), nearest: noteName(pitch),
  };
}

// Normalizing each side independently tolerates the decay of a plucked string.
function correlation(data: Float32Array, lag: number, mean = 0) {
  let energyA = 0, energyB = 0, dot = 0;
  for (let i = lag; i < data.length; i++) {
    const a = data[i] - mean, b = data[i - lag] - mean;
    energyA += a * a;
    energyB += b * b;
    dot += a * b;
  }
  return energyA && energyB ? dot / Math.sqrt(energyA * energyB) : 0;
}

// Parabolic interpolation at a local maximum, in fractions of one sample.
function offset(left: number, mid: number, right: number) {
  const curvature = 2 * mid - left - right;
  return curvature > 0 ? (right - left) / (2 * curvature) : 0;
}

/** Estimate a single sustained pitch from a recent mono Web Audio frame.
 * No previous frame, audio context or microphone permission is required. */
export function detectPitch(samples: Float32Array, sampleRate: number) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000) return null;
  // Search at a reduced rate. Average before decimating to suppress high-frequency
  // noise, and bound the cost even if the caller supplies a longer recording.
  const stride = Math.max(1, Math.floor(sampleRate / 14000));
  const rate = sampleRate / stride;
  const n = Math.floor(Math.min(samples.length, sampleRate * 0.1) / stride);
  if (n < rate * 0.02) return null;
  const source = samples.subarray(samples.length - n * stride);
  const frame = new Float32Array(n);
  let mean = 0;
  for (let i = 0, j = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < stride; k++) sum += source[j++];
    frame[i] = sum / stride;
    mean += frame[i];
  }
  mean /= n;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    frame[i] -= mean;
    energy += frame[i] * frame[i];
  }
  if (!Number.isFinite(energy) || energy < n * 0.0015 ** 2) return null;
  // Suppress narrow correlation spikes from the high harmonics of the attack.
  // Two passes of the symmetric [1, 2, 1] filter leave the period unchanged.
  for (let pass = 0; pass < 2; pass++) {
    let prev = frame[0];
    for (let i = 0; i < n - 1; i++) {
      const cur = frame[i];
      frame[i] = (prev + 2 * cur + frame[i + 1]) / 4;
      prev = cur;
    }
  }

  // Prefer the first peak close to the best. A multiple period can match as
  // well as the fundamental; a loud second harmonic alone can peak too soon.
  const limit = Math.min(Math.floor(n / 2), Math.ceil(rate / 60));
  const peaks = new Float32Array(limit + 1);
  let left = 1, mid = correlation(frame, 1), best = 0;
  for (let lag = 1; lag <= limit; lag++) {
    const right = correlation(frame, lag + 1);
    if (mid > 0.5 && mid > left && mid >= right) {
      // A cosine peak often falls between samples. Estimating its height
      // avoids favoring a lower octave just because it landed on a sample.
      const cosine = (left + right) / (2 * mid);
      const peak = Math.abs(cosine) < 1
        ? Math.min(1, Math.sqrt(mid ** 2 + (right - left) ** 2 / (4 * (1 - cosine ** 2))))
        : mid;
      peaks[lag] = peak;
      best = Math.max(best, peak);
    }
    left = mid;
    mid = right;
  }
  if (best < 0.78) return null;
  const lag = peaks.findIndex(value => value >= best - 0.015);
  if (lag < rate / 1500) return null;

  // Refine at the input sample rate. Measuring several periods reduces
  // cents jitter on upper frets without expanding the full lag search.
  const peak = lag + offset(
    correlation(frame, lag - 1), correlation(frame, lag), correlation(frame, lag + 1),
  );
  const cycles = Math.max(1, Math.min(8, Math.floor(Math.min(n / 3, rate * 0.02) / peak)));
  const estimate = Math.round(peak * stride * cycles);
  const radius = Math.max(2, stride);
  let exact = estimate, quality = 0;
  for (let i = estimate - radius; i <= estimate + radius; i++) {
    const score = correlation(source, i, mean);
    if (score > quality) {
      quality = score;
      exact = i;
    }
  }
  if (quality < 0.6) return null;
  const before = correlation(source, exact - 1, mean);
  const after = correlation(source, exact + 1, mean);
  if (before > quality || after > quality) return null;
  const delta = offset(before, quality, after);
  const hz = sampleRate * cycles / (exact + delta);
  if (hz < 64 || hz > 1360) return null;
  return { hz, confidence: peaks[lag] };
}
