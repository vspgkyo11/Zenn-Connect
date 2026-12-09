#!/bin/sh
# Orca の自動化（zenn-writer ボット）の事前チェック。終了コード 0 なら実行、それ以外は今回の実行を飛ばす。
#
#   sh scripts/bot-precheck.sh start  [YYYY-MM-DD]   候補出し: 第1〜3週の、週の最初の当月の平日なら実行
#   sh scripts/bot-precheck.sh friday [YYYY-MM-DD]   未公開リマインド: 第1〜3週で、その週の当月分に
#                                                     「publish: 」の commit が無ければ実行
#
# 週の数え方（社内の記事申請に合わせる）:
#   - 週は月〜金。その週の金曜が 1〜7 日なら第1週、8〜14 日なら第2週、15〜21 日なら第3週
#   - 当月の日だけを数える。例: 2026-12 の第1週は 12/1〜12/4（11/30 は含まない）
# 日付の引数はテスト用（省略時は今日）。macOS の date を使う。

set -u
mode="${1:-}"
today="${2:-$(date +%Y-%m-%d)}"
root="$(cd "$(dirname "$0")/.." && pwd)"

shift_days() { date -j -v"$2"d -f %Y-%m-%d "$1" +%Y-%m-%d; }
weekday() { date -j -f %Y-%m-%d "$1" +%u; } # 1=月曜 … 7=日曜

wd="$(weekday "$today")"
monday="$(shift_days "$today" "-$((wd - 1))")"
friday="$(shift_days "$monday" +4)"
friday_day="$(echo "$friday" | cut -c9-10 | sed 's/^0//')"
month_first="$(echo "$friday" | cut -c1-7)-01"
week_no="$(((friday_day - 1) / 7 + 1))"

# 1月: 最初の週が 1/1〜1/3（年始の休み）だけなら、その週は数えず、翌週を第1週にする
if [ "$(echo "$friday" | cut -c6-7)" = 01 ]; then
  first_friday_day="$((1 + (5 - $(weekday "$month_first") + 7) % 7))"
  [ "$first_friday_day" -gt 3 ] || week_no="$((week_no - 1))"
fi
[ "$week_no" -ge 1 ] || { echo "skip: ${today} の週は年始の休みです"; exit 1; }

case "$mode" in
start)
  [ "$wd" -le 5 ] || { echo "skip: ${today} は平日ではありません"; exit 1; }
  [ "$(echo "$today" | cut -c1-7)" = "$(echo "$friday" | cut -c1-7)" ] || { echo "skip: ${today} は翌月の第1週に入る前の、前の月の日です"; exit 1; }
  [ "$week_no" -le 3 ] || { echo "skip: ${today} は第4週以降です"; exit 1; }
  [ "$wd" = 1 ] || [ "$today" = "$month_first" ] || { echo "skip: ${today} は週の最初の平日ではありません"; exit 1; }
  echo "run: ${today} は第${week_no}週の最初の平日です"
  ;;
friday)
  [ "$week_no" -le 3 ] || { echo "skip: ${today} の週は第4週以降です"; exit 1; }
  since="$monday"
  # 週の月曜が前の月なら、当月の 1 日から数える
  [ "$(echo "$monday" | cut -c1-7)" = "$(echo "$friday" | cut -c1-7)" ] || since="$month_first"
  hit="$(git -C "$root" log main --since="$since 00:00" --until="$today 23:59:59" --grep='^publish: ' --format='%h %s' -1)"
  if [ -n "$hit" ]; then
    echo "skip: 第${week_no}週は公開済みです（${hit}）"
    exit 1
  fi
  echo "run: 第${week_no}週（${since} から）に、まだ公開の commit がありません"
  ;;
*)
  echo "usage: sh scripts/bot-precheck.sh start|friday [YYYY-MM-DD]" >&2
  exit 2
  ;;
esac
