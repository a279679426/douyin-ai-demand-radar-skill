#!/usr/bin/env node
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

function loadPlaywright() {
  try {
    return require("playwright");
  } catch (directError) {
    try {
      const resolved = require.resolve("playwright", { paths: [process.cwd()] });
      return require(resolved);
    } catch (_) {
      throw new Error(`Playwright is not available from the current workspace. Run inside a Codex workspace with bundled Node dependencies. Original error: ${directError.message}`);
    }
  }
}

const { chromium } = loadPlaywright();

const SIGNAL_RULES = [
  { label: "付费", weight: 10, re: /愿意付费|付费购买|有偿|多少钱能做|预算/ },
  { label: "主动求助", weight: 8, re: /有没有人能|谁能帮我|求助一下|求一个工具|帮帮我|能不能帮我|能帮我/ },
  { label: "明确AI方案", weight: 6, re: /有没有\s*AI|用\s*AI\s*(做|解决|自动)|做成.{0,8}(智能体|skill)|AI大神/iu },
  { label: "手工替代", weight: 5, re: /只能手动|人工整理|整理了.{0,8}(小时|一晚|一天)|每天都要|一个个.{0,8}(处理|回复|整理)|批量.{0,8}(处理|回复|整理|下载|导出|分析)/ },
  { label: "现实投入", weight: 5, re: /请了.{0,6}(人|助理|团队)|买了.{0,8}(工具|软件|课程)|花了.{0,8}(元|块|万|小时|天)/ },
  { label: "反复失败", weight: 4, re: /试了很多|都不好用|不能直接用|还是不行|总是.{0,8}(失败|出错)|一直解决不了/ },
  { label: "重复痛点", weight: 3, re: /每次都|一直.{0,8}(困扰|头疼|麻烦)|太费时间|做不完|回复不过来|团队不会/ },
  { label: "具体愿望", weight: 2, re: /如果能自动|我想把.{0,12}做成|我需要一个|希望可以/ },
  { label: "需求陈述", weight: 5, re: /我的.{0,4}需求|需求和现状|说清楚.{0,6}需求|遇到的.{0,4}问题/ },
  { label: "群体反馈", weight: 4, re: /很多人.{0,8}(私信|留言|问)|评论区.{0,8}(都在|很多人|求|问)|粉丝.{0,8}(私信|留言|问)/ },
];

const PROMO_RULE = /教程|教你|全流程分享|全过程分享|盘点|测评|挑战帮助|分享我怎么|收到.{0,8}有偿咨询|需求.{0,6}找到你|愿意购买的结果|推荐.{0,5}(工具|软件)|变现方法|用\s*AI.{0,8}(做|批量|生成)|必装.{0,5}(skill|工具)/iu;
const AI_CONTEXT_RULE = /\bAI\b|人工智能|智能体|豆包|扣子|Coze|ChatGPT|Claude|Gemini|GPT|agent|skill/iu;
const DEMAND_VOICE_RULE = /我的.{0,6}(需求|问题|现状)|我.{0,6}(需要|希望|想要|想找|在找|愿意付费)|有没有.{0,12}(AI|人|工具|办法)|谁能帮我|能不能帮我|能帮我.{0,12}(做|解决)|有偿[！!，,。.\s]{0,4}(真心|求助|找|请|合作|帮)|有偿.{0,8}(求|找|请|合作|帮)|求助/iu;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    if (key === "self-test" || key === "headless") {
      args[key] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`missing value for --${key}`);
    args[key] = value;
  }
  return args;
}

function asNumber(value, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`invalid non-negative number: ${value}`);
  return parsed;
}

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
}

function appendJsonLines(file, rows) {
  if (!rows.length) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`, "utf8");
}

function existingIds(file) {
  if (!fs.existsSync(file)) return new Set();
  const ids = new Set();
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row.id) ids.add(row.id);
    } catch (_) {
      // Preserve a usable run even if a prior line was partially written.
    }
  }
  return ids;
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return [];
  const rows = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (_) {
      // A damaged historical line should not prevent later valid rows from loading.
    }
  }
  return rows;
}

function stableId(parts) {
  return crypto.createHash("sha256").update(parts.join("\u241f")).digest("hex").slice(0, 20);
}

function scoreSignals(text) {
  const signals = [];
  let score = 0;
  for (const rule of SIGNAL_RULES) {
    if (rule.re.test(text)) {
      signals.push(rule.label);
      score += rule.weight;
    }
  }
  const promotional = PROMO_RULE.test(text);
  return { score, signals, promotional };
}

function parseCard(rawText, query, foundAt, searchUrl) {
  const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const duration = lines.find((line) => /^\d{1,2}:\d{2}(?::\d{2})?$/.test(line)) || null;
  const author = lines.find((line) => line.startsWith("@")) || null;
  const published = lines.find((line) => line.startsWith("·")) || null;
  const engagement = lines.find((line) => /^\d+(?:\.\d+)?万?$/.test(line)) || null;
  const ignored = new Set([duration, author, published, engagement].filter(Boolean));
  const caption = lines.filter((line) => !ignored.has(line)).join(" ").trim();
  const signal = scoreSignals(caption);
  const aiContext = AI_CONTEXT_RULE.test(caption);
  const demandVoice = DEMAND_VOICE_RULE.test(caption);
  const id = stableId([query, author || "", published || "", caption]);
  return {
    id,
    found_at: foundAt,
    query,
    creator_label: author,
    published_label: published,
    duration_label: duration,
    engagement_label: engagement,
    caption,
    signal_score: signal.score,
    signals: signal.signals,
    ai_context: aiContext,
    demand_voice: demandVoice,
    promotional_context: signal.promotional,
    search_url: searchUrl,
    source_type: "douyin-visible-search-card",
    direct_video_url: null,
    needs_source_resolution: true,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function textBetween(text, startMarker, endMarker, limit = 6000) {
  const start = text.indexOf(startMarker);
  if (start < 0) return null;
  const from = start + startMarker.length;
  const end = endMarker ? text.indexOf(endMarker, from) : -1;
  return text.slice(from, end >= 0 ? end : from + limit).trim().slice(0, limit) || null;
}

function parseDetailText(text, title) {
  const publishMatch = text.match(/发布时间：([^\n]+)/);
  return {
    page_title: title.replace(/\s*-\s*抖音\s*$/, "").trim(),
    published_at: publishMatch ? publishMatch[1].trim() : null,
    chapter_summary: textBetween(text, "章节要点", "内容由AI生成", 8000),
    comments_preview: textBetween(text, "全部评论", "加载中", 6000),
  };
}

function parseProfileText(text, title) {
  const followers = text.match(/粉丝\s*\n([^\n]+)/);
  const likes = text.match(/获赞\s*\n([^\n]+)/);
  const works = text.match(/作品\s*\n(\d+)/);
  const douyinId = text.match(/抖音号：([^\n]+)/);
  const location = text.match(/IP属地：([^\n]+)/);
  const worksStart = text.indexOf("搜索 Ta 的作品");
  return {
    creator_name: title.replace(/的抖音\s*-\s*抖音\s*$/, "").trim(),
    follower_label: followers ? followers[1].trim() : null,
    total_likes_label: likes ? likes[1].trim() : null,
    work_count: works ? Number(works[1]) : null,
    douyin_id: douyinId ? douyinId[1].trim() : null,
    ip_location: location ? location[1].trim() : null,
    recent_works_excerpt: worksStart >= 0 ? text.slice(worksStart, worksStart + 12000).trim() : null,
  };
}

async function detectDetailAccess(page) {
  const state = await page.evaluate(() => ({
    title: document.title,
    text: (document.body.innerText || "").slice(0, 5000),
  }));
  if (/验证码中间页|安全验证/.test(state.title) || /完成验证|拖动滑块/.test(state.text)) return "needs_verification";
  if (/登录后即可|扫码登录|验证码登录/.test(state.text)) return "needs_login";
  return "ready";
}

async function resolveCandidate(page, candidate, waitMs, scrollPages) {
  try {
    await page.goto(candidate.search_url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector(".search-result-card", { timeout: 25000 });
    const captionKey = candidate.caption.slice(0, 48);
    const target = page.locator(".search-result-card")
      .filter({ hasText: candidate.creator_label })
      .filter({ hasText: captionKey })
      .first();
    for (let index = 0; index < scrollPages && await target.count() === 0; index += 1) {
      await page.mouse.wheel(0, 1400);
      await page.waitForTimeout(1500);
    }
    if (await target.count() === 0) {
      return { ...candidate, resolved_at: new Date().toISOString(), resolution_state: "card_not_found" };
    }

    await target.click({ timeout: 15000 });
    await page.waitForURL(/(?:\?|&)modal_id=\d+/, { timeout: 12000 });
    const modalId = new URL(page.url()).searchParams.get("modal_id");
    if (!modalId) return { ...candidate, resolved_at: new Date().toISOString(), resolution_state: "video_id_missing" };

    const directVideoUrl = `https://www.douyin.com/video/${modalId}`;
    await page.goto(directVideoUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(waitMs);
    const detailAccess = await detectDetailAccess(page);
    if (detailAccess !== "ready") {
      return { ...candidate, resolved_at: new Date().toISOString(), resolution_state: detailAccess, video_id: modalId, direct_video_url: directVideoUrl };
    }

    const detailPage = await page.evaluate(() => ({
      title: document.title,
      text: (document.body.innerText || "").slice(0, 30000),
      profile_urls: [...document.querySelectorAll('a[href*="/user/"]')].map((node) => node.href),
    }));
    const profileUrl = detailPage.profile_urls.find((href) => {
      try {
        const url = new URL(href);
        return /^\/user\/MS4/.test(url.pathname) && !url.search && !url.pathname.includes("/self");
      } catch (_) {
        return false;
      }
    }) || null;
    const detail = parseDetailText(detailPage.text, detailPage.title);

    let profile = null;
    if (profileUrl) {
      await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(waitMs);
      const profileAccess = await detectDetailAccess(page);
      if (profileAccess === "ready") {
        const profilePage = await page.evaluate(() => ({
          title: document.title,
          text: (document.body.innerText || "").slice(0, 30000),
        }));
        profile = { profile_url: profileUrl, ...parseProfileText(profilePage.text, profilePage.title) };
      }
    }

    return {
      ...candidate,
      resolved_at: new Date().toISOString(),
      resolution_state: "resolved",
      video_id: modalId,
      direct_video_url: directVideoUrl,
      needs_source_resolution: false,
      detail,
      profile,
    };
  } catch (error) {
    return {
      ...candidate,
      resolved_at: new Date().toISOString(),
      resolution_state: "error",
      resolution_error: error && error.message ? error.message : String(error),
    };
  }
}

async function inspectAccess(page, loginWaitSeconds, progressFile, cycle, query) {
  const deadline = Date.now() + loginWaitSeconds * 1000;
  let navigationRetries = 0;
  let resultRenderStartedAt = null;
  let unknownStateStartedAt = null;
  while (true) {
    let state;
    try {
      state = await page.evaluate(() => ({
        title: document.title,
        text: (document.body.innerText || "").slice(0, 5000),
        cards: document.querySelectorAll(".search-result-card").length,
      }));
      navigationRetries = 0;
    } catch (error) {
      if (page.isClosed()) return { state: "browser_closed", detail: "browser page was closed" };
      const message = error && error.message ? error.message : String(error);
      if (/Execution context was destroyed|Cannot find context with specified id/i.test(message)) {
        navigationRetries += 1;
        if (navigationRetries > 10) {
          return { state: "selector_changed", detail: "page kept navigating while access was inspected" };
        }
        try {
          await page.waitForLoadState("domcontentloaded", { timeout: 10000 });
        } catch (_) {
          // Login may trigger more than one redirect. The next loop re-inspects the current page.
        }
        await sleep(1500);
        continue;
      }
      throw error;
    }
    if (/验证码中间页|安全验证/.test(state.title) || /完成验证|拖动滑块/.test(state.text)) {
      return { state: "needs_verification", detail: state.title || "verification page" };
    }
    if (state.cards > 0) return { state: "ready", detail: `${state.cards} cards` };
    if (/暂未找到|没有找到|暂无搜索结果/.test(state.text)) return { state: "no_results", detail: "no visible results" };
    if (/为你找到以下结果/.test(state.text)) {
      if (resultRenderStartedAt === null) resultRenderStartedAt = Date.now();
      if (Date.now() - resultRenderStartedAt < 20000) {
        await sleep(1500);
        continue;
      }
      return { state: "selector_changed", detail: "results are visible but result-card selector matched nothing after 20 seconds" };
    }
    if (/登录后即可搜索更多精彩视频|扫码登录|验证码登录/.test(state.text)) {
      unknownStateStartedAt = null;
      atomicJson(progressFile, { stage: "needs_login", cycle, query, message: "请在专用 Chrome 窗口登录抖音", updated_at: new Date().toISOString() });
      if (Date.now() >= deadline) return { state: "needs_login", detail: "login required" };
      await sleep(5000);
      continue;
    }
    if (unknownStateStartedAt === null) unknownStateStartedAt = Date.now();
    if (Date.now() - unknownStateStartedAt < 20000) {
      await sleep(1500);
      continue;
    }
    return { state: "selector_changed", detail: state.title || "no recognizable search state" };
  }
}

async function collectQuery(page, query, options) {
  const searchUrl = `https://www.douyin.com/search/${encodeURIComponent(query)}`;
  await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForTimeout(5000);
  const access = await inspectAccess(page, options.loginWaitSeconds, options.progressFile, options.cycle, query);
  if (access.state !== "ready") return { query, search_url: searchUrl, access, rows: [] };

  for (let i = 0; i < options.scrollPages; i += 1) {
    await page.mouse.wheel(0, 1400);
    await page.waitForTimeout(1500);
  }

  const texts = await page.locator(".search-result-card").allInnerTexts();
  const foundAt = new Date().toISOString();
  return {
    query,
    search_url: searchUrl,
    access,
    rows: texts.map((text) => parseCard(text, query, foundAt, searchUrl)),
  };
}

function selfTest() {
  const strong = parseCard(
    "01:04\n120\n有没有AI做得很好的朋友，能帮我把所有视频扒下来做成智能体？有偿，我愿意付费购买。\n@一勾\n· 9月8日",
    "AI 有偿 求助",
    "2026-09-09T00:00:00.000Z",
    "https://www.douyin.com/search/test",
  );
  const ordinary = parseCard(
    "02:10\n300\n分享五个我最近在用的AI工具，新手教程。\n@工具博主\n· 9月8日",
    "AI工具",
    "2026-09-09T00:00:00.000Z",
    "https://www.douyin.com/search/test",
  );
  const educator = parseCard(
    "03:10\n2.1万\n做事的人不缺选题。评论在帮我打磨产品，同时验证需求，人们会主动愿意付费。用 AI 帮你纠偏补全。\n@方法博主\n· 9月8日",
    "AI 付费需求",
    "2026-09-09T00:00:00.000Z",
    "https://www.douyin.com/search/test",
  );
  if (strong.creator_label !== "@一勾" || strong.signal_score < 20) throw new Error("strong-demand fixture was not recalled");
  if (ordinary.signal_score >= 4 || !ordinary.promotional_context) throw new Error("ordinary tutorial fixture was not down-ranked");
  if (educator.demand_voice) throw new Error("educational discussion was mistaken for first-person demand voice");
  const detail = parseDetailText("章节要点\n作者愿意付费。\n内容由AI生成\n发布时间：2026-07-11 21:17\n全部评论\n要不我们拼单吧\n加载中", "需求视频 - 抖音");
  const profile = parseProfileText("TONG\n关注\n1\n粉丝\n11.7万\n获赞\n79.8万\n抖音号：67976167242\nIP属地：北京\n作品\n49\n搜索 Ta 的作品\nAI新手村", "TONG的抖音 - 抖音");
  if (detail.published_at !== "2026-07-11 21:17" || !detail.chapter_summary.includes("愿意付费")) throw new Error("detail fixture was not parsed");
  if (profile.follower_label !== "11.7万" || profile.work_count !== 49) throw new Error("profile fixture was not parsed");
  console.log(JSON.stringify({ ok: true, strong, ordinary, educator, detail, profile }, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args["self-test"]) {
    selfTest();
    return;
  }

  if (!args["queries-file"] || !args["output-dir"]) {
    throw new Error("required: --queries-file FILE --output-dir DIR");
  }

  const queriesFile = path.resolve(args["queries-file"]);
  const outputDir = path.resolve(args["output-dir"]);
  const profileDir = path.resolve(args["profile-dir"] || path.join(os.homedir(), ".codex", "state", "douyin-ai-demand-radar", "browser-profile"));
  const runs = asNumber(args.runs, 1);
  const intervalSeconds = asNumber(args["interval-seconds"], 1800);
  const loginWaitSeconds = asNumber(args["login-wait-seconds"], 0);
  const scrollPages = asNumber(args["scroll-pages"], 2);
  const resolveLimit = asNumber(args["resolve-limit"], 0);
  const detailWaitMs = asNumber(args["detail-wait-seconds"], 8) * 1000;
  const headless = Boolean(args.headless);
  const queries = fs.readFileSync(queriesFile, "utf8").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!queries.length) throw new Error("queries file contains no usable lines");

  fs.mkdirSync(outputDir, { recursive: true });
  fs.mkdirSync(path.join(outputDir, "runs"), { recursive: true });
  const progressFile = path.join(outputDir, "progress.json");
  const rawFile = path.join(outputDir, "raw-results.jsonl");
  const candidateFile = path.join(outputDir, "candidates.jsonl");
  const resolvedFile = path.join(outputDir, "resolved-candidates.jsonl");
  const rawIds = existingIds(rawFile);
  const candidateIds = existingIds(candidateFile);
  const resolvedIds = existingIds(resolvedFile);
  const resolutionBacklog = readJsonLines(candidateFile).filter((row) => row.id && !resolvedIds.has(row.id));

  const context = await chromium.launchPersistentContext(profileDir, {
    headless,
    channel: "chrome",
    locale: "zh-CN",
    viewport: { width: 1440, height: 1000 },
  });
  const page = context.pages()[0] || await context.newPage();

  let cycle = 0;
  try {
    while (runs === 0 || cycle < runs) {
      cycle += 1;
      const report = { cycle, started_at: new Date().toISOString(), queries: [], new_raw: 0, new_candidates: 0, new_resolved: 0 };
      let resolvedThisCycle = 0;
      atomicJson(progressFile, { stage: "scanning", cycle, completed_queries: 0, total_queries: queries.length, updated_at: new Date().toISOString() });

      for (let index = 0; index < queries.length; index += 1) {
        const query = queries[index];
        const result = await collectQuery(page, query, { loginWaitSeconds, scrollPages, progressFile, cycle });
        report.queries.push({ query, access: result.access, visible_cards: result.rows.length });

        if (result.access.state !== "ready" && result.access.state !== "no_results") {
          report.stopped_at = new Date().toISOString();
          report.stop_reason = result.access.state;
          const runFile = path.join(outputDir, "runs", `${report.started_at.replace(/[:.]/g, "-")}.json`);
          atomicJson(runFile, report);
          atomicJson(progressFile, { stage: result.access.state, cycle, query, message: result.access.detail, updated_at: new Date().toISOString() });
          process.exitCode = result.access.state === "needs_login" ? 3 : 4;
          return;
        }

        if (result.access.state === "no_results") {
          atomicJson(progressFile, { stage: "scanning", cycle, completed_queries: index + 1, total_queries: queries.length, new_candidates: report.new_candidates, updated_at: new Date().toISOString() });
          await sleep(3000);
          continue;
        }

        const freshRaw = result.rows.filter((row) => !rawIds.has(row.id));
        for (const row of freshRaw) rawIds.add(row.id);
        appendJsonLines(rawFile, freshRaw);
        report.new_raw += freshRaw.length;

        const freshCandidates = freshRaw.filter((row) => {
          if (!row.creator_label || row.promotional_context || candidateIds.has(row.id)) return false;
          if (row.ai_context) return row.demand_voice ? row.signal_score >= 4 : row.signal_score >= 13;
          return row.signal_score >= 13;
        });
        for (const row of freshCandidates) candidateIds.add(row.id);
        appendJsonLines(candidateFile, freshCandidates);
        resolutionBacklog.push(...freshCandidates);
        report.new_candidates += freshCandidates.length;

        if (resolveLimit > 0) {
          while (resolutionBacklog.length && resolvedThisCycle < resolveLimit) {
            const candidate = resolutionBacklog.shift();
            if (!candidate || resolvedIds.has(candidate.id)) continue;
            atomicJson(progressFile, { stage: "resolving", cycle, query, creator: candidate.creator_label, resolved: resolvedThisCycle, resolve_limit: resolveLimit, updated_at: new Date().toISOString() });
            const resolved = await resolveCandidate(page, candidate, detailWaitMs, scrollPages);
            appendJsonLines(resolvedFile, [resolved]);
            resolvedIds.add(candidate.id);
            resolvedThisCycle += 1;
            if (resolved.resolution_state === "resolved") report.new_resolved += 1;
            if (resolved.resolution_state === "needs_verification" || resolved.resolution_state === "needs_login") {
              report.stopped_at = new Date().toISOString();
              report.stop_reason = resolved.resolution_state;
              const runFile = path.join(outputDir, "runs", `${report.started_at.replace(/[:.]/g, "-")}.json`);
              atomicJson(runFile, report);
              atomicJson(progressFile, { stage: resolved.resolution_state, cycle, query, message: "候选详情取证需要人工恢复浏览器会话", updated_at: new Date().toISOString() });
              process.exitCode = resolved.resolution_state === "needs_login" ? 3 : 4;
              return;
            }
          }
        }

        atomicJson(progressFile, { stage: "scanning", cycle, completed_queries: index + 1, total_queries: queries.length, new_candidates: report.new_candidates, new_resolved: report.new_resolved, updated_at: new Date().toISOString() });
        await sleep(3000);
      }

      report.completed_at = new Date().toISOString();
      const runFile = path.join(outputDir, "runs", `${report.started_at.replace(/[:.]/g, "-")}.json`);
      atomicJson(runFile, report);
      atomicJson(progressFile, { stage: "cycle_complete", cycle, new_raw: report.new_raw, new_candidates: report.new_candidates, new_resolved: report.new_resolved, updated_at: new Date().toISOString() });

      if (runs !== 0 && cycle >= runs) break;
      await sleep(intervalSeconds * 1000);
    }
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
});
