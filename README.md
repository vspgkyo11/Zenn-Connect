# Zenn-Connect (Obsidian 連携注意)

このフォルダは Zenn 投稿用のリポジトリです。  
Git 管理＋自動デプロイ対象のため、**Obsidian 側から直接編集は行わないでください。**

## 運用ルール
- 記事草稿は Obsidian の 10_notes または 11_Idea に保存する
- 投稿準備が整ったら、このフォルダの `articles/` にコピーする
- Obsidian では「参照専用」として扱い、リンク・検索には含める

## ドキュメント
- [リポジトリ運用ガイド](docs/repository_guide.md) — ディレクトリ構成、記事のライフサイクル、スラッグ命名規則など
- [記事公開＆記事申請フォーム送信の手順](docs/publish_apply_guide.md) — `npm run publish:apply` / スキル `/zenn-publish-apply`
- [記事一覧インデックス](docs/article_index.md) — 全記事の概要一覧（`python3 scripts/generate_index.py` で更新）

## npm スクリプト（Zenn CLI エイリアス）
| コマンド | 内容 |
| --- | --- |
| `npm run preview` | ローカルプレビューを起動 |
| `npm run new:article -- --slug <slug>` | 新しい記事を作成 |
| `npm run new:book -- --slug <slug>` | 新しい本を作成 |
| `npm run list:articles` | 記事一覧を表示 |
| `npm run list:books` | 本一覧を表示 |

## 記事の公開＆記事申請フォーム送信の自動化
`scripts/zenn-publish-apply.mjs` で「指定日時に `published: true` → commit → push → 社内の記事申請フォーム送信」を一括実行できます。
Claude Code からはスキル `/zenn-publish-apply` で呼び出せます（詳細は `.claude/skills/zenn-publish-apply/SKILL.md`）。

```bash
cp .env.zenn-publish.example .env.zenn-publish          # 初回のみ：設定
npm run publish:apply -- login                         # 初回のみ：Google にログイン（ブラウザが開く）
npm run publish:apply -- list                          # 未公開記事の一覧
npm run publish:apply -- run --slug 202610-security-hacking-openai --category "セキュリティ" --headed   # 今すぐ公開して申請
```

## 現状・ステータス（2026-12-16確認）

- ステータス: アクティブ・運用中。記事公開の自動化（publish:apply）を使用し、直近では reCAPTCHA 出現時に一時停止して人間の操作を待つ修正を実施（2026-12-15）。
- 開いているIssue: なし。

## 課題・TODO

- 公開自動化の外部要因（reCAPTCHA等）への追従。
- 記事一覧インデックスの定期更新。
