# 一般利用者リセット運用手順

この処理は、2027年1月運用開始時にLab Manager内の一般利用者だけを一時停止するための、明示実行の保守スクリプトです。デプロイ、ページ表示、ログインでは実行されません。

## 事前条件

- 本番用の `DATABASE_URL` を承認済みの安全な方法でシェルへ設定する。
- `pg_dump` 用には、可能なら直接接続URLを `BACKUP_DATABASE_URL` または `DIRECT_URL` に設定する。トランザクションプール接続しかない場合は、先にDB提供元のバックアップ手順を確認する。
- `pg_dump` が実行できる端末で操作する。
- バックアップ保存先を、DB本番環境とは別のアクセス制限された場所にする。
- 管理者の承認と、作業時刻・実行者を記録する。
- `DATABASE_URL`、パスワード、Client Secretをチャット・GitHub・ログへ貼り付けない。

## ドライランとバックアップ

```bash
npm run users:reset-production
```

このコマンドは次の順で処理します。

1. `pg_dump` で本番DBのカスタム形式バックアップを作成する。
2. `public` 配下をバックアップし、`public/seals` を検証する。電子印画像は `User.sealImage` のDBバックアップにも含まれる。
3. roleが厳密に `USER` の利用者だけを集計する。
4. `ADMIN`、`CENTER_DIRECTOR`、その他の非USERロールを対象外として集計する。
5. 予約、請求書、請求書明細、有料サービス利用記録、利用者が実行者または対象となる監査ログの件数を表示する。
6. Microsoft 365へ接続せず、「変更しない」と表示する。
7. バックアップのハッシュと、1回限りの確認コードをmanifestへ保存する。

バックアップまたは電子印画像の検証に失敗した場合、manifestは作られず、本番データは変更されません。

必要な場合は保存先を指定します。

```bash
npm run users:reset-production -- --backup-dir /安全なバックアップ先
```

## 本番リセットの実行

ドライランの出力に表示された確認コードとmanifestを、内容を確認した管理者だけが使用します。

```bash
npm run users:reset-production -- \
  --execute \
  --manifest /安全なバックアップ先/USER-RESET-....manifest.json \
  --confirm-code ドライランで表示された確認コード \
  --actor-id ADMINのUser ID
```

`--actor-id` は本番DB上のADMINユーザーIDです。対象ID、DBバックアップのハッシュ、対象ロールがドライラン後に変わっていた場合は停止します。

実行時に変更するのは、厳密にrole=`USER`の行だけです。

- `enrollmentStatus` を `SUSPENDED` にする。
- パスワードを未知の乱数から作ったscryptハッシュへ置き換える（平文は保存・表示しない）。
- パスワードリセットトークンと未使用のリセット依頼を無効化する。
- 予約、請求書、請求書明細、利用料金、既存監査ログ、プロフィール情報は削除しない。
- `mailingList`、Microsoft Directory ID、Microsoft同期状態は保持する。
- Microsoft Graph APIを呼び出さないため、メーリングリストの追加・削除・上書きを行わない。

実行後も、既存利用者の氏名等は請求書・会計・監査との整合性を守るため保持します。不要情報の匿名化は、帳票への影響と保持規程を確認した別作業として扱い、今回のリセットでは行いません。

## 復元

リセット後、まず復元のドライランを行います。

```bash
npm run users:reset-production -- --restore-dry-run --manifest /安全なバックアップ先/USER-RESET-....manifest.json
```

出力された復元確認コードを使い、ADMINのUser IDを指定して実行します。

```bash
npm run users:reset-production -- \
  --restore-execute \
  --manifest /安全なバックアップ先/USER-RESET-....manifest.json \
  --confirm-code 復元ドライランで表示された確認コード \
  --actor-id ADMINのUser ID
```

復元では利用者を `ACTIVE` に戻し、新しい10文字の一時パスワードを実行結果に1回だけ表示します。メーリングリストは変更せず、復元結果を監査ログへ記録します。出力されたパスワードは安全な方法で本人へ伝え、端末ログや共有チャットへ貼り付けません。

リセット後に同じメールアドレスで通常の新規登録を行う場合は、既存のUser行を再利用し、保持していたMicrosoft 365メーリングリスト情報を維持します。別のUser行は作成しません。

## 停止条件

次の場合は実行せず、manifestやエラーを確認して管理者へ報告します。

- バックアップ、ハッシュ検証、電子印画像の検証に失敗した。
- role判定、対象件数、Previewと本番のDB接続先が不明確である。
- ADMINまたはCENTER_DIRECTORが対象に含まれる。
- ドライラン後に対象ユーザーが変わった。
- 本番DBのバックアップを別の安全な場所に保存できない。
