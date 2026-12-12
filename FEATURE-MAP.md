# Nagare 機能地図（FEATURE-MAP）

Nagare は単一 HTML ファイル（`nagare.html`）で動くサーバーレス P2P ライブ配信アプリ。
本体の実装は全て `nagare.html` 内にあり、前半が検証可能な核（`window.NagareCore`）、
後半が UI 層。デスクトップ版は `desktop/main.js`（Electron の殻）で同じ HTML を読み込む。
この地図の値は現行コード・UI・テストからの実測のみで書く。識別子は全て実在を確認済み。

## 1. 機能一覧

### 1.1 配信

| 機能 | 入口（UI） | 識別子 | 備考 |
|---|---|---|---|
| 配信開始 | 「配信を開始」ボタン | `#btnStart` / `startBroadcast()` | ソース取得に失敗すると理由コードを表示（`mediaReason()`） |
| 配信終了 | 「配信を終了」ボタン | `#btnStop` / `stopBroadcast()` | 全子セッションへ `bye` を送ってから閉じる |
| 映像ソース選択 | セレクト | `#srcSource`（`camera`／`screen`／`audio`） | 画面共有時はマイク取得に失敗しても画面のみで続行 |
| 画質選択 | セレクト | `#srcQuality`（`1080p`／`720p`／`480p`／`360p`） | 既定は `720p`。送信側のビットレート上限にも連動（`applyBitrateCap()`） |
| プレビュー | 映像要素 | `#localVideo` | 音声のみのとき `audioonly` クラスで帯状表示 |
| 推定の送信帯域 | 配信カード内の注記 | `#uplinkEstimate` / `estimateUplinkKbps()` | 画質×子セッション数×1.15 で概算 |

### 1.2 招待と接続（配信側・中継側で共通のパネル）

| 機能 | 入口（UI） | 識別子 | 備考 |
|---|---|---|---|
| 招待コード作成 | パネル内「招待コードを作る」 | `InvitePanel` の `.btn-create` / `panelCreate()` | 配信側は `#bcInvitePanel`、中継側は `#relayInvitePanel` に同じ部品が出る |
| 招待コード表示 | 読み取り専用テキストエリア | `.invite-out` | 形式は §3 のコード形式を参照 |
| コード／リンクのコピー | パネル内ボタン | `.btn-copy-code`／`.btn-copy-link` / `copyText()` | リンクは `location.href + '#i=' + code` |
| 応答コードの受理 | テキストエリア＋「接続する」 | `.answer-in`／`.btn-accept` / `panelAccept()` | 種類が違うコードは `kind-mismatch` で拒否 |
| 接続中セッション一覧 | パネル内一覧 | `.session-list` / `panel.renderSessions()` | 状態・相手名・配下人数を表示 |

### 1.3 視聴

| 機能 | 入口（UI） | 識別子 | 備考 |
|---|---|---|---|
| 参加（応答コード作成） | 「応答コードを作る」ボタン | `#btnJoin` / `doJoin()` | 招待コード欄は `#joinInvite`。招待リンク（`#i=`）を開くと自動入力 |
| 応答コード表示・コピー | 読み取り専用テキストエリア＋「コピー」 | `#joinAnswer`／`#btnCopyAnswer` | 配信者が貼ると接続が始まる |
| 視聴映像 | 映像要素 | `#remoteVideo` | 自動再生が止められた場合は `#playBlocked` の注記が出る |
| 接続状態ピル | 視聴カード内 | `#watchState` | セッション状態と失敗理由を表示 |
| 退出 | （テスト API 経由／タブを閉じる） | `leaveStream()` | UI 上の専用ボタンは無い |

### 1.4 中継（リレー）

| 機能 | 入口（UI） | 識別子 | 備考 |
|---|---|---|---|
| 中継の招待 | 視聴カード内「中継する（リレー）」 | `#relayInvitePanel` / `panelCreate(relayPanel)` | 受信中の映像をそのまま再配信。上流が接続中のときだけ招待を作れる |
| 現在の中継段数 | 注記 | `#relayDepth` | 自分の段数（`myDepth`） |

### 1.5 チャットと状態表示

| 機能 | 入口（UI） | 識別子 | 備考 |
|---|---|---|---|
| チャット送信 | 入力欄＋「送信」／Enter | `#chatInput`／`#btnChatSend` / `doSendChat()` | 入力欄の上限は `maxlength=500`。重複排除はメッセージ ID（`seenChat`） |
| チャット表示 | ログ欄 | `#chatLog` / `appendChat()` | 中継者が転送時に読める（仕組み上の性質） |
| 状態バー | 画面上部 | `#statusState`／`#statusViewers`／`#statusUp`／`#statusDown`／`#statusError` | 帯域は `statsTick()` が2秒間隔で集計 |
| 接続ログ | ログ欄 | `#eventLog` / `logEvent()` | 失敗理由は `reasonText()` で日英の文に変換 |

### 1.6 設定

`details.settings` の開閉パネル内。保存先は端末内のみ（localStorage の `nagare.settings`、
読み書きは例外を飲む `storageGet()`／`storageSet()` 経由）。読み込み時は核の
`sanitizeSettings()` で型と範囲を検証してから使う。

| 項目 | 識別子 | 範囲・既定 |
|---|---|---|
| 表示名 | `#setName` | 入力欄の上限40字。未設定時は「ゲスト」 |
| STUN サーバー | `#setStun` | 1行に1つ。既定は Google の2件（`DEF_STUN`） |
| TURN URL／ユーザー名／パスワード | `#setTurnUrl`／`#setTurnUser`／`#setTurnPass` | 任意・自分で用意したものだけ。Nagare は TURN を用意しない |
| 1人あたりの最大中継数 | `#setMaxChildren` | 1〜6、既定3 |
| 中継の最大段数 | `#setMaxDepth` | 1〜8、既定4 |
| UI 言語 | `#langJa`／`#langEn` | 日本語／英語。保存キーは `nagare.lang` |

### 1.7 核（NagareCore）とシグナリング

UI から独立した検証可能な部分。`nagare.html` の `NAGARE CORE` 区画が実装で、
`tests/core.test.js` がここを Node で直接テストする。

| 機能 | 識別子 | 備考 |
|---|---|---|
| 招待／応答コードの符号化 | `encodeSignal()`／`decodeSignal()` | 形式: `NG1.<base64url(deflate-raw(JSON))>.<CRC32の16進8桁>` |
| コードの検証 | `validateSignalPayload()` | SDP・ICE・メタ情報の型と上限を検査。不正は理由コードで返す |
| セッション状態機械 | `createFSM()`／`canTransition()` | 状態は §3 参照 |
| ツリー計算 | `canAddChild()`／`canHostDepth()`／`maxViewers()`／`computeSubtree()` | 視聴者数の集計と上限判定 |
| 設定の検証 | `sanitizeSettings()` | 文字列項目の型、整数項目の範囲を既定へ寄せる |
| DataChannel メッセージ | `msgChat()`／`msgHello()`／`msgState()`／`msgAudience()`／`msgBye()`／`parseMessage()` | チャンネル名は `nagare`。受信側は `parseMessage()` で検証し、不正は黙って捨てる |

### 1.8 デスクトップ版（Electron の殻）

| 機能 | 識別子 | 備考 |
|---|---|---|
| 本体読み込み | `desktop/main.js` の `createWindow()` | `nagare.html` をそのまま読み込む。ウィンドウは 1200×900 |
| 権限の絞り込み | `hardenSession()` | 許可は `media` と `display-capture` のみ。それ以外は拒否 |
| 遷移・新規ウィンドウの遮断 | `web-contents-created` のハンドラ群 | http/https リンクだけ OS の既定ブラウザで開く |

### 1.9 テスト・自動化 API

`window.NAGARE.api` に UI と同じ経路を通る操作が揃い、E2E テストはこれを使う:
`startBroadcast`／`stopBroadcast`／`createInvite`／`acceptAnswer`／`join`／`leave`／
`createRelayInvite`／`acceptRelayAnswer`／`sendChat`／`setSettings`／`setName`／`setLang`／
`getSnapshot`（状態・セッション・チャット・映像寸法のスナップショット）。

## 2. 核の流れ（最初の成功まで）

「最初の成功」= 視聴者の画面に配信映像が実際に流れ始めること。
以下の操作数はコードと UI から数えた**設計上の値**。人手による実機操作数の実測は
**未検証**（同じ手順は E2E テスト `tests/e2e/main.js` が自動で実走し、映像フレームの
進行まで確認する設計になっている）。

### 2.1 配信者側（配信開始→最初の視聴者がつながるまで）

| # | 操作 | 識別子 |
|---|---|---|
| 1 | （任意）映像ソースと画質を選ぶ。既定はカメラ＋720p | `#srcSource`／`#srcQuality` |
| 2 | 「配信を開始」を押す（ブラウザのカメラ／マイク許可に応答） | `#btnStart` |
| 3 | 「招待コードを作る」を押す | `#bcInvitePanel` の `.btn-create` |
| 4 | コード（または招待リンク）をコピーして視聴者へ渡す | `.btn-copy-code`／`.btn-copy-link` |
| 5 | 視聴者から受け取った応答コードを貼る | `.answer-in` |
| 6 | 「接続する」を押す | `.btn-accept` |

必須は 2・3・5・6 の4操作（＋アプリ外でのコードの受け渡し）。

### 2.2 視聴者側

| # | 操作 | 識別子 |
|---|---|---|
| 1 | 招待コードを貼る（招待リンクを開いた場合は自動入力で0操作） | `#joinInvite` |
| 2 | 「応答コードを作る」を押す | `#btnJoin` |
| 3 | 応答コードをコピーして配信者へ渡す | `#btnCopyAnswer` |

必須は2操作（貼り付け＋ボタン）。配信者が §2.1 の 5・6 を行うと映像が流れる。

### 2.3 中継（視聴者が次の視聴者を招く）

| # | 操作 | 識別子 |
|---|---|---|
| 1 | 視聴中に「招待コードを作る」を押す | `#relayInvitePanel` の `.btn-create` |
| 2 | コードを次の視聴者へ渡す | `.btn-copy-code` |
| 3 | 応答コードを貼って「接続する」を押す | `.answer-in`／`.btn-accept` |

## 3. 上限と定数

### 3.1 ツリー（視聴者規模）

| 項目 | 値 | 根拠 |
|---|---|---|
| 1人あたり中継数の既定／範囲 | 3／1〜6 | `TREE_DEFAULTS`、設定の検証範囲 |
| 中継段数の既定／範囲 | 4／1〜8 | 同上 |
| 既定での理論上の最大視聴者 | 120人（3+9+27+81） | `maxViewers(3, 4)` |
| 設定上限での理論上の最大視聴者 | 2,015,538人 | `maxViewers(6, 8)` = `MAX_TREE_VIEWERS`。プロトコルの視聴者数申告もこの値で締める |

### 3.2 コードとシグナリング

| 項目 | 値 | 識別子 |
|---|---|---|
| コード版数 | 1（接頭辞 `NG1.`） | `CODE_VERSION` |
| SDP の長さ上限 | 65,536字 | `MAX_SDP_LEN` |
| ICE 候補の数／1件の長さ上限 | 64件／1,024字 | `MAX_ICE_CANDIDATES`／`MAX_CANDIDATE_LEN` |
| コードの圧縮後・展開後のサイズ上限 | 262,144バイト | `MAX_SIGNAL_RAW_LEN`（展開は上限を超えた時点で中断） |
| 信号メタの段数上限 | 8 | `MAX_SIGNAL_DEPTH` |
| 相手名の長さ上限（プロトコル） | 200字 | `MAX_PEER_NAME_LEN` |

### 3.3 DataChannel メッセージ

| 項目 | 値 | 識別子 |
|---|---|---|
| 種類 | `chat`／`hello`／`state`／`audience`／`bye` | `parseMessage()` |
| チャット本文の上限（受信側の検証） | 2,000字 | `MAX_CHAT_LEN`（送信側 UI の入力欄は500字まで） |
| チャット ID の上限 | 128字 | `MAX_CHAT_ID_LEN` |
| 視聴者数の申告上限 | 2,015,538 | `MAX_TREE_VIEWERS` |

### 3.4 時間と画質

| 項目 | 値 | 識別子 |
|---|---|---|
| ICE 収集の待ち上限 | 5秒 | `TIMEOUTS.iceGatherMs` |
| 接続タイムアウト | 20秒 | `TIMEOUTS.connectMs` |
| 切断の猶予 | 10秒 | `TIMEOUTS.disconnectGraceMs` |
| 帯域表示の集計間隔 | 2秒 | `setInterval(statsTick, 2000)` |
| 画質プリセット | 1080p=4500kbps／720p=2000／480p=900／360p=450（各30fps）／音声のみ=音声64kbps | `QUALITY` |
| セッション状態 | idle → gathering → awaiting-peer → connecting → connected、失敗時は failed、終了は closed | `TRANSITIONS` |

## 4. 確かめ方

- **核の数字**: `npm test`（`tests/core.test.js`、Node のみで実行）。コーデック往復・
  状態遷移・ツリー上限・プロトコル検証・設定検証を数え直せる。現行は40件。
- **流れの実走**: `npm run test:e2e`（Electron が必要）。配信（A）→視聴（B）→中継（C）の
  3画面で §2 の手順を自動実行し、映像の再生・チャットの往復・視聴者数の一致を確認する。
  チェックは `[app]`（アプリの責任範囲）と `[transport]`（ペア間の UDP 到達性が必要）に
  分かれる。UDP が禁止された環境では `[transport]` が環境要因で落ちる。
- **上限の再測定**: ツリー上限は `maxViewers()` と設定欄 `#setMaxChildren`／`#setMaxDepth`
  の min/max、コードとメッセージの上限は `NagareCore` の公開定数（§3 の識別子）で確認する。
- **UI の到達方法**: 要素 id は `nagare.html` のマークアップが正。招待パネル内の部品は
  `InvitePanel` が生成するクラス名（`.btn-create` 等）で辿る。
