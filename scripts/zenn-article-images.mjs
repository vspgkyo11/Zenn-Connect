// 記事が参照する /images/ 配下の画像を調べる（zenn-publish-apply.mjs 用）。
// ここでは何も変更しない（add / commit / push は呼び出し側）。

import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";

// Zenn の上限「ファイルサイズは 3MB 以内」。公式ドキュメントに 1MB の定義は無いため、
// zenn-cli のプレビューと同じ 3 * 1024 * 1024 バイトで判定する
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

// 本文を Zenn と同じレンダラーで HTML にして <img> の参照先を拾う。
// コードブロックやインラインコード内の見本は <img> にならず、`=600x` の幅指定も解釈される
export async function extractImageRefs(markdown) {
  let mod;
  try {
    mod = await import("zenn-markdown-html");
  } catch (e) {
    throw new Error(`zenn-markdown-html を読み込めません。\`npm install\` を実行してください (${e.message.split("\n")[0]})`);
  }
  const render = mod.default.default ?? mod.default;
  const html = await render(markdown.replace(/^---\r?\n[\s\S]*?\r?\n---/, ""));

  const paths = new Set(); // リポジトリ直下からの相対パス（images/...）
  const outside = new Set(); // ローカルを指しているが images/ の外になる参照
  for (const [, attr] of html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/g)) {
    const src = attr.replace(/&amp;/g, "&");
    if (/^(https?:|data:)/i.test(src)) continue;
    let decoded = src;
    try {
      decoded = decodeURIComponent(src);
    } catch {}
    const normalized = posix.normalize(decoded);
    if (decoded.startsWith("/images/") && normalized.startsWith("/images/")) paths.add(normalized.slice(1));
    else outside.add(decoded);
  }
  return { paths: [...paths], outside: [...outside] };
}

// macOS はファイル名の大文字小文字を区別しないが Zenn は区別するので、1階層ずつ名前を突き合わせる
function findFile(root, rel) {
  let current = root;
  for (const name of rel.split("/")) {
    let entries;
    try {
      entries = readdirSync(current);
    } catch {
      return null;
    }
    if (!entries.some((e) => e.normalize("NFC") === name.normalize("NFC"))) return null;
    current = join(current, name);
  }
  const stat = lstatSync(current);
  return stat.isFile() ? stat : null;
}

// 戻り値:
//   toCommit … 未追跡または変更があり、commit が必要な画像
//   unpushed … commit 済みだが upstream に未 push の画像
//   problems … このまま push すると公開ページで画像が出ない理由
//   outside  … images/ の外を指すため commit 対象にしない参照
export async function inspectArticleImages({ root, markdown, upstream }) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const { paths, outside } = await extractImageRefs(markdown);
  const result = { toCommit: [], unpushed: [], problems: [], outside };

  for (const path of paths) {
    const stat = findFile(root, path);
    if (!stat) {
      result.problems.push(`参照先の画像がありません: /${path}（ファイル名の大文字小文字も確認してください）`);
      continue;
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      result.problems.push(`画像が Zenn の上限 3MB を超えています: /${path}（${(stat.size / 1024 / 1024).toFixed(2)}MB）`);
      continue;
    }
    const spec = `:(literal)${path}`;
    const status = git("status", "--porcelain", "--ignored", "--untracked-files=all", "--", spec);
    if (status.startsWith("!!")) {
      result.problems.push(`画像が .gitignore で除外されています: /${path}`);
    } else if (status) {
      result.toCommit.push(path);
    } else if (!git("ls-tree", "--name-only", "HEAD", "--", path)) {
      result.problems.push(`画像が git に同じ名前で登録されていません: /${path}（大文字小文字だけの改名は \`git mv\` が必要です）`);
    } else if (git("log", `${upstream}..HEAD`, "--oneline", "--", spec)) {
      result.unpushed.push(path);
    }
  }
  return result;
}
