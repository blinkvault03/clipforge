/**
 * ClipForge Assistant: a local command interpreter (no cloud AI, no API key, nothing leaves the device).
 *
 * interpret(text, {campaigns:[names]}) turns a typed sentence into a plan of steps such as
 *   {intent:"analyze", count:5, minLen:30, maxLen:60}  or  {intent:"export", index:2, quality:720}
 * The page then runs each step by driving the same controls a person would click. Questions about the
 * website ("can I post to TikTok?") are answered from the built-in guide.
 */

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
const words2num = s => (/^\d+$/.test(s) ? Number(s) : NUM_WORDS[String(s).toLowerCase()] ?? null);
const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)";

/** "1:20" -> 80, "1:02:03" -> 3723, "80", "80s", "1m20s", "2 min" -> seconds (null if unreadable). */
export function toSeconds(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  let m;
  if ((m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(s))) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  if ((m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(s))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = /^(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes?)\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?)?$/.exec(s))) return Number(m[1]) * 60 + Number(m[2] || 0);
  if ((m = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?$/.exec(s))) return Number(m[1]);
  return null;
}

/** The clip-length presets offered by the Analysis panel. */
export const LENGTH_PRESETS = ["15-30", "20-45", "30-60", "45-60", "60-90"];
export function nearestLengthPreset(min, max = min) {
  const best = LENGTH_PRESETS.map(p => { const [a, b] = p.split("-").map(Number); return { p, fits: min >= a && max <= b, span: b - a, dist: Math.abs(a - min) + Math.abs(b - max) }; });
  const fit = best.filter(x => x.fits).sort((x, y) => x.span - y.span)[0];
  return (fit || best.sort((x, y) => x.dist - y.dist)[0]).p;
}
export const MAX_CLIP_OPTIONS = [3, 5, 8, 12, 20];
export const nearestMaxClips = n => MAX_CLIP_OPTIONS.find(o => o >= n) || 20;

const URL_RE = /https?:\/\/[^\s<>"']+/i;

/** Settings that can ride along with any command ("export clip 2 at 720p without captions"). */
export function extractSettings(t) {
  const s = {};
  let m;
  if ((m = /\b(480|720|1080)\s*p?\b/.exec(t))) s.quality = Number(m[1]);
  else if (/\bfull\s*hd\b/.test(t)) s.quality = 1080; else if (/\bhd\b/.test(t)) s.quality = 720;
  if (/\b9\s*:\s*16\b|\bvertical\b|\bportrait\b|\bshorts?\s*(?:format|size)\b/.test(t)) s.ratio = "9:16";
  else if (/\b1\s*:\s*1\b|\bsquare\b/.test(t)) s.ratio = "1:1";
  else if (/\b16\s*:\s*9\b|\blandscape\b|\bwidescreen\b|\bhorizontal\b/.test(t)) s.ratio = "16:9";
  if (/\b(?:no|without|disable|turn off|remove|hide|skip)\s+(?:burn(?:ed|t)?(?:[- ]in)?\s+)?(?:captions?|subtitles?)\b|\bcaptions?\s+off\b/.test(t)) s.burn = false;
  else if (/\b(?:with|enable|turn on|add|burn(?:ed|t)?(?:[- ]in)?|embed)\s+(?:the\s+)?(?:captions?|subtitles?)\b|\bcaptions?\s+on\b/.test(t)) s.burn = true;
  const aboutCaptions = /\b(?:captions?|subtitles?)\b/.test(t);
  if (aboutCaptions && (m = /\b(small|medium|large|big)\b/.exec(t))) s.captionSize = m[1].replace("big", "large");
  if (aboutCaptions && (m = /\b(top|middle|center|centre|bottom)\b/.exec(t))) s.captionPosition = m[1].replace(/middle|centre/, "center");
  if (/\b(?:uppercase|all caps|capital letters)\b/.test(t)) s.uppercase = !/\b(?:no|not|without|disable)\s+(?:uppercase|all caps)\b/.test(t);
  if (/\b(?:srt|subtitle file|caption file)\b/.test(t)) s.srt = !/\b(?:no|without|skip)\s+(?:an?\s+)?(?:srt|subtitle file|caption file)\b/.test(t);
  if (/\b(?:no|without|disable|remove|hide)\s+(?:the\s+)?(?:hook|title)(?:\s+overlay)?\b/.test(t)) s.hookOverlay = false;
  else if (/\b(?:with|enable|show)\s+(?:the\s+)?(?:hook|title)(?:\s+overlay)?\b/.test(t)) s.hookOverlay = true;
  if (/\bprivate\b/.test(t)) s.privacy = "private"; else if (/\bunlisted\b/.test(t)) s.privacy = "unlisted"; else if (/\bpublic\b/.test(t)) s.privacy = "public";
  return s;
}
const hasSettings = s => Object.keys(s).some(k => k !== "privacy");

function clipIndex(t) {
  const m = new RegExp(`\\b(?:clip|moment|highlight|number|no\\.?|#)\\s*#?\\s*${NUM}\\b`).exec(t) || /#\s*(\d+)\b/.exec(t);
  const n = m ? words2num(m[1]) : null;
  return n && n > 0 ? n : null;
}
function lengthFrom(t) {
  let m = /(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:s|sec|secs|seconds?)\b/.exec(t) || /\b(?:between)\s+(\d+)\s*(?:and)\s*(\d+)\s*(?:s|sec|secs|seconds?)?\b/.exec(t);
  if (m) return { minLen: Math.min(+m[1], +m[2]), maxLen: Math.max(+m[1], +m[2]) };
  if ((m = /(\d+)\s*(?:s|sec|secs|seconds?)\b(?:\s*(?:long|clips?|shorts?|each))?/.exec(t)) && !/\bfrom\b|\bat\b|\btrim\b/.test(t.slice(0, m.index + 1))) return { minLen: +m[1], maxLen: +m[1] };
  if (/\b(?:a|1|one)\s*minute\b/.test(t)) return { minLen: 45, maxLen: 60 };
  return {};
}
const stripQuotes = s => String(s).trim().replace(/^["“'‘]|["”'’]$/g, "").trim();
const cleanName = s => stripQuotes(s).replace(/[.!?]+$/, "").slice(0, 80);

const PANEL_WORDS = [
  [/\b(?:import|source|upload(?:ing)? area|video source)\b/, "sourcePanel"], [/\banaly(?:s|z)(?:is|er)\b|\bai\b/, "analysisPanel"], [/\breview\b|\bclips? list\b/, "reviewPanel"],
  [/\b(?:editor|trim(?:ming)?)\b/, "trimPanel"], [/\bcaptions?\b|\bsubtitles?\b/, "captionsPanel"], [/\b(?:brief|rules|campaign settings)\b/, "campaignPanel"],
  [/\b(?:rights|permissions?)\b/, "rightsPanel"], [/\bexport\b/, "exportPanel"], [/\b(?:post|publish)\b/, "publishPanel"],
  [/\bchannels?\b|\byoutube connection\b/, "channelsPanel"], [/\bsettings?\b/, "settingsPanel"]
];

/** Parse ONE clause into a step, or null. */
export function parseClause(raw, ctx = {}) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const t = text.toLowerCase().replace(/\s+/g, " ").replace(/^(?:please|pls|hey|ok(?:ay)?|now)[, ]+/, "").replace(/^(?:can|could|would|will) you (?:please )?/, "").replace(/^(?:i want to|i'd like to|i need to|let's|lets|i want you to|go ahead and)\s+/, "");
  const settings = extractSettings(t);
  const idx = clipIndex(t);
  let m;

  const url = URL_RE.exec(text);
  if (url) return { intent: "importLink", url: url[0].replace(/[),.;]+$/, "") };

  // campaigns
  if (/\b(?:create|new|add|make|start|set up|setup)\b.*\bcampaign\b/.test(t)) {
    const n = /\bcampaign\b\s*(?:called|named|for|:|-)?\s*["“']?(.+?)["”']?\s*$/i.exec(text);
    let name = n ? cleanName(n[1]) : "";
    if (/^(?:please|now|for me|with|and|that|which)\b/i.test(name) || /^(?:a|an|the|new|another)$/i.test(name)) name = "";
    return { intent: "newCampaign", name };
  }
  if (/\b(?:delete|remove)\b.*\bcampaign\b/.test(t)) { const n = /\bcampaign\b\s*(?:called|named)?\s*["“']?(.+?)["”']?\s*$/i.exec(text); return { intent: "deleteCampaign", name: n ? cleanName(n[1]) : "" }; }
  if ((m = /\b(?:open|switch to|go to|use|select|show|load)\b.*?\bcampaign\b\s*(?:called|named|:)?\s*["“']?(.*?)["”']?\s*$/i.exec(text))) return { intent: "openCampaign", name: cleanName(m[1]) };
  if (ctx.campaigns?.length) {
    const named = ctx.campaigns.find(c => c && t.includes(c.toLowerCase()) && /\b(?:open|switch|go to|use|select|show|work on)\b/.test(t));
    if (named) return { intent: "openCampaign", name: named };
  }
  if (/\b(?:go|take me|back|open|show)\b.*\bhome\b|^home$/.test(t)) return { intent: "goHome" };
  if (/\b(?:open|switch to|go to|use|start|show)\b.*\b(?:quick clip|quick clipping|general (?:clipping|mode|workspace|use)|normal clipping|regular clipping|studio)\b|^quick clip$/.test(t)) return { intent: "openQuick" };

  if (/\b(?:panel|section|page|tab|screen)\b/.test(t) && /\b(?:go to|open|show|take me|jump|scroll|navigate|bring up)\b/.test(t)) for (const [re, id] of PANEL_WORDS) if (re.test(t)) return { intent: "goTo", panel: id };

  // export / post / share
  const postVerb = /\b(?:post|publish|upload|share|send|put)\b/.test(t);
  const target = /\b(?:youtube|shorts|yt)\b/.test(t) ? "youtube" : /\btiktok\b/.test(t) ? "tiktok" : /\b(?:instagram|reels|insta)\b/.test(t) ? "instagram" : /\b(?:twitter|x\.com)\b|\bon x\b|\bto x\b/.test(t) ? "x" : /\b(?:share sheet|share it|share clip|share the clip|share this)\b|^share$/.test(t) ? "share" : null;
  if (postVerb && target) return { intent: "post", target, index: idx, ...pick(settings, ["privacy"]), ...pick(settings, ["quality", "ratio", "burn"]) };
  if (/\b(?:export|render|download|save|get)\b/.test(t) && /\b(?:srt|subtitle file|caption file)\b/.test(t) && !/\b(?:clip|mp4|video)\b/.test(t)) return { intent: "settings", srt: true, note: "srt" };
  if (/\b(?:export|render|download|save|exporting)\b/.test(t) && !/\b(?:settings?|quality only)\b/.test(t) || /^(?:mp4|download)$/.test(t)) {
    const all = /\b(?:all|every|each|everything|zip|batch)\b/.test(t) && !idx;
    return { intent: "export", all, index: idx, ...settings };
  }

  // import / capture
  if (/\b(?:stop|end|finish)\b.*\b(?:capture|recording|record)\b/.test(t)) return { intent: "stopCapture" };
  if (/\b(?:record|capture)\b.*\b(?:live|stream|tab|screen|broadcast)\b|\b(?:live|stream)\b.*\b(?:record|capture)\b/.test(t)) return { intent: "capture" };
  if (/\b(?:clear|remove|reset|close|delete|discard)\b.*\b(?:video|footage|source|file|everything)\b/.test(t) && !idx) return { intent: "clearVideo" };

  // analysis
  if (/\b(?:analy[sz]e|analy[sz]is|detect|extract|transcribe|scan)\b/.test(t) || (/\b(?:find|get|make|create|generate|cut|give me|show me|pull|pick)\b/.test(t) && /\b(?:clips?|moments?|highlights?|shorts?|viral|best parts?)\b/.test(t) && !/\b(?:trim|remove|delete)\b/.test(t))) {
    const c = new RegExp(`\\b${NUM}\\s*(?:best\\s+|top\\s+|viral\\s+)?(?:clips?|moments?|highlights?|shorts?)\\b`).exec(t) || new RegExp(`\\btop\\s+${NUM}\\b`).exec(t);
    const lang = /\b(?:original language|same language|don'?t translate|no translation|transcribe only)\b/.test(t) ? "transcribe" : /\b(?:translate|english captions|in english)\b/.test(t) ? "translate" : undefined;
    return { intent: "analyze", count: c ? words2num(c[1]) : null, ...lengthFrom(t), language: lang, ...pick(settings, ["quality", "ratio", "burn"]) };
  }

  // upload picker
  if (/\b(?:upload|import|load|open|choose|pick|browse|add|select)\b/.test(t) && /\b(?:video|file|footage|recording|clip|vod|mp4|movie|stream)\b/.test(t) && !idx) return { intent: "upload" };
  if (/^(?:upload|import|browse)$/.test(t)) return { intent: "upload" };

  // clip editing
  if ((m = /\btrim\b.*?(\d+(?::\d+){0,2}(?:\.\d+)?|\d+\s*m(?:in)?(?:\s*\d+\s*s)?)\s*(?:to|-|–|until|and)\s*(\d+(?::\d+){0,2}(?:\.\d+)?|\d+\s*m(?:in)?(?:\s*\d+\s*s)?)/.exec(t)) || (m = /\b(?:from|start(?:ing)? at)\s+(\d+(?::\d+){0,2}(?:\.\d+)?)\s*(?:to|-|–|until|end(?:ing)? at)\s*(\d+(?::\d+){0,2}(?:\.\d+)?)/.exec(t)) && /\b(?:trim|cut|set|change|make|clip)\b/.test(t)) {
    const a = toSeconds(m[1]), b = toSeconds(m[2]);
    if (a !== null && b !== null) return { intent: "trim", index: idx, start: a, end: b };
  }
  if ((m = /\b(?:set|add|change|make|write|use|update)\b.*\b(?:hook|title|headline)\b\s*(?:to|as|:|=|saying|says)?\s*(.+)$/i.exec(text)) && !/\b(?:no|without|hide|remove)\b.*\b(?:hook|title)\b/.test(t)) {
    const val = stripQuotes(m[1].replace(/^(?:for\s+)?(?:clip|moment)\s*#?\d+\s*(?:to|as|:)?\s*/i, "")); if (val && !/^(?:overlay|on|off)$/i.test(val)) return { intent: "setHook", index: idx, text: val.slice(0, 90) };
  }
  if ((m = /\b(?:set|write|use|change|update|add)\b.*\b(?:post caption|post text|post description|description|caption text)\b\s*(?:to|as|:|=)?\s*(.+)$/i.exec(text))) return { intent: "setCaption", text: stripQuotes(m[1]).slice(0, 2000) };
  if (/\b(?:remove|delete|drop|discard)\b.*\b(?:clip|moment|highlight)\b/.test(t)) return { intent: "removeClip", index: idx };
  if (/\b(?:preview|play|watch)\b/.test(t) && /\b(?:clip|moment|highlight|it)\b/.test(t)) return { intent: "preview", index: idx };
  if (idx && /\b(?:select|pick|choose|open|show|go to|edit|use|switch to|jump to)\b/.test(t)) return { intent: "select", index: idx };

  if (hasSettings(settings) && (/\b(?:set|change|switch|use|make|turn|enable|disable|choose|update|default|quality|resolution|ratio|format|captions?|subtitles?|uppercase)\b/.test(t) || t.split(" ").length <= 5)) return { intent: "settings", ...settings };

  // navigation, meta
  if (/\bconnect\b.*\byoutube\b|\bsign in\b.*\byoutube\b/.test(t)) return { intent: "connectYoutube" };
  if (/\b(?:go to|open|show|take me to|jump to|scroll to|navigate to)\b/.test(t)) for (const [re, id] of PANEL_WORDS) if (re.test(t)) return { intent: "goTo", panel: id };
  if (/^(?:help|\?|commands|what can you do\??|what can i say\??|how do i use (?:this|you)\??|show commands)$/.test(t) || /\bwhat can you (?:do|help)\b|\bwhat commands\b|\bcommand list\b/.test(t)) return { intent: "help" };
  if (/\b(?:how does (?:this|it|the (?:site|website|app)) work|explain the workflow|walk me through|give me (?:a )?tour|workflow|getting started|how to start|where do i start)\b/.test(t)) return { intent: "workflow" };
  if (/^(?:status|where am i|what'?s loaded|what is loaded|progress|summary)\b|\b(?:what(?:'s| is) (?:the )?status|current status|what do i have|show status)\b/.test(t)) return { intent: "status" };
  if (/^(?:hi|hello|hey|yo|good (?:morning|afternoon|evening)|sup)\b/.test(t)) return { intent: "greet" };
  if (/^(?:thanks|thank you|thx|cheers|great|nice|cool|awesome)\b/.test(t)) return { intent: "thanks" };
  return null;
}
function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }

/** Split a message into clauses on strong separators, then on " and " only when every side is a real command. */
export function splitClauses(text, ctx = {}) {
  const strong = String(text).split(/\s*(?:;|,\s*then\b|\band then\b|\bthen\b|\bafter that\b|\bnext\b|\bfinally\b|\bonce (?:that'?s|it'?s) done\b)\s*/i).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const part of strong) {
    if (URL_RE.test(part) || !/\band\b|,/i.test(part)) { out.push(part); continue; }
    const bits = part.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map(s => s.trim()).filter(Boolean);
    const parsed = bits.map(b => parseClause(b, ctx));
    const realStep = p => p && !["settings", "greet", "thanks"].includes(p.intent);
    const distinct = parsed.every((p, i) => i === 0 || !p || !parsed[i - 1] || p.intent !== parsed[i - 1].intent);
    if (bits.length > 1 && parsed.filter(realStep).length >= 2 && parsed.every(Boolean) && distinct) out.push(...bits); else out.push(part);
  }
  return out;
}

/**
 * Main entry. Returns {steps:[...], answer?:string}.
 * - steps: commands to execute in order (settings spoken inside a step stay on that step)
 * - answer: set when the text is a question about the website and no command was found
 */
export function interpret(text, ctx = {}) {
  const raw = String(text ?? "").trim();
  if (!raw) return { steps: [] };
  if (/^(?:can i|could i|how (?:do|can|to|should|would) (?:i|you|we)|what(?:'s| is| are| about)?|why|is it|are there|does|do i|will|where|which|is there)\b/i.test(raw) && !/^what can you do|^what can i say|^what commands|^what(?:'s| is) (?:the )?status|^what(?:'s| is) loaded/i.test(raw)) {
    const a = answerQuestion(raw); if (a) return { steps: [], answer: a };
  }
  const steps = [];
  for (const clause of splitClauses(raw, ctx)) { const s = parseClause(clause, ctx); if (s) steps.push(s); }
  if (steps.length) {
    // A bare "settings" clause that follows an export/analyze step belongs to that step (e.g. "export clip 1, 720p").
    const merged = [];
    for (const s of steps) {
      const prev = merged[merged.length - 1];
      if (s.intent === "settings" && prev && ["export", "analyze", "post"].includes(prev.intent)) Object.assign(prev, s, { intent: prev.intent });
      else merged.push(s);
    }
    return { steps: merged };
  }
  const answer = answerQuestion(raw);
  return answer ? { steps: [], answer } : { steps: [] };
}

/* -------------------------------------------------------------- knowledge */
export const FAQ = [
  { keys: ["tiktok", "instagram", "reels", "twitter", "post directly", "direct post", "auto post"], answer: "YouTube is a true direct upload (Post Clips → Upload to YouTube, with your Google Client ID in Connected Channels). TikTok, Instagram and X only allow posts from their approved server apps, so a website can't post for you. For those, ClipForge exports the clip, copies your caption and opens the platform's upload page, or uses your phone's share sheet." },
  { keys: ["youtube link", "twitch", "vimeo", "kick", "paste link", "url", "download youtube", "download twitch"], answer: "YouTube, Twitch, Vimeo and Kick links show an embedded preview only. Platforms don't let other websites pull their video files. To clip one, upload the recording you own or are authorised to edit, or play it in another tab and use “Record live stream”. Direct .mp4/.webm links and .m3u8 (HLS) streams can be imported when the host allows browser access." },
  { keys: ["live", "livestream", "stream", "hls", "m3u8", "twitch live"], answer: "For livestreams: (1) record it with “Record a livestream” (share the tab and tick “share tab audio”), (2) import an .m3u8 link you're authorised to use, or (3) upload the VOD/recording afterwards. Encrypted or DRM streams are never bypassed." },
  { keys: ["quality", "resolution", "480", "720", "1080", "export size"], answer: "Export in 480p, 720p or 1080p (Export panel or say “export clip 1 at 720p”). In 9:16 that is 480×854, 720×1280 or 1080×1920. 1080p looks best but is slowest in the browser." },
  { keys: ["caption", "subtitle", "burn", "embed", "srt"], answer: "Captions come from on-device Whisper. Edit the text in the Captions panel, choose size/position/uppercase, and exports burn them into the MP4. Turn on “Also download .srt” for a subtitle file. If the caption font can't download, the clip still exports without burned-in captions and tells you." },
  { keys: ["viral", "score", "moment", "highlight", "best clips", "how are clips chosen"], answer: "Viral score (0–100) combines opening hook strength, emotional/reaction words, laughter, numbers and claims, pacing, audio energy (shouts, hype, laughs) and a clean ending. Weak moments are never padded in, so you may get fewer clips than you asked for." },
  { keys: ["campaign", "brief", "logo", "rules", "brand"], answer: "Campaigns are separate workspaces. Press “+ New” under Campaigns, name it, paste the brief and tap Analyse brief. It then enforces clip length, required hashtags/terms, prohibited terms, platform, logo overlay and caption on every clip, and keeps its own video and clips. Quick Clip is the general workspace with none of those rules." },
  { keys: ["quick clip", "general", "normal clip", "without campaign"], answer: "Quick Clip is the general workspace: import, AI analysis, review, trim, captions, export and post. There are no campaign rules, logos or permission records, only a simple “I own this video or have permission” tick." },
  { keys: ["format", "webm", "mkv", "avi", "mp4", "mov", "file type", "supported", "upload"], answer: "Upload MP4, MOV, WebM, MKV, AVI, FLV, WMV, TS, 3GP, MPG and more (up to ~2 GB). Formats browsers can't play get an automatic preview copy. Exports are always H.264/AAC MP4." },
  { keys: ["private", "privacy", "data", "server", "uploaded", "where does my video go"], answer: "Your videos are processed on your device with Whisper and FFmpeg in the browser. Nothing is uploaded to a ClipForge server. Only when you press Upload to YouTube does the clip go to YouTube, using your own sign-in." },
  { keys: ["slow", "stuck", "loading", "memory", "crash", "error", "fail"], answer: "First use downloads the speech model and FFmpeg, which can take a minute. Long or large videos need free memory; try 480p, a shorter source, or the Tiny speech model. If something fails, the status line under the panel says why. Tell me what it says and I'll help." },
  { keys: ["rights", "permission", "copyright", "own"], answer: "Only clip content you own or have permission to edit and republish. Quick Clip asks for a simple confirmation; campaigns can store verified permission records with allowed platforms and monetisation scope. This is a workflow check, not legal advice." },
  { keys: ["price", "free", "cost", "account", "login", "sign up"], answer: "ClipForge runs entirely in your browser with no account, no API key and no fee. Posting to YouTube uses your own Google sign-in." }
];
export function answerQuestion(text) {
  const t = String(text).toLowerCase();
  let best = null, bestScore = 0;
  for (const f of FAQ) { const s = f.keys.reduce((n, k) => n + (t.includes(k) ? (k.includes(" ") ? 2 : 1) : 0), 0); if (s > bestScore) { best = f; bestScore = s; } }
  return bestScore > 0 && /\?|\b(?:how|what|why|can|could|does|do|is|are|where|which|when|will|should|tell me|explain)\b/.test(t) ? best.answer : null;
}

export const HELP_TEXT = [
  "I operate the website for you. Try:",
  "• “Upload video” or paste a link",
  "• “Find 5 viral clips, 30-60 seconds”",
  "• “Select clip 2”, “trim clip 2 from 1:10 to 1:50”, “set hook to Wait for it”",
  "• “Captions top, large, uppercase” · “no captions”",
  "• “Export clip 2 at 720p vertical” · “export all at 1080p”",
  "• “Post clip 1 to YouTube (unlisted)” · “share” · “post to TikTok”",
  "• “Create campaign Summer Launch” · “open campaign Summer Launch” · “open quick clip”",
  "• “Go to captions” · “status” · “how does this work?”"
].join("\n");

export const WORKFLOW_TEXT = [
  "Quick Clip (general use): Import → AI Analysis → Review & trim → Captions → Export (480p/720p/1080p) → Post.",
  "Campaigns: create a campaign, paste its brief, then run the same steps with that campaign's rules (clip length, hashtags, banned terms, logo, platform, rights check) applied. Each campaign keeps its own video and clips.",
  "Tell me what to do in plain words, for example “upload video, find 5 clips, export the best one at 720p”."
].join("\n");

export const SUGGESTIONS = ["How does this work?", "Upload video", "Find 5 viral clips", "Export clip 1 at 720p", "Create campaign Summer Launch", "Post clip 1 to YouTube"];
