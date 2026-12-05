/**
 * Procedural ambient sound for focus sessions (WebAudio, no audio files).
 *
 * rain  — pink noise through a high-pass, with slow gusts.
 * brown — integrated white noise, deep and steady.
 * cafe  — band-passed pink noise with a slow murmur modulation.
 *
 * One looping 4 s noise buffer per sound is generated on demand; nothing runs
 * when the sound is off, and the context is suspended on stop.
 */

let context = null;
let current = null;

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  return context;
}

function noiseBuffer(ctx, kind) {
  const length = ctx.sampleRate * 4;
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (kind === 'brown') {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      } else {
        // Paul Kellet's pink noise filter.
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }
    // Cross-fade the loop point to avoid a click.
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i += 1) {
      const t = i / fade;
      data[length - fade + i] = data[length - fade + i] * (1 - t) + data[i] * t;
    }
  }
  return buffer;
}

export function stopAmbient() {
  if (!current) return;
  const { ctx, nodes, gain } = current;
  current = null;
  try {
    gain.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
    setTimeout(() => {
      nodes.forEach(node => { try { node.stop?.(); node.disconnect(); } catch { /* already stopped */ } });
      if (!current) ctx.suspend?.();
    }, 900);
  } catch { /* context closed */ }
}

export function setAmbientVolume(volume) {
  if (!current) return;
  current.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * 0.6, current.ctx.currentTime, 0.2);
}

export async function playAmbient(kind, volume = 0.35) {
  if (current?.kind === kind) {
    setAmbientVolume(volume);
    return true;
  }
  stopAmbient();
  if (!kind || kind === 'none') return false;
  const ctx = getContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx, kind === 'brown' ? 'brown' : 'pink');
  source.loop = true;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  const nodes = [source];
  let tail = source;

  const filter = ctx.createBiquadFilter();
  if (kind === 'rain') {
    filter.type = 'highpass';
    filter.frequency.value = 900;
  } else if (kind === 'cafe') {
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.6;
  } else {
    filter.type = 'lowpass';
    filter.frequency.value = 600;
  }
  tail.connect(filter);
  tail = filter;

  // Slow amplitude modulation: gusts for rain, murmur for the café.
  if (kind === 'rain' || kind === 'cafe') {
    const mod = ctx.createGain();
    mod.gain.value = 0.8;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = kind === 'rain' ? 0.07 : 0.23;
    const depth = ctx.createGain();
    depth.gain.value = kind === 'rain' ? 0.2 : 0.15;
    lfo.connect(depth).connect(mod.gain);
    lfo.start();
    nodes.push(lfo);
    tail.connect(mod);
    tail = mod;
  }

  tail.connect(gain).connect(ctx.destination);
  source.start();
  current = { kind, ctx, nodes, gain };
  setAmbientVolume(volume);
  return true;
}

export function currentAmbient() {
  return current?.kind || 'none';
}
