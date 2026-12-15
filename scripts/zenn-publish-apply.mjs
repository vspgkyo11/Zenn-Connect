#!/usr/bin/env node
// Zenn 記事の「公開 → 社内記事申請フォーム送信」を一括実行するスクリプト。
//
// Usage:
//   node scripts/zenn-publish-apply.mjs list                      # 未公開(published: false)記事の一覧
//   node scripts/zenn-publish-apply.mjs login                     # Google に手動ログイン（初回のみ・プロファイルに保存）
//   node scripts/zenn-publish-apply.mjs check  --slug <slug>      # 事前チェックのみ（記事/ブランチ/フォームへのログイン状態）
//   node scripts/zenn-publish-apply.mjs run    --slug <slug> --at "2026/10/01 08:00" [options]
//
// run のオプション:
//   --slug <slug>          対象記事のスラッグ（articles/<slug>.md）
//   --title <部分一致>     スラッグの代わりにタイトルで特定（未公開記事から1件に絞れること）
//   --at "YYYY/MM/DD HH:mm" 実行日時（JST）。未来なら到来まで待機してから実行。省略時は即時
//   --category <名前>      記事カテゴリー（単一選択）。省略時は topics から推定
//   --reserve              待機せず即時に push し、Zenn の予約公開(published_at)で --at に公開させる
//   --dry-run              git は変更せず、フォームは入力までで送信しない（スクショを保存）
//   --skip-git / --skip-form  それぞれの工程を飛ばす（片方だけやり直したい時用）
//   --no-verify-url        push 後に公開URLが 200 を返すまで待つ確認を省略
//   --headed               ブラウザを表示して実行（ログインで 2 段階認証が要る時など）
//
// 公開の commit には、本文が参照する /images/ 配下の未追跡・変更ありの画像も含める（zenn-article-images.mjs）。
// 参照先が無い・3MB を超えるなどの画像があれば、push せずに止まる。
//
// 設定はリポジトリ直下の .env.zenn-publish（git管理外）または環境変数で与える。
// 雛形: .env.zenn-publish.example

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectArticleImages } from "./zenn-article-images.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTICLES_DIR = join(ROOT, "articles");
const LOG_DIR = join(ROOT, ".zenn-publish");

const envFile = join(ROOT, ".env.zenn-publish");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const CONFIG = {
  zennUser: process.env.ZENN_USERNAME || "ykbone",
  branch: process.env.ZENN_PUBLISH_BRANCH || "main",
  formUrl:
    process.env.FORM_URL ||
    "https://docs.google.com/forms/d/e/1FAIpQLSdMk1QZZejdMIQ01W0E0nzsK947gMlT3C4fvwwBkWmtya3L0g/viewform",
  formEmail: process.env.FORM_EMAIL || "yuichi.kobayashi@onewedge.co.jp",
  formName: process.env.FORM_NAME || "小林 勇一",
  applicationType: process.env.FORM_APPLICATION_TYPE || "新規申請",
  // 2026-12 にフォームへ追加された必須の質問。本人の判断で既定は「掲載 OK」
  instagram: process.env.FORM_INSTAGRAM || "掲載 OK",
  googleEmail: process.env.GOOGLE_ACCOUNT_EMAIL || process.env.FORM_EMAIL || "yuichi.kobayashi@onewedge.co.jp",
  googlePassword: process.env.GOOGLE_ACCOUNT_PASSWORD || "",
  profileDir: process.env.ZENN_PUBLISH_PROFILE_DIR || join(homedir(), ".zenn-publish", "chrome-profile"),
  browserChannel: process.env.ZENN_PUBLISH_BROWSER_CHANNEL ?? "chrome",
};

const CATEGORIES = [
  "最新技術トレンド",
  "チュートリアル・ハウツー",
  "プログラミング言語",
  "フロントエンド開発",
  "バックエンド開発",
  "クラウド・インフラ",
  "AI・機械学習",
  "データベース",
  "データサイエンス",
  "DevOps・CI/CD",
  "モバイルアプリ開発",
  "Web開発のベストプラクティス",
  "セキュリティ",
  "ゲーム開発",
  "キャリア",
  "その他",
];

// topics → 記事カテゴリーの推定表（--category 省略時に使用）
const TOPIC_CATEGORY_MAP = [
  [/^(security|cve|vulnerability|owasp|xss|csrf|auth|セキュリティ)/, "セキュリティ"],
  [/^(ai|llm|openai|chatgpt|claude|claudecode|gemini|mcp|rag|machinelearning|ml|生成ai)/, "AI・機械学習"],
  [/^(aws|gcp|azure|docker|linux|infra|terraform|cloud|kubernetes|k8s|nginx|apache|server)/, "クラウド・インフラ"],
  [/^(mysql|postgres|postgresql|prisma|database|db|sql|sqlite|redis)/, "データベース"],
  [/^(nextjs|react|vue|nuxt|css|html|frontend|tailwind|rsc)/, "フロントエンド開発"],
  [/^(laravel|php|nodejs|node|backend|api|express|livewire)/, "バックエンド開発"],
  [/^(typescript|javascript|python|go|golang|rust|java|ruby|gas)$/, "プログラミング言語"],
  [/^(githubactions|ci|cicd|devops|github)/, "DevOps・CI/CD"],
  [/^(pandas|datascience|numpy|jupyter)/, "データサイエンス"],
  [/^(flutter|ios|android|swift|kotlin|reactnative)/, "モバイルアプリ開発"],
  [/^(career|キャリア)/, "キャリア"],
];

// ───────────────────────── 共通ユーティリティ ─────────────────────────

function log(...args) {
  const ts = new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  console.log(`[${ts}]`, ...args);
}

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const [command = "help", ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i].replace(/^--/, "");
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      opts[key] = true;
    } else {
      opts[key] = next;
      i++;
    }
  }
  return { command, opts };
}

// "2026/10/01 08:00" / "2026-10-01 08:00" / "2026-10-01T08:00" を JST として解釈する
function parseJst(input) {
  const m = String(input).trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (!m) fail(`日時の形式が不正です: "${input}"（例: 2026/10/01 08:00）`);
  const [, y, mo, d, h = "0", mi = "00"] = m;
  const pad = (v) => String(v).padStart(2, "0");
  const date = new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${mi}:00+09:00`);
  if (Number.isNaN(date.getTime())) fail(`存在しない日時です: "${input}"`);
  return date;
}

function jstParts(date) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, hh: p.hour, mm: p.minute };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(target) {
  // PC のスリープ等で setTimeout がずれても良いよう、短い間隔で現在時刻を再確認する
  while (Date.now() < target.getTime()) {
    const remain = target.getTime() - Date.now();
    if (remain > 60_000) log(`⏳ 実行予定まで あと ${Math.ceil(remain / 60_000)} 分`);
    await sleep(Math.min(remain, remain > 60 * 60_000 ? 30 * 60_000 : 60_000));
  }
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

// ───────────────────────── 記事の特定 ─────────────────────────

function readFrontMatter(file) {
  const text = readFileSync(file, "utf8");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = m ? m[1] : "";
  const get = (key) => {
    const line = fm.match(new RegExp(`^${key}:\\s*(.*?)\\s*(?:#.*)?$`, "m"));
    return line ? line[1].replace(/^["']|["']$/g, "") : undefined;
  };
  const topicsRaw = get("topics") || "[]";
  const topics = [...topicsRaw.matchAll(/["']?([^"',\[\]]+?)["']?\s*(?:,|\])/g)].map((x) => x[1].trim()).filter(Boolean);
  return { text, title: get("title") || "", published: get("published") === "true", topics };
}

function loadArticles() {
  return readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const slug = f.replace(/\.md$/, "");
      const file = join(ARTICLES_DIR, f);
      return { slug, file, ...readFrontMatter(file) };
    });
}

function resolveArticle(opts) {
  const articles = loadArticles();
  if (opts.slug) {
    const a = articles.find((x) => x.slug === opts.slug);
    if (!a) fail(`articles/${opts.slug}.md が見つかりません`);
    return a;
  }
  if (opts.title) {
    const hits = articles.filter((x) => !x.published && x.title.includes(opts.title));
    if (hits.length === 0) fail(`タイトルに "${opts.title}" を含む未公開記事がありません`);
    if (hits.length > 1) fail(`候補が複数あります。--slug で指定してください:\n${hits.map((h) => `  - ${h.slug}  ${h.title}`).join("\n")}`);
    return hits[0];
  }
  fail("--slug または --title を指定してください（候補は `list` で確認）");
}

const articleUrl = (slug) => `https://zenn.dev/${CONFIG.zennUser}/articles/${slug}`;

// 申請フォームの「記事カテゴリー」は単一選択（ラジオボタン）なので必ず1つに決める
function resolveCategory(opts, article) {
  if (opts.category) {
    const list = String(opts.category).split(/[,、]/).map((s) => s.trim()).filter(Boolean);
    if (list.length !== 1) fail(`記事カテゴリーは単一選択です。--category は1つだけ指定してください（指定: ${list.join(", ")}）`);
    if (!CATEGORIES.includes(list[0])) fail(`未知のカテゴリー: ${list[0]}\n選択肢: ${CATEGORIES.join(" / ")}`);
    return list[0];
  }
  // topics の並び順を優先度とみなし、最初に対応表に当たったものを採用する
  for (const t of article.topics.map((x) => x.toLowerCase().replace(/[\s.\-_]/g, ""))) {
    for (const [re, cat] of TOPIC_CATEGORY_MAP) if (re.test(t)) return cat;
  }
  fail(`topics (${article.topics.join(", ")}) からカテゴリーを推定できません。--category で指定してください`);
}

// ───────────────────────── git: 公開フラグ変更 → commit（記事＋参照画像） → push ─────────────────────────

function preflightGit() {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== CONFIG.branch) fail(`現在のブランチが ${branch} です。${CONFIG.branch} に切り替えてから実行してください`);
}

// 公開で commit / push するものを調べる（何も変更しない）
async function planPublish(article, { publishedAt }) {
  const current = readFrontMatter(article.file);
  const rel = `articles/${article.slug}.md`;
  const upstream = `origin/${CONFIG.branch}`;
  // published: true で予約指定も無ければ、front matter は書き換えない
  const keepText = current.published && !publishedAt;

  let text = current.text;
  if (!keepText) {
    text = text.replace(/^published:\s*\S+.*$/m, "published: true");
    if (publishedAt) {
      const { y, m, d, hh, mm } = jstParts(publishedAt);
      const line = `published_at: ${y}-${m}-${d} ${hh}:${mm}`;
      text = /^published_at:/m.test(text)
        ? text.replace(/^published_at:.*$/m, line)
        : text.replace(/^published: true$/m, `published: true\n${line}`);
    }
  }

  const dirty = Boolean(git("status", "--porcelain", "--", rel));
  const unpushed = Boolean(git("log", `${upstream}..HEAD`, "--oneline", "--", rel));
  const images = await inspectArticleImages({ root: ROOT, markdown: current.text, upstream });
  const pending = [
    (dirty || images.toCommit.length > 0) && "未コミットの変更",
    (unpushed || images.unpushed.length > 0) && "未 push のコミット",
  ].filter(Boolean);
  return { rel, text, keepText, pending, images, needsPush: !keepText || pending.length > 0 };
}

function reportImages({ images, needsPush }) {
  const list = (title, paths) => {
    console.log(`${title}: ${paths.length ? `${paths.length} 件` : "なし"}`);
    for (const p of paths) console.log(`  - ${p}`);
  };
  list("commit に含める画像", images.toCommit);
  if (images.unpushed.length) list("commit 済み・未 push の画像", images.unpushed);
  for (const src of images.outside) log(`⚠️ images/ の外を指す画像参照は commit しません: ${src}`);
  if (!images.problems.length) return;
  const detail = images.problems.map((p) => `  - ${p}`).join("\n");
  if (needsPush) fail(`画像に問題があるため中止します（push していません）:\n${detail}`);
  // 今回 push するものが無い公開済み記事は、止めずに知らせるだけにする
  log(`⚠️ 公開済みの記事の画像に問題があります:\n${detail}`);
}

async function publishArticle(article, { publishedAt, dryRun }) {
  preflightGit();
  log(`🔄 git pull --ff-only origin ${CONFIG.branch}`);
  if (!dryRun) git("pull", "--ff-only", "origin", CONFIG.branch);

  const plan = await planPublish(article, { publishedAt });
  // 画像に問題があれば、記事を書き換える前にここで止まる
  reportImages(plan);
  if (!plan.needsPush) {
    log(`ℹ️  ${article.slug} は既に published: true で、commit / push も済んでいます。git 工程はスキップします`);
    return;
  }
  // published: true でも、未コミットの変更や未 push のコミットが残っていれば公開されない。
  // 「フラグだけ true にして commit/push を忘れた」「画像だけ commit し忘れた」状態を拾って完了させる。
  if (plan.keepText) log(`⚠️ ${article.slug} は published: true ですが、${plan.pending.join("と")}があります。続きを実行します`);
  if (dryRun) {
    log(
      plan.keepText
        ? "🧪 [dry-run] commit / push する予定"
        : `🧪 [dry-run] ${plan.rel} を published: true に変更して push する予定`
    );
    return;
  }

  if (!plan.keepText) writeFileSync(article.file, plan.text);
  const paths = [plan.rel, ...plan.images.toCommit].map((p) => `:(literal)${p}`);
  // 予約公開の再実行などで差分が無い場合は、commit を飛ばして push だけ行う
  if (git("status", "--porcelain", "--", ...paths)) {
    git("add", "--", ...paths);
    git("commit", "-m", `publish: ${article.slug}`, "--", ...paths);
    log(`✅ commit: publish: ${article.slug}`);
  }

  await pushWithRetry();
}

async function pushWithRetry() {
  for (let i = 0, wait = 2000; ; i++, wait *= 2) {
    try {
      git("push", "origin", CONFIG.branch);
      break;
    } catch (e) {
      if (i >= 4) throw e;
      log(`⚠️ push 失敗。${wait / 1000}s 後に再試行 (${i + 1}/4)`);
      await sleep(wait);
    }
  }
  // push が本当に届いたかを、ローカルの HEAD と origin の位置で確かめる
  const head = git("rev-parse", "--short", "HEAD");
  const remote = git("rev-parse", "--short", `origin/${CONFIG.branch}`);
  if (head !== remote) fail(`push 後も HEAD(${head}) と origin/${CONFIG.branch}(${remote}) が一致しません`);
  log(`🚀 git push origin ${CONFIG.branch} 完了 (${head})`);
}

async function waitForPublicUrl(url, timeoutMs = 10 * 60_000) {
  log(`🌐 公開URLの反映を待機（最大 ${Math.round(timeoutMs / 60_000)} 分。Zenn が GitHub の push を取り込むまで数分かかることがあります）: ${url}`);
  const started = Date.now();
  const deadline = started + timeoutMs;
  let lastLog = 0;
  while (Date.now() < deadline) {
    let status = "接続エラー/タイムアウト";
    try {
      // 応答が返らないまま固まらないよう、1 回ごとに打ち切る
      const res = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        log("✅ 公開URLが 200 を返しました");
        return true;
      }
      status = `HTTP ${res.status}`;
    } catch {}
    if (Date.now() - lastLog >= 60_000) {
      log(`⏳ まだ公開されていません（${status}、経過 ${Math.round((Date.now() - started) / 1000)} 秒）`);
      lastLog = Date.now();
    }
    await sleep(20_000);
  }
  log("⚠️ 公開URLの反映を確認できませんでした（フォーム送信は続行します）。Zenn のダッシュボードで記事の状態を確認してください");
  return false;
}

// ───────────────────────── Google Form ─────────────────────────

async function openBrowser({ headed }) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    fail("playwright が見つかりません。`npm install` を実行してください");
  }
  mkdirSync(CONFIG.profileDir, { recursive: true });
  const base = {
    headless: !headed,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    viewport: { width: 1280, height: 1000 },
    args: ["--disable-blink-features=AutomationControlled"],
  };
  // Google ログインは素の Chromium だと弾かれやすいため、インストール済み Chrome を優先する
  if (CONFIG.browserChannel) {
    try {
      return await chromium.launchPersistentContext(CONFIG.profileDir, { ...base, channel: CONFIG.browserChannel });
    } catch (e) {
      log(`⚠️ channel=${CONFIG.browserChannel} で起動できないため同梱 Chromium を使用します (${e.message.split("\n")[0]})`);
    }
  }
  return chromium.launchPersistentContext(CONFIG.profileDir, base);
}

async function screenshot(page, name) {
  mkdirSync(LOG_DIR, { recursive: true });
  const file = join(LOG_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true }).catch(() => {});
  log(`📸 ${file}`);
  return file;
}

// フォームを開き、未ログインなら（パスワードが設定されていれば）自動ログインを試みる
async function openForm(page, { headed }) {
  await page.goto(CONFIG.formUrl, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  if (page.url().includes("accounts.google.com")) {
    if (!CONFIG.googlePassword) {
      throw new Error(
        "Google 未ログインです。先に `node scripts/zenn-publish-apply.mjs login` で手動ログインするか、" +
          "GOOGLE_ACCOUNT_PASSWORD を設定してください"
      );
    }
    log(`🔐 ${CONFIG.googleEmail} で Google ログインを試みます`);
    const emailInput = page.locator('input[type="email"]');
    if (await emailInput.isVisible().catch(() => false)) {
      await emailInput.fill(CONFIG.googleEmail);
      await page.locator("#identifierNext").click();
    } else {
      // アカウント選択画面
      await page.getByText(CONFIG.googleEmail).first().click();
    }
    const pw = page.locator('input[type="password"]:visible');
    await pw.waitFor({ timeout: 30_000 });
    await pw.fill(CONFIG.googlePassword);
    await page.locator("#passwordNext").click();
    // 2 段階認証などは --headed なら手で通せるよう長めに待つ
    await page.waitForURL(/docs\.google\.com\/forms/, { timeout: headed ? 180_000 : 60_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
  }

  if (!(await page.locator('div[role="listitem"]').first().isVisible().catch(() => false))) {
    throw new Error(`フォームを表示できませんでした (url: ${page.url()})`);
  }
  const body = await page.locator("body").innerText();
  if (body.includes("@") && !body.includes(CONFIG.formEmail)) {
    log(`⚠️ フォーム上に ${CONFIG.formEmail} が見当たりません。別アカウントでログインしている可能性があります`);
  }
}

// 同じ見出し文言の説明ブロックと取り違えないよう、入力要素を持つ質問を優先する
async function question(page, label) {
  const items = page
    .locator('div[role="listitem"]')
    .filter({ has: page.locator('[role="heading"]', { hasText: label }) });
  const withInput = items.filter({
    has: page.locator('input, textarea, [role="radio"], [role="checkbox"], [role="listbox"]'),
  });
  return (await withInput.count()) ? withInput.first() : items.first();
}

async function fillText(q, value) {
  await q.locator('input[type="text"], input[type="url"], input[type="email"], textarea').first().fill(value);
}

async function fillDate(q, date) {
  const { y, m, d, hh, mm } = jstParts(date);
  const dateInput = q.locator('input[type="date"]');
  if (await dateInput.count()) {
    await dateInput.first().fill(`${y}-${m}-${d}`);
  } else {
    await fillText(q, `${y}/${m}/${d}`);
  }
  // 「日付＋時刻」形式の質問なら時・分も入れる
  const hour = q.locator('input[aria-label="時"], input[aria-label="Hour"]');
  const minute = q.locator('input[aria-label="分"], input[aria-label="Minute"]');
  if (await hour.count()) await hour.first().fill(hh);
  if (await minute.count()) await minute.first().fill(mm);
}

// Google Forms はクリック後に aria-checked が非同期で切り替わるため、少し待って確認する
async function isChecked(el, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  do {
    if ((await el.getAttribute("aria-checked")) === "true") return true;
    await sleep(150);
  } while (Date.now() < deadline);
  return false;
}

async function check(el, fallbackClick) {
  if ((await el.getAttribute("aria-checked")) === "true") return true;
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.click();
  if (await isChecked(el)) return true;
  // 要素自体のクリックが効かない場合はラベル文言側をクリックする
  if (fallbackClick) {
    await fallbackClick().catch(() => {});
    if (await isChecked(el)) return true;
  }
  return false;
}

// 選択肢の探し方は複数ある（data-value / aria-label / aria-labelledby 経由の名前 / 文言）ので順に試す
async function findOption(q, value) {
  const roles = ["radio", "checkbox"];
  const candidates = [
    q.locator(roles.map((r) => `[role="${r}"][data-value="${value}"], [role="${r}"][data-answer-value="${value}"], [role="${r}"][aria-label="${value}"]`).join(", ")),
    ...roles.map((r) => q.getByRole(r, { name: value, exact: true })),
    ...roles.map((r) => q.getByRole(r, { name: value })),
    // 文言を含み、かつ選択肢を内包する最も内側の要素（DOM順で最後に来る祖先）の中の選択肢
    q.locator("label, div, span").filter({ hasText: value }).filter({ has: q.page().locator('[role="radio"], [role="checkbox"]') }).last().locator('[role="radio"], [role="checkbox"]'),
  ];
  for (const c of candidates) if (await c.count()) return c.first();
  return null;
}

async function describeOptions(q) {
  const opts = await q.locator('[role="radio"], [role="checkbox"], [role="option"]').evaluateAll((els) =>
    els.map((e) => `${e.getAttribute("role")}:${e.getAttribute("aria-label") || e.getAttribute("data-value") || e.getAttribute("data-answer-value") || e.textContent.trim()}`)
  );
  const text = (await q.innerText()).replace(/\s+/g, " ").slice(0, 400);
  return `\n  検出した選択肢: ${opts.join(" | ") || "(なし)"}\n  質問欄の文言: ${text}`;
}

async function choose(q, role, value) {
  // プルダウン形式の質問
  const listbox = q.locator('[role="listbox"]');
  if (!(await findOption(q, value)) && (await listbox.count())) {
    await listbox.first().click();
    const page = q.page();
    await page.locator(`[role="option"][data-value="${value}"]`).last().click();
    await sleep(500);
    if ((await listbox.first().innerText()).includes(value)) return;
    throw new Error(`プルダウンで「${value}」を選択できませんでした${await describeOptions(q)}`);
  }
  const opt = await findOption(q, value);
  if (!opt) throw new Error(`選択肢「${value}」が見つかりません${await describeOptions(q)}`);
  const ok = await check(opt, () => q.getByText(value, { exact: true }).first().click());
  if (!ok) throw new Error(`「${value}」を選択できませんでした${await describeOptions(q)}`);
}

async function enableCopyToSelf(page) {
  let cb = page.locator('[role="checkbox"][aria-label*="回答のコピー"], [role="switch"][aria-label*="回答のコピー"]').first();
  if (!(await cb.count())) {
    // aria-label が無い場合は、文言を含む最も近い祖先要素の中のチェックボックスを探す
    const label = page.getByText("回答のコピーを自分宛に送信する").first();
    if (!(await label.count())) return false;
    cb = label.locator('xpath=ancestor::*[.//*[@role="checkbox" or @role="switch"]][1]').locator('[role="checkbox"], [role="switch"]').first();
    if (!(await cb.count())) return false;
  }
  return check(cb, () => page.getByText("回答のコピーを自分宛に送信する").first().click());
}

async function submitForm({ article, url, postDate, category, dryRun, headed }) {
  const context = await openBrowser({ headed });
  const page = context.pages()[0] || (await context.newPage());
  try {
    await openForm(page, { headed });
    log("📝 フォーム入力を開始");

    const fields = [
      ["メールアドレス", async (q) => {
        const input = q.locator('input[type="email"], input[type="text"]');
        if (await input.count()) await input.first().fill(CONFIG.formEmail);
      }],
      ["申請種別", (q) => choose(q, "radio", CONFIG.applicationType)],
      ["氏名", (q) => fillText(q, CONFIG.formName)],
      ["投稿日", (q) => fillDate(q, postDate)],
      ["記事のタイトル", (q) => fillText(q, article.title)],
      ["記事URL", (q) => fillText(q, url)],
      ["記事カテゴリー", (q) => choose(q, "radio", category)],
      ["Instagramへの掲載可否", (q) => choose(q, "radio", CONFIG.instagram)],
    ];
    const done = new Set();
    let copyEnabled = false;

    // 複数ページ構成のフォームにも対応：各ページで見つかった質問を埋め、「次へ」で進む
    for (let pageNo = 1; pageNo <= 10; pageNo++) {
      for (const [label, fill] of fields) {
        if (done.has(label)) continue;
        const q = await question(page, label);
        if (!(await q.count())) continue;
        await fill(q);
        done.add(label);
        log(`  ✔ ${label}`);
      }
      copyEnabled ||= await enableCopyToSelf(page);

      const next = page.locator('[role="button"]').filter({ hasText: /^次へ$|^Next$/ });
      if (await next.count()) {
        await next.first().click();
        await page.waitForLoadState("networkidle").catch(() => {});
        continue;
      }
      break;
    }

    const missing = fields.map(([l]) => l).filter((l) => l !== "メールアドレス" && !done.has(l));
    if (missing.length) throw new Error(`フォーム上で見つからなかった項目: ${missing.join(", ")}`);
    if (!copyEnabled) throw new Error("「回答のコピーを自分宛に送信する」をオンにできませんでした");
    log("  ✔ 回答のコピーを自分宛に送信する: ON");

    await screenshot(page, `${article.slug}-filled`);
    if (dryRun) {
      log("🧪 [dry-run] 送信はしていません。スクリーンショットで入力内容を確認してください");
      return;
    }

    await page.locator('[role="button"]').filter({ hasText: /^送信$|^Submit$/ }).first().click();
    await waitForSubmitResult(page, { headed, slug: article.slug });
    const body = await page.locator("body").innerText();
    await screenshot(page, `${article.slug}-submitted`);
    if (!/回答を記録しました|response has been recorded/i.test(body) && !page.url().includes("formResponse")) {
      throw new Error("送信完了画面を確認できませんでした。スクリーンショットを確認してください");
    }
    log(`✅ フォーム送信完了（控えメールが ${CONFIG.formEmail} に届くので確認してください）`);
  } catch (e) {
    await screenshot(page, `${article.slug}-error`);
    throw e;
  } finally {
    await context.close();
  }
}

// reCAPTCHA の画像認証が、画面に見えているか（bframe の iframe が見えているときだけ「表示中」とみなす）
async function isCaptchaShown(page) {
  const frames = page.locator('iframe[src*="recaptcha"][src*="bframe"]');
  const n = await frames.count();
  for (let i = 0; i < n; i++) {
    if (await frames.nth(i).isVisible().catch(() => false)) return true;
  }
  return false;
}

// 「送信」を押したあとの待機。reCAPTCHA は機械では解かず、人間が解くまで一時停止する。
// 解いている途中でブラウザを閉じてしまわないよう、画面が出ている間はタイムアウトにしない（最大 10 分）。
async function waitForSubmitResult(page, { headed, slug }) {
  const MANUAL_WAIT_MS = 10 * 60_000;
  await page.waitForURL(/formResponse/, { timeout: 30_000 }).catch(() => {});
  if (page.url().includes("formResponse")) return;

  const captcha = await isCaptchaShown(page);
  if (!headed) {
    await screenshot(page, `${slug}-captcha`);
    throw new Error(
      captcha
        ? "reCAPTCHA が表示されました。ブラウザを表示する --headed を付けて実行し、ご自身で解いてください（自動では解きません）"
        : "送信完了画面を確認できませんでした。--headed を付けて、画面を見ながら実行してください",
    );
  }

  await screenshot(page, `${slug}-waiting-human`);
  process.stdout.write("\x07"); // ターミナルのベルで知らせる
  log(
    captcha
      ? "🛑 reCAPTCHA（画像認証）が表示されています。ブラウザの画面で、ご自身で解いてください。完了するまで一時停止します（最大 10 分）。画面は閉じません"
      : "🛑 送信がまだ完了していません。ブラウザの画面を確認して、必要な操作をご自身で行ってください。完了するまで待機します（最大 10 分）。画面は閉じません",
  );
  await page.waitForURL(/formResponse/, { timeout: MANUAL_WAIT_MS }).catch(() => {
    throw new Error("10 分待ちましたが、送信完了画面になりませんでした。画面とスクリーンショットを確認してください");
  });
  log("▶️  人間の操作を確認できたので、再開します");
}

async function checkFormAccess({ headed }) {
  const context = await openBrowser({ headed });
  const page = context.pages()[0] || (await context.newPage());
  try {
    await openForm(page, { headed });
    log("✅ フォームにアクセスできます（ログイン済み）");
  } finally {
    await context.close();
  }
}

// ───────────────────────── コマンド ─────────────────────────

function cmdList() {
  const drafts = loadArticles().filter((a) => !a.published);
  console.log(`未公開記事 ${drafts.length} 件:`);
  for (const a of drafts) console.log(`  ${a.slug.padEnd(48)} ${a.title}`);
}

async function cmdLogin() {
  log(`ブラウザで ${CONFIG.googleEmail} にログインしてください。フォームが表示されたらウィンドウを閉じると完了です`);
  const context = await openBrowser({ headed: true });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(CONFIG.formUrl);
  await new Promise((r) => context.on("close", r));
  log(`✅ ログイン情報を保存しました: ${CONFIG.profileDir}`);
}

function summarize({ article, url, runAt, category, opts }) {
  const { y, m, d, hh, mm } = jstParts(runAt);
  console.log(
    [
      "──────── 実行内容 ────────",
      `記事        : ${article.slug}`,
      `タイトル    : ${article.title}`,
      `公開URL     : ${url}`,
      `実行日時    : ${y}/${m}/${d} ${hh}:${mm} (JST)${opts.reserve ? "  ※Zenn予約公開(published_at)を使用" : ""}`,
      `申請種別    : ${CONFIG.applicationType}`,
      `氏名/メール : ${CONFIG.formName} / ${CONFIG.formEmail}`,
      `カテゴリー  : ${category}`,
      `Instagram   : ${CONFIG.instagram}`,
      `工程     : ${opts["skip-git"] ? "" : "git公開 "}${opts["skip-form"] ? "" : "フォーム送信"}${opts["dry-run"] ? " (dry-run)" : ""}`,
      "──────────────────────────",
    ].join("\n")
  );
}

async function cmdRun(opts, { checkOnly = false } = {}) {
  const article = resolveArticle(opts);
  const url = articleUrl(article.slug);
  const runAt = opts.at ? parseJst(opts.at) : new Date();
  const category = resolveCategory(opts, article);
  const headed = Boolean(opts.headed);
  const dryRun = Boolean(opts["dry-run"]);
  summarize({ article, url, runAt, category, opts });

  // 待機に入る前に、落ちる要因を先に潰しておく
  if (!opts["skip-git"]) {
    preflightGit();
    if (article.published && !opts.reserve) log(`ℹ️  ${article.slug} は既に公開済みです`);
    // 画像の不足やサイズ超過も、待機やフォーム確認の前に止める（check / dry-run の一覧もここで出る）
    reportImages(await planPublish(article, { publishedAt: opts.reserve ? runAt : undefined }));
  }
  if (!opts["skip-form"]) await checkFormAccess({ headed });
  if (checkOnly) return;

  if (opts.reserve) {
    if (!opts["skip-git"]) await publishArticle(article, { publishedAt: runAt, dryRun });
  } else {
    if (runAt > new Date()) await waitUntil(runAt);
    log("▶️  実行開始");
    if (!opts["skip-git"]) await publishArticle(article, { dryRun });
    // --skip-git（公開済み記事のフォーム再送など）でも、送信前に公開URLを確認する
    if (!dryRun && !opts["no-verify-url"]) await waitForPublicUrl(url);
  }
  if (!opts["skip-form"]) {
    await submitForm({ article, url, postDate: runAt, category, dryRun, headed });
  }
  log("🎉 すべての工程が完了しました");
}

const { command, opts } = parseArgs(process.argv.slice(2));
try {
  switch (command) {
    case "list":
      cmdList();
      break;
    case "login":
      await cmdLogin();
      break;
    case "check":
      await cmdRun(opts, { checkOnly: true });
      break;
    case "run":
      await cmdRun(opts);
      break;
    default:
      console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 25).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  }
} catch (e) {
  fail(e.message);
}
