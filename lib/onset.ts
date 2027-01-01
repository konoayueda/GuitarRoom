/**
 * The analyser returns overlapping slices of the past, not separate chunks.
 * Anchor each sample to the audio clock so repaint delays do not shift hits.
 * The output is the context time (seconds) of a newly detected attack.
 */
export function createOnsetDetector(sampleRate: number) {
  const size = Math.round(sampleRate * 0.004);
  const dcRate = 1 - Math.exp(-2 * Math.PI * 28 / sampleRate);
  const release = Math.exp(-size / sampleRate / 0.036);
  let cursor: number | undefined;
  let lastAttack = -Infinity;
  let previous = 0, dc = 0;
  let count = 0, energy = 0, edge = 0, maxEdge = 0;
  let prevEnergy = 0, prevEdge = 0;
  let envelope = 0, edgeEnvelope = 0;

  return function detect(samples: Float32Array, time: number) {
    const end = Math.round(time * sampleRate);
    const start = end - samples.length;
    if (cursor !== undefined && end <= cursor) return;
    if (cursor === undefined || cursor < start) {
      // Don't turn a discontinuity between buffers into a pick sound.
      cursor = start;
      previous = dc = samples[0] ?? 0;
      count = energy = edge = maxEdge = prevEnergy = prevEdge = 0;
    }

    let onset: number | undefined;
    for (let i = cursor - start; i < samples.length; i++) {
      const sample = samples[i];
      const ac = sample - dc;
      dc += dcRate * ac;
      energy += ac * ac;
      const diffPower = (sample - previous) ** 2;
      edge += diffPower;
      maxEdge = Math.max(maxEdge, diffPower);
      previous = sample;
      if (++count < size) continue;

      // An 8 ms window retains enough of a low E cycle to avoid counting
      // individual peaks. A sharp pick can also brighten a ringing note
      // without making its total level much louder.
      const rms = Math.sqrt((prevEnergy + energy) / (2 * size));
      // A sudden cutoff has one large edge but no sustained pick transient.
      edge -= maxEdge;
      const bright = Math.sqrt((prevEdge + edge) / (2 * size)) * (sampleRate / 48000);
      const rise = rms > 1.55 * envelope + 0.0009;
      const pick = rms > 0.7 * envelope && bright > 1.65 * edgeEnvelope + 0.00025;
      const at = (start + i + 1 - size) / sampleRate;
      // Treat the strings of a single strum as one attack.
      if (rms >= 0.003 && (rise || pick) && at - lastAttack >= 0.075) {
        lastAttack = onset = Math.max(0, at);
      }
      envelope = Math.max(rms, envelope * release);
      edgeEnvelope = Math.max(bright, edgeEnvelope * release);
      prevEnergy = energy;
      prevEdge = edge;
      count = energy = edge = maxEdge = 0;
    }
    cursor = end;
    return onset;
  };
}
