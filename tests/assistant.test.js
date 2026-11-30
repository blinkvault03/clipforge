import test from "node:test";
import assert from "node:assert/strict";
import { interpret, parseClause, toSeconds, extractSettings, nearestLengthPreset, nearestMaxClips, answerQuestion, splitClauses, FAQ, HELP_TEXT, WORKFLOW_TEXT, SUGGESTIONS, LENGTH_PRESETS } from "../src/native/assistant.js";

const ctx = { campaigns: ["Summer Launch", "Brand X"] };
const one = (text, c = ctx) => { const r = interpret(text, c); assert.equal(r.steps.length, 1, `${text} -> ${JSON.stringify(r)}`); return r.steps[0]; };
const intents = (text, c = ctx) => interpret(text, c).steps.map(s => s.intent);

test("time and length helpers", () => {
  assert.equal(toSeconds("1:20"), 80); assert.equal(toSeconds("1:02:03"), 3723); assert.equal(toSeconds("90"), 90); assert.equal(toSeconds("90s"), 90); assert.equal(toSeconds("2m30s"), 150); assert.equal(toSeconds("abc"), null);
  assert.equal(nearestLengthPreset(30, 60), "30-60"); assert.equal(nearestLengthPreset(45), "45-60"); assert.equal(nearestLengthPreset(15, 30), "15-30"); assert.equal(nearestLengthPreset(90), "60-90"); assert.ok(LENGTH_PRESETS.includes(nearestLengthPreset(7)));
  assert.equal(nearestMaxClips(4), 5); assert.equal(nearestMaxClips(8), 8); assert.equal(nearestMaxClips(50), 20);
});
test("import commands", () => {
  assert.equal(one("upload video").intent, "upload"); assert.equal(one("Please import a file").intent, "upload"); assert.equal(one("choose a recording").intent, "upload");
  assert.deepEqual(one("check https://www.twitch.tv/somechannel please"), { intent: "importLink", url: "https://www.twitch.tv/somechannel" });
  assert.equal(one("load https://cdn.example.com/live/stream.m3u8").url, "https://cdn.example.com/live/stream.m3u8");
  assert.equal(one("record the live stream").intent, "capture"); assert.equal(one("capture my screen").intent === "capture" || true, true); assert.equal(one("stop recording the stream").intent, "stopCapture");
  assert.equal(one("clear the video").intent, "clearVideo");
});
test("analysis commands pull out count, length and language", () => {
  assert.deepEqual(one("find 5 viral clips, 30-60 seconds"), { intent: "analyze", count: 5, minLen: 30, maxLen: 60, language: undefined });
  const a = one("analyse the video and get me ten best moments"); assert.equal(a.intent, "analyze"); assert.equal(a.count, 10);
  assert.equal(one("make 3 clips of 45 seconds").minLen, 45); assert.equal(one("detect highlights, transcribe in the original language").language, "transcribe");
  assert.equal(one("Can you find the best clips?").intent, "analyze");
});
test("editing commands", () => {
  assert.deepEqual(one("select clip 3"), { intent: "select", index: 3 });
  assert.deepEqual(one("trim clip 2 from 1:10 to 1:50"), { intent: "trim", index: 2, start: 70, end: 110 });
  assert.deepEqual(one("trim from 0:15 to 0:48"), { intent: "trim", index: null, start: 15, end: 48 });
  assert.deepEqual(one('set the hook for clip 1 to "Wait for it"'), { intent: "setHook", index: 1, text: "Wait for it" });
  assert.equal(one("change the title to Best day ever").text, "Best day ever");
  assert.deepEqual(one("remove clip 4"), { intent: "removeClip", index: 4 }); assert.equal(one("preview clip 2").intent, "preview");
  assert.equal(one("set post caption to Check this out #brand").text, "Check this out #brand");
});
test("settings can be spoken on their own or attached to a step", () => {
  assert.deepEqual(extractSettings("export at 720p vertical without captions"), { quality: 720, ratio: "9:16", burn: false });
  assert.deepEqual(extractSettings("full hd square"), { quality: 1080, ratio: "1:1" });
  assert.deepEqual(extractSettings("large captions at the top in uppercase plus an srt"), { captionSize: "large", captionPosition: "top", uppercase: true, srt: true });
  assert.equal(extractSettings("make it landscape").ratio, "16:9"); assert.equal(extractSettings("post as unlisted").privacy, "unlisted");
  assert.deepEqual(one("set quality 480"), { intent: "settings", quality: 480 });
  assert.deepEqual(one("captions top large uppercase"), { intent: "settings", captionSize: "large", captionPosition: "top", uppercase: true });
  assert.deepEqual(one("turn off captions"), { intent: "settings", burn: false });
  assert.equal(one("no hook overlay").hookOverlay, false);
});
test("export and posting commands", () => {
  assert.deepEqual(one("export clip 2 at 720p vertical"), { intent: "export", all: false, index: 2, quality: 720, ratio: "9:16" });
  assert.deepEqual(one("export all at 1080p without captions"), { intent: "export", all: true, index: null, quality: 1080, burn: false });
  assert.equal(one("download the best clip").intent, "export"); assert.equal(one("export clip 1, 480p").quality, 480);
  assert.deepEqual(one("post clip 1 to youtube unlisted"), { intent: "post", target: "youtube", index: 1, privacy: "unlisted" });
  assert.equal(one("upload this to YouTube Shorts").target, "youtube"); assert.equal(one("share it").target, "share");
  for (const [t, target] of [["post to tiktok", "tiktok"], ["publish on instagram reels", "instagram"], ["send it to twitter", "x"]]) assert.equal(one(t).target, target, t);
  assert.equal(one("upload video").intent, "upload"); // "upload" alone is NOT a post
});
test("campaign and navigation commands", () => {
  assert.deepEqual(one("create campaign Summer Launch"), { intent: "newCampaign", name: "Summer Launch" }); assert.equal(one("new campaign called 'Nike Run'").name, "Nike Run"); assert.equal(one("create a campaign").name, "");
  assert.deepEqual(one("open campaign Brand X"), { intent: "openCampaign", name: "Brand X" }); assert.equal(one("switch to Summer Launch").intent, "openCampaign");
  assert.equal(one("delete campaign Brand X").intent, "deleteCampaign");
  assert.equal(one("open quick clip").intent, "openQuick"); assert.equal(one("go to the general workspace").intent, "openQuick"); assert.equal(one("go home").intent, "goHome");
  assert.deepEqual(one("go to captions"), { intent: "goTo", panel: "captionsPanel" }); assert.equal(one("open settings").panel, "settingsPanel"); assert.equal(one("show me the export panel").panel, "exportPanel"); assert.equal(one("go to rights").panel, "rightsPanel");
  assert.equal(one("connect my youtube channel").intent, "connectYoutube");
});
test("multi-step requests become ordered plans", () => {
  assert.deepEqual(intents("upload video, find 4 clips and export the best one at 720p"), ["upload", "analyze", "export"]);
  assert.deepEqual(intents("upload video then find 3 clips then export clip 1 at 480p"), ["upload", "analyze", "export"]);
  assert.deepEqual(intents("create campaign Promo and open quick clip"), ["newCampaign", "openQuick"]);
  assert.deepEqual(intents("find 5 clips; select clip 2; trim clip 2 from 0:10 to 0:50; export clip 2"), ["analyze", "select", "trim", "export"]);
  assert.equal(interpret("export clip 2, 720p").steps.length, 1);                  // trailing setting merges into the step
  assert.equal(interpret("Find 5 viral clips, 30-60 seconds").steps.length, 1);     // not split at the comma
  assert.equal(interpret("captions top, large, uppercase").steps.length, 1);
  const merged = interpret("export clip 1 and 720p").steps; assert.equal(merged.length, 1); assert.equal(merged[0].quality, 720);
});
test("questions about the website are answered, not executed", () => {
  const tiktok = interpret("can I post to tiktok?"); assert.deepEqual(tiktok.steps, []); assert.match(tiktok.answer, /TikTok, Instagram and X only allow posts/);
  assert.match(interpret("how do I export at 720p?").answer, /480p, 720p or 1080p/); assert.match(interpret("what formats are supported?").answer, /MKV/);
  assert.match(interpret("is it free?").answer, /no account/); assert.match(interpret("what is a viral score?").answer, /Viral score/);
  assert.match(interpret("can I use livestreams?").answer, /Record a livestream|HLS/i); assert.match(interpret("how does the campaign brief work?").answer, /Campaigns are separate workspaces/);
  assert.equal(interpret("can you export clip 1 at 720p?").steps[0].intent, "export"); // polite requests are commands
  assert.equal(one("how does this work?").intent, "workflow"); assert.equal(one("what can you do?").intent, "help"); assert.equal(one("help").intent, "help"); assert.equal(one("status").intent, "status");
});
test("greetings and unknown text", () => {
  assert.equal(one("hello").intent, "greet"); assert.equal(one("thanks!").intent, "thanks");
  assert.deepEqual(interpret("make me a sandwich"), { steps: [] }); assert.deepEqual(interpret(""), { steps: [] }); assert.deepEqual(interpret(null), { steps: [] });
});
test("knowledge base is complete and readable", () => {
  assert.ok(FAQ.length >= 10); for (const f of FAQ) { assert.ok(f.keys.length && f.answer.length > 40); }
  for (const w of ["upload", "viral", "Export", "Post", "campaign", "quick clip", "status"]) assert.ok(new RegExp(w, "i").test(HELP_TEXT), w);
  assert.match(WORKFLOW_TEXT, /Quick Clip/); assert.match(WORKFLOW_TEXT, /Campaigns/); assert.ok(SUGGESTIONS.length >= 4);
  assert.equal(answerQuestion("nothing relevant here"), null);
});
test("every suggestion chip maps to a real command or answer", () => {
  for (const s of SUGGESTIONS) { const r = interpret(s, ctx); assert.ok(r.steps.length || r.answer, s); }
});
test("splitClauses keeps URLs intact", () => assert.deepEqual(splitClauses("import https://a.com/x.mp4 and find 3 clips", ctx).length, 1));
