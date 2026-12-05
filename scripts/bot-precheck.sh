#!/bin/sh
# Orca の自動化（zenn-writer ボット）の事前チェック。終了コード 0 なら実行、それ以外は今回の実行を飛ばす。
#
#   sh scripts/bot-precheck.sh monday [YYYY-MM-DD]   候補出し: 今日（月曜）が 1〜21 日なら実行
#   sh scripts/bot-precheck.sh friday [YYYY-MM-DD]   未公開リマインド: その週の月曜が 1〜21 日で、
#                                                     月曜以降に「publish: 」の commit が無ければ実行
#
# 第1〜3週 = 月曜が 1〜21 日の週（どの月も3週ある）。日付の引数はテスト用（省略時は今日）。macOS の date を使う。

set -u
mode="${1:-}"
today="${2:-$(date +%Y-%m-%d)}"
root="$(cd "$(dirname "$0")/.." && pwd)"

day_of_month() { date -j -f %Y-%m-%d "$1" +%d | sed 's/^0//'; }
weekday() { date -j -f %Y-%m-%d "$1" +%u; } # 1=月曜 … 7=日曜

case "$mode" in
monday)
  [ "$(weekday "$today")" = 1 ] || { echo "skip: $today は月曜ではありません"; exit 1; }
  [ "$(day_of_month "$today")" -le 21 ] || { echo "skip: $today は第4週以降です"; exit 1; }
  echo "run: $today は第1〜3週の月曜です"
  ;;
friday)
  wd="$(weekday "$today")"
  monday="$(date -j -v-"$((wd - 1))"d -f %Y-%m-%d "$today" +%Y-%m-%d)"
  [ "$(day_of_month "$monday")" -le 21 ] || { echo "skip: 週の月曜 $monday が第4週以降です"; exit 1; }
  hit="$(git -C "$root" log main --since="$monday 00:00" --until="$today 23:59:59" --grep='^publish: ' --format='%h %s' -1)"
  if [ -n "$hit" ]; then
    echo "skip: 今週は公開済みです（${hit}）"
    exit 1
  fi
  echo "run: $monday からの週に、まだ公開の commit がありません"
  ;;
*)
  echo "usage: sh scripts/bot-precheck.sh monday|friday [YYYY-MM-DD]" >&2
  exit 2
  ;;
esac
