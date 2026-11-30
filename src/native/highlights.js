/**
 * ClipForge V6.6 — Local-first viral-moment detector.
 *
 * Backward-compatible exports:
 *   clamp, scoreText, energyPerSecond, findViralMoments
 *
 * Improvements over V6.5:
 * - richer hooks, questions, numbers, named-entity-like specifics and contrast cues
 * - stronger payoff / complete-thought scoring
 * - filler and repetition penalties
 * - transcript-aware candidate windows and existing audio-energy support
 * - stable candidate shape and overlap suppression
 *
 * This is a deterministic heuristic detector, not an LLM or visual-understanding model.
 */

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const HOOK_WORDS = /\b(wait|no way|listen|look|watch this|here'?s why|here'?s how|secret|mistake|never|always|nobody|everyone|crazy|insane|unbelievable|shocking|actually|here'?s the thing|the truth|guess what|imagine|you won'?t believe|i can'?t believe|how to|why|stop|don'?t|the problem is|the reason is|what happens when)\b/i;
const EMOTION_WORDS = /\b(love|hate|best|worst|amazing|incredible|terrible|awesome|hilarious|funny|scary|insane|crazy|wow|omg|oh my god|holy|no way|what the|unreal|clutch|epic|legendary|disgusting|beautiful|dead|screaming|laughing|cry|crying|shocked|surprised|furious|terrified|brilliant)\b/i;
const LAUGH = /\b(ha(ha)+|lol|lmao|haha|hehe|rofl)\b/i;
const NUMBER_CLAIM = /\b(?:\d+(?:[.,]\d+)?\s?(?:%|percent|x|times|million|billion|thousand|k|dollars?|\$|years?|days?|hours?|minutes?|seconds?)|\$\s?\d+|top\s+\d+|\d+\s+(?:ways|things|tips|reasons|steps|mistakes|rules|lessons))\b/i;
const CONTRAST = /\b(but|however|instead|rather|except|although|even though|on the other hand|the catch|turns out|until|suddenly|plot twist|what changed|compared to)\b/i;
const PAYOFF = /\b(so that'?s why|that means|which means|in other words|the result|as a result|that'?s how|therefore|finally|the answer|here'?s the takeaway|remember this|that'?s the trick)\b/i;
const FILLER_ONLY = /^(um+|uh+|you know|like|so|and|okay|ok|yeah|mm+|hmm+)[.!?,\s]*$/i;
const FILLERS = /\b(um+|uh+|erm|you know|i mean|basically|literally|like)\b/gi;
const INCOMPLETE_END = /\b(and|but|or|because|so|if|when|which|that|to|with|for|the|a|an|of|in|on|at)\s*[,;:—-]*$/i;

const words = t => (String(t || "").toLowerCase().match(/[a-z0-9'$%]+/g) || []);

function countMatches(text, regex) {
  return (String(text || "").match(new RegExp(regex.source, "gi")) || []).length;
}

function repetitionRatio(tokens) {
  if (tokens.length < 8) return 0;
  const counts = new Map();
  for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1);
  const repeated = [...counts.values()].reduce((sum, n) => sum + Math.max(0, n - 2), 0);
  return clamp(repeated / tokens.length, 0, 1);
}

/** Score a block of transcript text. Signals are normalized to 0..1. */
export function scoreText(text, spanSeconds = 0) {
  const t = String(text || "").trim();
  const w = words(t);
  const reasons = [];
  if (!w.length || FILLER_ONLY.test(t)) {
    return {
      hook: 0, emotion: 0, punch: 0, pace: 0,
      specificity: 0, contrast: 0, payoff: 0, fillerPenalty: 0,
      completion: 0, reasons
    };
  }

  const openingText = t.slice(0, 180);
  const hookHits = countMatches(openingText, HOOK_WORDS);
  const questionAtStart = /^\s*(why|how|what|who|when|where|did|do|does|is|are|can|could|would|have|has)\b/i.test(openingText);
  const hook = clamp(
    (hookHits ? 0.48 + Math.min(0.18, (hookHits - 1) * 0.06) : 0) +
    (/\?/.test(openingText) ? 0.22 : 0) +
    (questionAtStart ? 0.12 : 0) +
    (NUMBER_CLAIM.test(openingText) ? 0.18 : 0), 0, 1
  );

  const emoHits = countMatches(t, EMOTION_WORDS) + (LAUGH.test(t) ? 2 : 0);
  const emotion = clamp(emoHits * 0.24, 0, 1);
  const punctuation = countMatches(t, /[!?]/);
  const punch = clamp(punctuation * 0.15 + (/\b[A-Z]{3,}\b/.test(t) ? 0.12 : 0), 0, 1);

  const wps = spanSeconds > 0 ? w.length / spanSeconds : 0;
  const pace = clamp(wps / 2.8, 0, 1);

  const hasNumber = NUMBER_CLAIM.test(t);
  const hasSpecificTerm = /\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){0,2}\b/.test(t);
  const specificity = clamp((hasNumber ? 0.55 : 0) + (hasSpecificTerm ? 0.28 : 0) +
    (/\b(first|second|third|exactly|specific|percent|number|step \d+)\b/i.test(t) ? 0.22 : 0), 0, 1);

  const contrast = clamp((CONTRAST.test(t) ? 0.62 : 0) +
    (/\b(on one side|the opposite|the difference|rather than)\b/i.test(t) ? 0.25 : 0), 0, 1);
  const payoff = clamp((PAYOFF.test(t) ? 0.7 : 0) +
    (/\b(so|because|which is why|that'?s why)\b/i.test(t) ? 0.2 : 0), 0, 1);

  const fillerCount = countMatches(t, FILLERS);
  const fillerPenalty = clamp((fillerCount / Math.max(1, w.length)) * 5 + repetitionRatio(w) * 0.7, 0, 0.65);
  const completion = INCOMPLETE_END.test(t) ? 0 : (/[.!?]["')\]]?$/.test(t) ? 1 : 0.55);

  if (hook >= 0.55) reasons.push("strong hook");
  if (hasNumber) reasons.push("specific number/claim");
  if (specificity >= 0.5 && !hasNumber) reasons.push("specific detail");
  if (emotion >= 0.24) reasons.push("emotional reaction");
  if (LAUGH.test(t)) reasons.push("laughter");
  if (punch >= 0.3) reasons.push("punchy delivery");
  if (contrast >= 0.6) reasons.push("contrast or turning point");
  if (payoff >= 0.6) reasons.push("explanation/payoff");
  if (fillerPenalty >= 0.2) reasons.push("filler/repetition");

  return { hook, emotion, punch, pace, specificity, contrast, payoff, fillerPenalty, completion, reasons };
}

/** Per-second loudness (0..1), normalized against the 95th percentile. */
export function energyPerSecond(samples, sampleRate) {
  if (!samples?.length || !(sampleRate > 0)) return [];
  const n = Math.ceil(samples.length / sampleRate);
  const rms = new Array(n).fill(0);
  for (let s = 0; s < n; s++) {
    const a = s * sampleRate, b = Math.min(samples.length, a + sampleRate);
    let sum = 0;
    for (let i = a; i < b; i++) sum += samples[i] * samples[i];
    rms[s] = b > a ? Math.sqrt(sum / (b - a)) : 0;
  }
  const sorted = [...rms].sort((x, y) => x - y);
  const ref = sorted[Math.floor(sorted.length * 0.95)] || sorted[sorted.length - 1] || 1;
  return rms.map(v => clamp(ref > 0 ? v / ref : 0, 0, 1));
}

const meanOf = (arr, a, b) => {
  const lo = Math.max(0, Math.floor(a)), hi = Math.min(arr.length, Math.ceil(b));
  if (hi <= lo) return 0;
  let s = 0;
  for (let i = lo; i < hi; i++) s += arr[i];
  return s / (hi - lo);
};

/**
 * Build ranked, non-overlapping clip candidates.
 * @param transcript [{text, timestamp:[start,end]}]
 * @param duration total video seconds
 * @param opts {minLen,maxLen,maxClips,energy,maxOverlap}
 * @returns [{start,end,score,viral,reason,quote,signals,title?}] best first
 */
export function findViralMoments(transcript, duration, opts = {}) {
  const { minLen = 30, maxLen = 60, maxClips = 8, energy = [], maxOverlap = 0.25 } = opts;
  if (!(duration >= minLen) || minLen > maxLen) return [];

  const source = Array.isArray(transcript) ? transcript : [];
  const segs = source
    .filter(c => Array.isArray(c.timestamp) && Number.isFinite(c.timestamp[0]))
    .map((c, i) => {
      const start = clamp(c.timestamp[0], 0, duration);
      const next = source[i + 1]?.timestamp?.[0];
      const rawEnd = Number.isFinite(c.timestamp[1]) ? c.timestamp[1] :
        (Number.isFinite(next) ? next : start + 3);
      return { text: String(c.text || "").trim(), start,
        end: clamp(Math.max(rawEnd, start + 0.5), 0, duration) };
    })
    .filter(s => s.end > s.start && s.text);

  const proposals = [];
  const hasEnergy = Array.isArray(energy) && energy.length > 0;
  const energyMean = hasEnergy ? meanOf(energy, 0, energy.length) : 0;

  const addWindow = (start, end, segsIn) => {
    const text = segsIn.map(s => s.text).join(" ").trim();
    const span = Math.max(1, end - start);
    const head = segsIn.filter(s => s.start < start + 8).map(s => s.text).join(" ");
    const whole = scoreText(text, span);
    const opening = scoreText(head, Math.min(8, span));
    const eMean = hasEnergy ? meanOf(energy, start, end) : 0;
    const eRel = hasEnergy && energyMean > 0 ? clamp(eMean / (energyMean * 1.6), 0, 1) : 0;
    let ePeak = 0;
    if (hasEnergy) {
      for (let s = Math.floor(start); s < Math.ceil(end); s++) ePeak = Math.max(ePeak, energy[s] || 0);
    }

    const lastText = segsIn.length ? segsIn[segsIn.length - 1].text : "";
    const payoff = /[.!?]["')\]]?$/.test(lastText) && !INCOMPLETE_END.test(lastText) ? 1 :
      (whole.completion >= 0.5 ? 0.5 : 0);
    const reasons = [...new Set([
      ...(opening.hook >= 0.5 ? ["strong opening hook"] : []),
      ...whole.reasons.filter(r => r !== "strong hook")
    ])];
    if (eRel >= 0.55 || ePeak >= 0.95) reasons.push("high audio energy");
    if (payoff >= 0.5) reasons.push("complete ending");

    const weights = hasEnergy
      ? { hook: 0.20, emotion: 0.13, punch: 0.07, pace: 0.08, energy: 0.23, payoff: 0.07, opening: 0.08, specificity: 0.06, contrast: 0.04, textPayoff: 0.04 }
      : { hook: 0.25, emotion: 0.16, punch: 0.08, pace: 0.10, energy: 0, payoff: 0.09, opening: 0.10, specificity: 0.09, contrast: 0.06, textPayoff: 0.07 };

    const rawScore =
      weights.hook * whole.hook +
      weights.emotion * whole.emotion +
      weights.punch * whole.punch +
      weights.pace * whole.pace +
      weights.energy * clamp(0.6 * eRel + 0.4 * ePeak, 0, 1) +
      weights.payoff * payoff +
      weights.opening * opening.hook +
      weights.specificity * whole.specificity +
      weights.contrast * whole.contrast +
      weights.textPayoff * whole.payoff;
    const score = clamp(rawScore * (1 - whole.fillerPenalty), 0, 1);

    proposals.push({
      start, end, score, viral: Math.round(score * 100),
      reason: reasons.length ? [...new Set(reasons)].join(" · ") : "steady, informative stretch",
      quote: text.slice(0, 220),
      signals: {
        hook: whole.hook, emotion: whole.emotion, punch: whole.punch,
        pace: whole.pace, energy: eRel, peak: ePeak, payoff,
        specificity: whole.specificity, contrast: whole.contrast,
        fillerPenalty: whole.fillerPenalty, completion: whole.completion
      }
    });
  };

  // Transcript-anchored windows: start at natural speech boundaries.
  for (let i = 0; i < segs.length; i++) {
    const start = Math.max(0, segs[i].start - 0.3);
    if (start + minLen > duration) break;
    let end = null;
    const inWin = [];
    for (let j = i; j < segs.length; j++) {
      if (segs[j].end - start > maxLen) break;
      inWin.push(segs[j]);
      if (segs[j].end - start >= minLen) end = segs[j].end;
    }
    if (end === null) end = Math.min(duration, start + minLen);
    end = Math.min(duration, Math.max(end + 0.3, start + minLen));
    if (end - start > maxLen) end = start + maxLen;
    addWindow(start, end, inWin.filter(s => s.start < end));
  }

  // If there is no transcript, offer only genuinely energetic windows.
  if (!proposals.length && hasEnergy) {
    const len = clamp(Math.round((minLen + maxLen) / 2), minLen, maxLen);
    for (let s = 0; s + len <= duration; s += Math.max(5, Math.floor(len / 3))) {
      addWindow(s, s + len, []);
    }
    for (const p of proposals) {
      p.reason = p.reason === "steady, informative stretch"
        ? "audio energy (no speech detected)" : p.reason;
    }
    return pickTop(proposals.filter(p => p.signals.energy >= 0.5 || p.signals.peak >= 0.95), maxClips, maxOverlap);
  }
  return pickTop(proposals, maxClips, maxOverlap);
}

function overlapFraction(a, b) {
  const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  return overlap <= 0 ? 0 : overlap / Math.min(a.end - a.start, b.end - b.start);
}

function pickTop(proposals, maxClips, maxOverlap) {
  const chosen = [];
  for (const p of [...proposals].sort((a, b) => b.score - a.score)) {
    if (p.score < 0.12) continue;
    if (chosen.every(c => overlapFraction(c, p) <= maxOverlap)) chosen.push(p);
    if (chosen.length >= maxClips) break;
  }
  return chosen;
}
