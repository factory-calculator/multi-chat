# Multi Chat
独立した1対1・グループチャットサイトの初期版です。

## セットアップ
1. Supabase の SQL Editor で `schema.sql` 全文を実行します。
2. Supabase > Project Settings > API から Project URL をコピーします。
3. `config.js` の `SUPABASE_URL` を実際の Project URL に置き換えます。Publishable key は設定済みです。
4. GitHub リポジトリの Settings > Pages で Deploy from a branch を選び、`main` / `/(root)` を指定して保存します。
5. Supabase Authentication > URL Configuration の Site URL に GitHub Pages のURLを設定します。

## 現在の機能
- メールアドレスとパスワードでの登録・ログイン
- メール確認、パスワード再設定
- 表示名の変更
- ユーザー名で相手を検索して1対1チャット／グループチャット作成
- メッセージ送受信（数秒ごとに更新）

## セキュリティ
ブラウザに配置するのは Supabase Publishable key のみです。Secret / service_role key は絶対に公開しないでください。
