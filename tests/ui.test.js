import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { html, moduleScript, bootApp } from "./helpers/fake-dom.js";
import { SUGGESTIONS } from "../src/native/assistant.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const sectionHtml = id => { const m = new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`).exec(html); assert.ok(m, id); return m[0]; };
const flush = (ms = 8) => new Promise(r => setTimeout(r, ms));
const texts = t => t.$("chatLog").children.map(r => r.children[0]?.textContent ?? "");
const say = async (t, msg, wait = 12) => { t.$("chatInput").value = msg; const before = t.$("chatLog").children.length; t.$("chatSend").click(); await flush(wait); return texts(t).slice(before + 1); };
const visible = (t, id) => !t.$(id).hidden;
const subHrefs = t => [...t.$("cfQuickSub").children, ...t.$("cfCampaignNav").children.flatMap(c => c.children?.length && c.className.includes("cf-sub") ? c.children : [])].map(a => a.getAttribute("href"));

/* ------------------------------------------------------------- static checks */
test("every element id is unique", () => assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []));
test("one sidebar, one menu toggle, one classic-free module script", () => {
  assert.equal((html.match(/class="cf-sidebar"/g) || []).length, 1); assert.equal((html.match(/id="cfMenuToggle"/g) || []).length, 1);
  assert.equal((html.match(/<script/g) || []).length, 1); assert.match(html, /<script type="module">/);
  assert.equal((moduleScript.match(/function initSidebar/g) || []).length, 1);
});
test("static sidebar links point at real sections; every workspace panel exists", () => {
  const hrefs = [...html.matchAll(/<a class="cf-nav[^"]*" id="[^"]+" href="#([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(hrefs.sort(), ["channelsPanel", "home", "settingsPanel"]); for (const h of hrefs) assert.ok(ids.includes(h), h);
  for (const id of ["navQuick", "cfQuickSub", "cfNewCampaign", "cfCampaignNav"]) assert.ok(ids.includes(id), id);
  for (const id of ["home", "sourcePanel", "analysisPanel", "reviewPanel", "trimPanel", "captionsPanel", "campaignPanel", "rightsPanel", "exportPanel", "publishPanel", "channelsPanel", "settingsPanel"]) assert.match(html, new RegExp(`<section[^>]*id="${id}"`), id);
});
test("campaign-only controls live only inside the campaign panels (Quick Clip has none of them)", () => {
  const campaignOnly = ["campaignLogo", "campaignBrief", "requiredTerms", "prohibitedTerms", "campaignEnabled", "campaignDuration", "campaignPlatform", "parseBrief", "saveCampaign", "campaignDelete", "rightsRecord", "rightsBasis", "saveRights"];
  const inside = sectionHtml("campaignPanel") + sectionHtml("rightsPanel"), outside = html.replace(sectionHtml("campaignPanel"), "").replace(sectionHtml("rightsPanel"), "");
  for (const id of campaignOnly) { assert.ok(inside.includes(`id="${id}"`), `${id} should be in a campaign panel`); assert.ok(!outside.includes(`id="${id}"`), `${id} leaks outside the campaign panels`); }
  for (const id of ["sourcePanel", "analysisPanel", "reviewPanel", "trimPanel", "captionsPanel", "exportPanel", "publishPanel"]) assert.doesNotMatch(sectionHtml(id), /logo|campaign brief|prohibited/i, id);
});
test("home page explains the workflow and hosts the assistant", () => {
  const home = sectionHtml("home");
  for (const w of ["How ClipForge works", "Quick Clip", "Campaigns", "AI analysis", "Export", "Post"]) assert.ok(home.includes(w), w);
  for (const id of ["assistant", "chatLog", "chatInput", "chatSend", "chatChips", "homeQuick", "homeCampaign"]) assert.ok(home.includes(`id="${id}"`), id);
});
test("CSS: hidden views really hide; sidebar fixed on desktop and off-canvas on small screens", () => {
  assert.match(html, /\[hidden\]\{display:none!important\}/); assert.match(html, /\.cf-sidebar\{position:fixed;[^}]*left:0;top:66px;bottom:0;width:248px/);
  assert.match(html, /@media\(max-width:850px\)[\s\S]*\.cf-menu-toggle\{display:block\}[\s\S]*translateX\(-105%\)/); assert.match(html, /main\{max-width:none;margin:0 0 0 248px/);
});
test("every id the script reads exists in the markup", () => {
  const used = new Set([...moduleScript.matchAll(/\$\('([A-Za-z0-9_]+)'\)/g)].map(m => m[1]));
  for (const id of used) assert.ok(ids.includes(id), `script uses #${id} but it is not in the page`);
});
test("every local module import resolves and the imported names exist", async () => {
  for (const m of moduleScript.matchAll(/import \{([^}]+)\} from '(\.\/[^']+)'/g)) {
    assert.ok(existsSync(join(root, m[2])), m[2]); const mod = await import(join(root, m[2]));
    for (const name of m[1].split(",").map(s => s.trim()).filter(Boolean)) assert.ok(name in mod, `${m[2]} does not export ${name}`);
  }
});
test("no broken asset paths, single valid document, uploads accept all video types", () => {
  for (const m of html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)) assert.ok(/^https:\/\//.test(m[1]) || existsSync(join(root, m[1])), m[1]);
  assert.equal((html.match(/<html/g) || []).length, 1); assert.ok(html.indexOf("</head>") < html.indexOf("<body>"));
  const accept = /id="fileInput" type="file" accept="([^"]+)"/.exec(html)[1]; for (const e of ["video/*", ".mkv", ".avi", ".flv", ".wmv", ".ts", ".3gp", ".mpg", ".webm", ".mp4", ".mov"]) assert.ok(accept.includes(e), e);
  for (const q of ["480", "720", "1080"]) assert.match(html, new RegExp(`<option value="${q}"`));
});

/* --------------------------------------------------------- behaviour (fake DOM) */
test("opens on Home: only the home view is visible, the assistant greets, chips are shown", async () => {
  const t = await bootApp();
  try {
    assert.ok(visible(t, "home")); for (const id of ["studio", "channelsPanel", "settingsPanel"]) assert.ok(!visible(t, id), id);
    assert.match(texts(t)[0], /ClipForge Assistant/); assert.equal(t.$("chatChips").children.length, SUGGESTIONS.length); assert.ok(t.$("navHome").classList.contains("active"));
    assert.match(t.$("cfCampaignNav").children[0].textContent, /No campaigns yet/);
  } finally { t.restore(); }
});
test("Quick Clip opens the general workspace: no campaign panels, seven working sidebar links", async () => {
  const t = await bootApp();
  try {
    t.$("navQuick").click(); assert.ok(visible(t, "studio")); assert.ok(!visible(t, "home"));
    assert.ok(!visible(t, "campaignPanel")); assert.ok(!visible(t, "rightsPanel")); assert.match(t.$("wsTitle").textContent, /Quick Clip/); assert.match(t.$("exportAll").textContent, /Export all clips/);
    const hrefs = t.$("cfQuickSub").children.map(a => a.getAttribute("href")); assert.deepEqual(hrefs, ["#sourcePanel", "#analysisPanel", "#reviewPanel", "#trimPanel", "#captionsPanel", "#exportPanel", "#publishPanel"]);
    for (const h of hrefs) { const id = h.slice(1); assert.ok(t.els.has(id), id); assert.ok(!t.$(id).hidden, `${id} hidden`); }
    t.$("cfQuickSub").children[3].click(); assert.ok(t.$("cfQuickSub").children[3].classList.contains("active")); assert.ok(t.$("navQuick").classList.contains("open"));
    t.$("wsHome").click(); assert.ok(visible(t, "home")); assert.equal(t.$("cfQuickSub").children.length, 0);
  } finally { t.restore(); }
});
test("campaigns: + New creates one in the sidebar and opens ITS workspace with all campaign tools; it opens only when pressed", async () => {
  const t = await bootApp();
  try {
    t.$("cfNewCampaign").click();
    assert.ok(visible(t, "studio")); assert.ok(visible(t, "campaignPanel")); assert.ok(visible(t, "rightsPanel")); assert.match(t.$("wsTitle").textContent, /Campaign: Campaign 1/); assert.match(t.$("exportAll").textContent, /compliant/);
    const nav = t.$("cfCampaignNav"); assert.equal(nav.children[0].dataset.campaignId.length > 0, true); assert.ok(nav.children[0].classList.contains("open"));
    const links = nav.children[1].children.map(a => a.getAttribute("href")); assert.deepEqual(links, ["#campaignPanel", "#sourcePanel", "#analysisPanel", "#reviewPanel", "#trimPanel", "#captionsPanel", "#rightsPanel", "#exportPanel", "#publishPanel"]);
    for (const h of links) assert.ok(!t.$(h.slice(1)).hidden, h);
    // leaving the campaign: Quick Clip hides the campaign tools again, Home hides everything
    t.$("navQuick").click(); assert.ok(!visible(t, "campaignPanel")); assert.ok(!visible(t, "rightsPanel"));
    t.$("wsHome").click(); assert.ok(!visible(t, "studio"));
    t.$("cfCampaignNav").children[0].click(); assert.ok(visible(t, "studio")); assert.ok(visible(t, "campaignPanel"), "pressing the campaign opens it");
    const saved = JSON.parse(t.mem["clipforge.campaigns.v2"]); assert.equal(saved.campaigns.length, 1);
  } finally { t.restore(); }
});
test("several campaigns appear in the sidebar, are independent, and keep their own form values", async () => {
  const t = await bootApp();
  try {
    t.$("navQuick").click(); t.$("postCaption").value = "quick caption"; t.$("importRights").checked = true;
    t.$("cfNewCampaign").click(); assert.equal(t.$("postCaption").value, ""); assert.equal(t.$("importRights").checked, false, "permission tick does not leak into a new campaign");
    t.$("campaignName").value = "Brand X"; t.$("requiredTerms").value = "#brandx"; t.$("postCaption").value = "Brand X caption"; t.$("exportQuality").value = "720"; t.$("saveCampaign").click();
    t.$("cfNewCampaign").click(); t.$("campaignName").value = "Summer"; t.$("saveCampaign").click();
    const buttons = () => t.$("cfCampaignNav").children.filter(c => c.dataset?.campaignId);
    assert.equal(buttons().length, 2); assert.deepEqual(buttons().map(b => b.children[1].textContent), ["Brand X", "Summer"]);
    buttons()[0].click(); assert.equal(t.$("campaignName").value, "Brand X"); assert.equal(t.$("postCaption").value, "Brand X caption"); assert.equal(t.$("exportQuality").value, "720"); assert.equal(t.$("requiredTerms").value, "#brandx");
    buttons()[1].click(); assert.equal(t.$("campaignName").value, "Summer"); assert.equal(t.$("postCaption").value, "");
    t.$("navQuick").click(); assert.equal(t.$("postCaption").value, "quick caption"); assert.equal(t.$("importRights").checked, true);
    const saved = JSON.parse(t.mem["clipforge.campaigns.v2"]); assert.equal(saved.campaigns.length, 2); assert.equal(saved.campaigns[0].quality, 720); assert.equal(saved.campaigns[0].required, "#brandx");
  } finally { t.restore(); }
});
test("deleting the open campaign returns Home; saved campaigns are restored next visit but do not auto-open", async () => {
  const t = await bootApp();
  try { t.$("cfNewCampaign").click(); t.$("campaignDelete").click(); assert.ok(visible(t, "home")); assert.equal(JSON.parse(t.mem["clipforge.campaigns.v2"]).campaigns.length, 0); } finally { t.restore(); }
  const state = JSON.stringify({ campaigns: [{ id: "c1", name: "Saved one", duration: "45", platform: "TikTok", ratio: "1:1", quality: 480, required: "", prohibited: "", caption: "hello", brief: "", enabled: true }], activeId: "c1" });
  const t2 = await bootApp({ storage: { "clipforge.campaigns.v2": state } });
  try {
    assert.ok(visible(t2, "home")); assert.ok(!visible(t2, "studio"), "campaign must open only when pressed"); assert.equal(t2.$("cfCampaignNav").children.length, 1);
    t2.$("cfCampaignNav").children[0].click(); assert.ok(visible(t2, "campaignPanel")); assert.equal(t2.$("campaignName").value, "Saved one"); assert.equal(t2.$("exportQuality").value, "480"); assert.equal(t2.$("exportRatio").value, "1:1"); assert.equal(t2.$("postCaption").value, "hello"); assert.equal(t2.$("exportSize").textContent, "480 × 480");
  } finally { t2.restore(); }
});
test("mobile menu toggle opens and closes the sidebar; backdrop, Escape and nav clicks close it", async () => {
  const t = await bootApp();
  try {
    const sb = t.$("cfSidebar"), tg = t.$("cfMenuToggle"), bd = t.$("cfBackdrop");
    tg.click(); assert.ok(sb.classList.contains("open")); assert.ok(bd.classList.contains("show")); assert.equal(tg.getAttribute("aria-expanded"), "true");
    tg.click(); assert.ok(!sb.classList.contains("open")); tg.click(); t.pressKey("Escape"); assert.ok(!sb.classList.contains("open")); tg.click(); bd.click(); assert.ok(!sb.classList.contains("open"));
    tg.click(); t.$("navQuick").click(); assert.ok(!sb.classList.contains("open")); assert.ok(visible(t, "studio"));
    tg.click(); t.$("navSettings").click(); assert.ok(!sb.classList.contains("open")); assert.ok(visible(t, "settingsPanel")); assert.ok(!visible(t, "studio"));
    t.$("navChannels").click(); assert.ok(visible(t, "channelsPanel")); t.$("navHome").click(); assert.ok(visible(t, "home"));
  } finally { t.restore(); }
});
test("export quality and ratio controls update the output size", async () => {
  const t = await bootApp();
  try { for (const [r, q, s] of [["9:16", "480", "480 × 854"], ["9:16", "720", "720 × 1280"], ["16:9", "1080", "1920 × 1080"], ["1:1", "720", "720 × 720"]]) { t.$("exportRatio").value = r; t.$("exportQuality").value = q; t.$("exportQuality").fire("change"); assert.equal(t.$("exportSize").textContent, s); } } finally { t.restore(); }
});
test("link box: platform links preview, bad input explains itself, direct media needs the permission tick", async () => {
  const t = await bootApp();
  try {
    t.$("navQuick").click();
    t.$("sourceUrl").value = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"; t.$("previewLink").click(); assert.equal(t.$("linkPreview").hidden, false); assert.match(t.$("linkPreview").children[0].src, /youtube\.com\/embed\/dQw4w9WgXcQ/);
    t.$("sourceUrl").value = "https://www.twitch.tv/somechannel"; t.$("previewLink").click(); assert.match(t.$("linkPreview").children[0].src, /parent=user\.github\.io/);
    t.$("sourceUrl").value = "nonsense"; t.$("previewLink").click(); assert.match(t.$("linkStatus").textContent, /not a valid URL/);
    t.$("sourceUrl").value = "https://cdn.example.com/live/stream.m3u8"; t.$("importRights").checked = false; t.$("previewLink").click(); assert.match(t.$("linkStatus").textContent, /permission box/);
    t.$("fileInput").fire("change", { target: { files: [{ name: "notes.txt", type: "text/plain", size: 100 }] } }); assert.match(t.$("sourceStatus").textContent, /does not look like a video/);
  } finally { t.restore(); }
});
test("buttons with no video loaded give guidance instead of failing", async () => {
  const t = await bootApp();
  try {
    t.$("navQuick").click(); await t.$("analyzeBtn").onclick(); t.$("applyTrim").click(); assert.match(t.$("trimStatus").textContent, /Select a moment/);
    await t.$("exportSelected").onclick(); await t.$("exportAll").onclick(); t.$("previewClip").click(); t.$("removeClip").click();
    await t.$("postYoutube").onclick(); assert.match(t.$("postStatus").textContent, /Select a clip first/); await t.$("shareClip").onclick(); await t.platformButtons[0].fire("click");
    t.$("startCapture").click(); assert.match(t.$("captureStatus").textContent, /permission box|cannot capture/);
  } finally { t.restore(); }
});
test("rights records and the campaign brief analyser work inside a campaign", async () => {
  const t = await bootApp();
  try {
    t.$("cfNewCampaign").click();
    t.$("saveRights").click(); assert.match(t.$("rightsList").textContent, /Enter creator/);
    t.$("creatorName").value = "Creator A"; t.$("evidenceUrl").value = "https://example.com/proof"; t.$("allowedPlatforms").selectedOptions = [{ value: "TikTok" }]; t.$("recordVerified").checked = true; t.$("saveRights").click();
    assert.equal(JSON.parse(t.mem["clipforge.rights.v2"])[0].status, "approved");
    t.$("campaignBrief").value = "Clip duration: 45 seconds for TikTok in 720p. Use #Launch. Caption: Watch now #Launch"; t.$("parseBrief").click();
    assert.equal(t.$("campaignDuration").value, "45"); assert.equal(t.$("campaignPlatform").value, "TikTok"); assert.equal(t.$("exportQuality").value, "720"); assert.match(t.$("requiredTerms").value, /#Launch/); assert.match(t.$("postCaption").value, /Watch now/);
  } finally { t.restore(); }
});
test("settings save defaults and clear-all wipes saved data and leaves any open campaign", async () => {
  const t = await bootApp();
  try {
    t.$("defQuality").value = "480"; t.$("defRatio").value = "1:1"; t.$("saveSettings").click(); assert.deepEqual(JSON.parse(t.mem["clipforge.settings.v1"]), { quality: "480", ratio: "1:1" });
    t.$("cfNewCampaign").click(); t.$("clearData").click(); assert.equal(t.mem["clipforge.settings.v1"], undefined); assert.equal(t.mem["clipforge.campaigns.v2"], undefined); assert.match(t.$("wsTitle").textContent, /Quick Clip/); assert.ok(!visible(t, "campaignPanel"));
  } finally { t.restore(); }
});

/* ------------------------------------------------------------- AI assistant chat */
test("assistant: answers questions and explains the workflow", async () => {
  const t = await bootApp();
  try {
    assert.match((await say(t, "how does this work?")).join(" "), /Quick Clip.*Import/s);
    assert.match((await say(t, "can I post to tiktok?")).join(" "), /TikTok, Instagram and X only allow posts/);
    assert.match((await say(t, "help")).join(" "), /Upload video/); assert.match((await say(t, "hello")).join(" "), /Hi!/);
    assert.match((await say(t, "make me a sandwich")).join(" "), /didn’t understand/);
    assert.match((await say(t, "status")).join(" "), /Workspace: Quick Clip.*Video: none loaded/s);
  } finally { t.restore(); }
});
test("assistant: creates, opens and deletes campaigns without leaving Home", async () => {
  const t = await bootApp();
  try {
    assert.match((await say(t, "create campaign Brand X")).join(" "), /Created campaign “Brand X”/); assert.ok(visible(t, "home"), "chat keeps you on Home");
    const names = () => t.$("cfCampaignNav").children.filter(c => c.dataset?.campaignId).map(b => b.children[1].textContent); assert.deepEqual(names(), ["Brand X"]);
    assert.match((await say(t, "status")).join(" "), /campaign “Brand X”/); assert.match((await say(t, "open quick clip")).join(" "), /Quick Clip is open/); assert.match((await say(t, "status")).join(" "), /Quick Clip \(general\)/);
    assert.match((await say(t, "open campaign brand x")).join(" "), /Opened campaign “Brand X”/); assert.match((await say(t, "open campaign nothing")).join(" "), /Which campaign/);
    assert.ok(t.$("chatLog").children.some(r => r.children[0]?.textContent?.startsWith("Open campaign")), "offers a button to open the workspace");
    assert.match((await say(t, "delete campaign Brand X")).join(" "), /Deleted campaign “Brand X”/); assert.deepEqual(names(), []);
  } finally { t.restore(); }
});
test("assistant: settings commands drive the real controls", async () => {
  const t = await bootApp();
  try {
    await say(t, "set quality 720 vertical"); assert.equal(t.$("exportQuality").value, "720"); assert.equal(t.$("exportRatio").value, "9:16"); assert.equal(t.$("exportSize").textContent, "720 × 1280");
    await say(t, "export size 480"); await say(t, "set quality 1080 landscape"); assert.equal(t.$("exportSize").textContent, "1920 × 1080");
    await say(t, "large captions at the top in uppercase"); assert.equal(t.$("captionSize").value, "large"); assert.equal(t.$("captionPosition").value, "top"); assert.equal(t.$("captionUpper").checked, true);
    await say(t, "turn off captions"); assert.equal(t.$("burnCaptions").checked, false); await say(t, "turn on captions"); assert.equal(t.$("burnCaptions").checked, true);
    await say(t, "set post caption to Watch now #brand"); assert.equal(t.$("postCaption").value, "Watch now #brand");
    assert.equal(t.$("dashQuality").textContent, "1080p");
  } finally { t.restore(); }
});
test("assistant: video commands with no video explain what to do first; upload opens the picker immediately (user gesture)", async () => {
  const t = await bootApp();
  try {
    for (const cmd of ["find 5 viral clips", "export clip 1 at 720p", "export all", "trim clip 1 from 0:10 to 0:40", "select clip 2", "post clip 1 to youtube"]) assert.match((await say(t, cmd)).join(" "), /No video is loaded|no clips|Say “upload video”/i, cmd);
    let opened = 0; t.$("fileInput").addEventListener("click", () => { opened++; });
    t.$("chatInput").value = "upload video then find 3 clips"; t.$("chatSend").click(); assert.equal(opened, 1, "file picker must open synchronously inside the click"); await flush();
    assert.ok(texts(t).some(x => /carry on with the rest/.test(x)));
  } finally { t.restore(); }
});
test("assistant: a failed step stops the plan; links preview; permission is never ticked on your behalf", async () => {
  const t = await bootApp();
  try {
    const out = (await say(t, "find 5 clips and export clip 1 at 720p")).join("\n"); assert.match(out, /No video is loaded/); assert.match(out, /stopped here/);
    assert.match((await say(t, "https://www.youtube.com/watch?v=dQw4w9WgXcQ")).join(" "), /preview only/); assert.match(t.$("linkPreview").children[0].src, /youtube\.com\/embed/);
    assert.match((await say(t, "import https://cdn.example.com/live/stream.m3u8")).join(" "), /permission box/); assert.equal(t.$("importRights").checked, false);
    assert.match((await say(t, "record the live stream")).join(" "), /permission box|cannot capture/);
    assert.match((await say(t, "go to captions")).join(" "), /Opened/); assert.ok(visible(t, "studio"));
    assert.match((await say(t, "go to rights")).join(" "), /belong to campaigns/); assert.match((await say(t, "open settings")).join(" "), /Opened/); assert.ok(visible(t, "settingsPanel"));
  } finally { t.restore(); }
});
test("assistant: pressing Enter sends, empty input does nothing, suggestion chips run", async () => {
  const t = await bootApp();
  try {
    const n = t.$("chatLog").children.length; t.$("chatInput").value = "   "; t.$("chatSend").click(); await flush(); assert.equal(t.$("chatLog").children.length, n);
    t.$("chatInput").value = "help"; t.$("chatInput").fire("keydown", { key: "Enter", shiftKey: false }); await flush(); assert.ok(t.$("chatLog").children.length > n); assert.equal(t.$("chatInput").value, "");
    const before = t.$("chatLog").children.length; t.$("chatChips").children[0].click(); await flush(); assert.ok(t.$("chatLog").children.length > before);
  } finally { t.restore(); }
});
