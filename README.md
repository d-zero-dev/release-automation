# @d-zero/release-automation

D-ZERO のリポジトリ運用ルールが要求する自動処理を実行する CLI。リリース系列の判定、Release PR の生成と検証、公開、Nightly、Renovate の PR の Approve、承認された PR の自動マージを担う。各リポジトリは devDependencies に入れ、自分のワークフローから呼び出す。

## インストール

```sh
yarn add -D @d-zero/release-automation@<version>
```

呼び出すのはワークフローとエージェントだけなので、ヘルプ表示はない。コマンドとフラグは下の表のとおり。

## 系列定義ファイル

`.github/release-lines.json`にリポジトリの系列を書く。

```json
{
	"lines": [
		{ "branch": "dev", "role": "current" },
		{ "branch": "v3", "role": "previous", "successorStable": "2026-04-01" }
	],
	"supportMonths": 12,
	"securityBatchMinutes": 60
}
```

| キー                      | 意味                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `lines[].role`            | `current`（`dev`で開発し`main`から公開）、`next`（次メジャー。`v<N>`で開発・公開）、`previous`（旧メジャー。`v<N>`で保守・公開） |
| `lines[].successorStable` | 旧系列の後継メジャーの正式版の公開日。省略時はタグから読む                                                                       |
| `lines[].distTag`         | その系列の公開に付ける dist-tag（1つだけ）。省略時は版と役割で自動に決める。`next`と、旧メジャーが`latest`を奪う公開は拒否する   |
| `supportMonths`           | 旧系列のサポート期間。既定は12                                                                                                   |
| `securityBatchMinutes`    | セキュリティ修正をまとめる時間。既定は60                                                                                         |
| `publishCommand`          | npm 公開しないリポジトリの公開コマンド。`DIST_TAG`環境変数を受け取る                                                             |

## コマンド

| コマンド                                                       | 実行場所                 | 内容                                                                         |
| -------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------- |
| `classify [--json]`                                            | ローカル                 | 系列・公開方式・レビュー方式を判定し、エラーとセットアップの作業を表示する   |
| `lines-check`                                                  | CI                       | Renovate・ワークフロー・`SECURITY.md`・pre-commit が系列と一致するか検査する |
| `guard`                                                        | pre-commit               | 系列のブランチと`main`への直接コミットを拒否する                             |
| `commit-check --base <branch>`                                 | PR の CI                 | マージ先の系列が受け付けない破壊的変更を拒否する                             |
| `release-pr [--line] [--manual] [--promote] [--dry-run]`       | 定期実行・手動           | 各系列の Release PR を作成・更新・差し替え、共同開発は auto-merge を有効化   |
| `verify-release-pr --pr <n>`                                   | `pull_request_target`    | Release PR が自動生成されたものか検証する                                    |
| `publish [--dry-run]`                                          | 公開ブランチへの push    | Release PR のマージを公開し、`dev`へ反映する                                 |
| `nightly-dispatch [--force] [--wait]`                          | 定期実行                 | 各系列の Full CI を起動する（下記）                                          |
| `nightly-report`                                               | 定期実行・Full CI 完了時 | `release-blocker`・サポート終了・年齢ゲート例外の Issue を管理する           |
| `audit-report --line <branch> --file <path> [--exit-code <n>]` | 定期実行                 | 依存の脆弱性の監査結果を系列の Issue にする（下記）                          |
| `approve-renovate --pr <n>`                                    | `pull_request_target`    | 自動マージ対象の Renovate の PR を Approve する                              |
| `auto-merge --pr <n>`                                          | PR の承認後              | 人の承認がそろった PR の auto-merge を有効にする（下記）                     |

### `nightly-dispatch`

系列のブランチの先頭が前回の Nightly に成功していれば、Full CI を起動せず、その結果を使う。`--force`はすべての系列で起動する。

`--wait`は、起動した Full CI がすべて終わるまで待つ（最長5時間）。GitHub がランナーを割り当てられずに取り消したジョブだけで失敗したときは、そのジョブを最大3回やり直す。テストなどの失敗はやり直さない。`GITHUB_TOKEN`で起動した Full CI の終了は`workflow_run`で受け取れないので、`nightly-report`は、待った後の同じワークフローで実行する。Full CI が失敗しても、このコマンドは成功で終わる。

### `auto-merge`

系列のブランチと公開ブランチへの PR だけを扱う。承認は、書き込み権限のある人のものだけを数え、App のものは数えない。

| PR                                    | auto-merge を有効にする承認の数                         |
| ------------------------------------- | ------------------------------------------------------- |
| Release PR（Release App が作った PR） | コードオーナーが3人以上は2、2人は1、1人なら有効にしない |
| ほかの PR                             | 1                                                       |

待つものが残っていない PR では、GitHub が auto-merge の有効化を断るので、その場でマージする。必須のチェックがないブランチと、`release-pr-verified`が成功していない Release PR では、マージしない。`.github/workflows/`のファイルを変える PR で、Release App に`workflows`の権限がないために GitHub が断ったときは、人がマージする。

Release PR の auto-merge は、`release-pr`も有効にする。ただし、開発と公開を同じブランチで行う系列で2つの承認が要るときは、そろうまで有効にせず、有効になっていれば解除する。

### `audit-report`

`--file`には`yarn npm audit --all --recursive --json`の標準出力を、`--exit-code`にはその終了コードを渡す。非推奨パッケージの告知は脆弱性ではないので数えない。

| 監査の結果                            | 系列の Issue                                                         |
| ------------------------------------- | -------------------------------------------------------------------- |
| 脆弱性がある                          | 作る。開いていれば、内容が変わったときに本文を書き換えてコメントする |
| 脆弱性がなく、終了コードが 0          | 閉じる                                                               |
| 脆弱性がなく、終了コードが 0 以外     | そのまま。コマンドは終了コード 1 で失敗する                          |
| 脆弱性がなく、`--exit-code`の指定なし | そのまま（問題なしと失敗を区別できないため）                         |

Issue の本文は監査のたびに書き換わるので、メモはコメントに書く。

## 環境変数

| 変数                                    | 使うコマンド                                               |
| --------------------------------------- | ---------------------------------------------------------- |
| `GITHUB_REPOSITORY`、`GITHUB_TOKEN`     | GitHub を読み書きするすべてのコマンド                      |
| `RELEASE_APP_TOKEN`、`RELEASE_APP_SLUG` | `release-pr`、`verify-release-pr`、`publish`、`auto-merge` |
| `PUBLISH_APP_TOKEN`、`PUBLISH_APP_SLUG` | `publish`                                                  |
| `APPROVE_APP_TOKEN`                     | `approve-renovate`                                         |
