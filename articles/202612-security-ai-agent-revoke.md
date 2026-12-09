---
title: "【エージェントセキュリティ】40%の組織がAIエージェント事故を経験。消したつもりの権限、残っていませんか"
emoji: "🔑"
type: "tech" # tech: 技術記事 / idea: アイデア
topics: ["ai", "security", "agent", "github", "aws"]
published: true
---

![](/images/zenn_ai_agent_revoke.jpg)

## はじめに

RSAが2026年12月に公表した調査では、従業員2,500人以上の組織の担当者のうち、40.7%が「AIエージェントがセキュリティ事故につながった」と回答しました（自己申告）。

AIエージェントにAPIキーやトークンを渡している方は多いと思います。
では、そのエージェントがおかしな動きをしたとき、渡した権限をすぐに取り消せるでしょうか。
手元の設定を消しただけでは、権限が使えるままのことがあります。

本記事では、権限が残る例と、GitHub、AWS、OAuthでの取り消し方を整理していきます。

## 対象者

- Claude Code などのAIコーディングツールに、APIキーやトークンを渡している方
- AIエージェントを、CIや社内の作業に組み込んでいる方
- 「使い終わったらログアウトすればよい」と考えている方

## 消したつもりでも、権限は残ることがある

たとえば、AIエージェントが使っていた端末で、次のコマンドを実行したとします。

```bash
gh auth logout
```

GitHub CLI の v2.106.0 より前の版では、このコマンドはトークンを失効させません。
手元の認証情報を消すだけです。
2.103.3 のヘルプにも、次のように書かれています。

> This command does not revoke authentication tokens.

[v2.106.0](https://github.com/cli/cli/releases/tag/v2.106.0)（2026年11月25日公開）からは、手元の認証情報を消す前に、選んだアカウントの GitHub CLI の OAuthトークンを[失効させる](https://cli.github.com/manual/gh_auth_logout)ようになりました。
ただし、`--no-revoke` を付けた場合は失効しません。
別に発行したトークンも、そのまま残ります。
自分の版は `gh --version` で確認できます。

手元で消すことと、発行元で失効させることは、別の操作です。

```mermaid
flowchart LR
    A["手元の認証情報や<br/>設定を消すだけ"] --> B["手元の認証情報は<br/>消える"]
    B --> C["トークンは<br/>発行元で有効なまま"]
    C --> D["どこかに写しがあれば<br/>まだ使える"]
    style C fill:#fff4d6,stroke:#c9a227,color:#1a1a1a
    style D fill:#fdd,stroke:#333,color:#1a1a1a
```

エージェントは、作業中にトークンをログやファイルに書き出すことがあります。
その写しは、手元の認証情報を消しても残ります。

AWSの一時認証情報も、同じように注意が必要です。
何もしなければ、[期限が切れるまで有効](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_temp_control-access_disable-perms.html)です。
エージェントのプロセスを止めても、認証情報そのものは無効になりません。

## 調査では、どれくらいの組織がすぐに止められたのか

RSAの調査は、9か国の2,551人が対象の、オンラインの[アンケート](https://www.rsa.com/resources/reports/id-iq/)です。
回答者は、IT、セキュリティ、AI、ID管理、コンプライアンスの担当リーダーで、調査期間は2026年9月17日から10月17日です。

[RSAの発表](https://www.rsa.com/news/press-releases/nearly-80-of-organizations-need-more-than-an-hour-to-stop-a-compromised-agent/)と[CEOのブログ](https://www.rsa.com/resources/blog/zero-trust/ai-agent-security-risks-2027-rsa-id-iq-report/)で公開された数字は、次のとおりです。

| 項目 | 回答の割合 |
| --- | --- |
| AIエージェントがセキュリティ事故につながった | 40.7% |
| 侵害されたエージェントの権限を、1時間未満で完全に取り消せる | 21.4% |
| 取り消すのに1日より長くかかる | 27% |
| 取り消す手段がない | 2.2% |

:::message
RSAは、ID管理や認証の製品を販売する会社で、AIエージェント向けの製品も扱っています。
数字は回答者の自己申告です。
:::

RSAは、[対策の1つ](https://www.rsa.com/resources/blog/zero-trust/ai-agent-security-risks-2027-rsa-id-iq-report/)として、権限の取り消しを速く日常的な作業にして、バックアップと同じように試すことを勧めています。

## 権限を取り消す方法

### GitHubの個人アクセストークン

自分のトークンは、[設定画面で対象を選んで削除](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)します。
classic と fine-grained のどちらも同じです。
削除すると、[そのトークンではAPIやGitの認証ができなくなります](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation)。

組織のオーナーが、メンバーの fine-grained トークンを[組織側で取り消す](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/reviewing-and-revoking-personal-access-tokens-in-your-organization)場合は、残るものがあります。
そのトークンで作ったSSHキーは、使えるままです。
公開されているリソースの読み取りも、引き続きできます。

### AWSのIAMロール

発行済みの一時認証情報を止めるには、IAMのコンソールでロールを開き、[アクティブなセッションを取り消し](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_revoke-sessions.html)ます。
取り消し操作の約30秒後までに引き受けたセッションを、拒否するポリシーがロールに追加されます。
それより後に引き受け直したセッションは、拒否されません。
エージェントがロールを引き受けるために使う、元の認証情報や権限も止めてください。

次の点に注意してください。

- そのロールを使っている、ほかの利用者やサービスにも影響します
- 反映までに数分かかることがあります
- IAM Identity Center のロールは、Identity Center 側で取り消します

止まったかを確かめるときにも、落とし穴があります。
`aws sts get-caller-identity` は、[権限がなくても成功する](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html)コマンドです。
取り消せたかは、権限が必要な別の操作が拒否されるかで確認してください。

### OAuthのトークン

OAuthのトークンの失効は、[RFC 7009](https://www.rfc-editor.org/rfc/rfc7009) で決められています。
対応しているサーバーでは、トークンを発行されたクライアントが、失効用のエンドポイントにトークンを送って取り消します。
ただし、次のような限界があります。

- RFC 7009 に沿った実装でも、更新トークンへの対応は必須ですが、アクセストークンへの対応は推奨にとどまります
- アクセストークンを失効できないサーバーでは、更新トークンを失効させても、発行済みのアクセストークンはすぐには無効になりません
- 無効なトークンを送っても、成功の応答（200）が返ります

そのため、200が返っただけでは、狙ったトークンが止まった証拠になりません。
検証用の環境と使い捨てのトークンで、失効させたあとにAPIが拒否されることを、事前に確かめておきましょう。

## 手元で試しておく

事故が起きてから、画面を探しながら取り消すのは大変です。
まずは、使い捨てのトークンで、1回試してみてください。

1. GitHubで、権限を付けない fine-grained トークンを、期限を短くして作ります。
次に、ターミナルで次のコマンドを実行して、トークンを貼り付けます。貼り付けた内容は画面に表示されません。

```bash
read -s TOKEN
```

2. 次のコマンドで、`200` が返ることを確認します。

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/user
```

3. 設定画面でトークンを削除し、同じコマンドを実行して `401` に変わることを確認します。削除してから `401` になるまでの時間も、メモしておきます。

4. 確認が終わったら、変数を消します。

```bash
unset TOKEN
```

:::message
`unset` は、`401` を確認したあとに実行してください。先に消すと、トークンが空のまま呼ぶことになり、削除していなくても `401` が返ります。
また、無効な認証を短い時間に何度も送ると、GitHubが一時的に[すべての認証を拒否する](https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api)ことがあるので、繰り返し呼びすぎないようにしてください。
:::

あわせて、エージェントに渡している権限を、次のような表にしておくと、止める順番に迷いません。

| 渡している権限 | 発行した場所 | 取り消し方 | 一緒に止まるもの |
| --- | --- | --- | --- |
| GitHubのトークン | 個人の設定画面 | 削除する | 同じトークンを使うCI |
| AWSのロール | IAM | アクティブなセッションを取り消す | 同じロールを使うサービス |
| 外部サービスのAPIキー | 各サービスの管理画面 | 無効化して作り直す | 同じキーを使う処理 |

同じキーを使い回していると、取り消したときに、関係のない処理まで止まります。
エージェント用の権限は分けて、必要な範囲に絞っておきましょう。
絞り方は、[Excessive Agencyの記事](https://zenn.dev/ykbone/articles/202609-security-excessive-agency)で書いています。

## まとめ

| 確認すること | 具体的な行動 |
| --- | --- |
| 手元で消しただけになっていないか | 発行元で失効させる。`gh` は版を確認する |
| どこで止めるか分かっているか | 渡している権限を、発行した場所と取り消し方の表にする |
| 本当に止まったか | そのトークンや権限で、操作が拒否されることを確認する |
| 実際に試したことがあるか | 使い捨てのトークンを1つ削除して、時間を測る |

## おわりに

RSAが2026年12月に公表した調査において、多くの人がAIエージェント事故にあっているという記事をみて、とても驚きました。
そして、その中で調べて印象に残ったのは、やはり、ログアウトや成功の応答だけでは、権限が止まったとは言えないことでした。

本記事が、エージェントに渡している権限の取り消し方を、確認するきっかけになれば幸いです。

---

## 株式会社ONE WEDGE

【ITエンジニアに、IT業界に貢献する企業】
株式会社ONE WEDGEは、Webシステム開発・SES・AI/DX支援を行うIT企業です。生成AIを活用した業務効率化や次世代システム開発にも注力しており、企業の課題解決だけでなく、エンジニア一人ひとりの成長にも本気で向き合っています。また、技術は「一人で学ぶもの」ではなく「仲間と成長するもの」と考え、社内外でのコミュニティづくりにも力を入れています。

[https://onewedge.co.jp/](https://onewedge.co.jp/)
