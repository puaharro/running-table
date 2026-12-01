# 官方賽事巡查及私人 CMS

## 開始前

以 `f0299dc` 為實作基準。現有報名覆核使用 `registrationTargets`、`extractRegistration` 同指定夥伴連結覆核。CMS 使用 `npm run content:manage`。自動提交沿用現有公開資料欄位套用及 catalog 驗證，原有 CMS 接入入口仍可用。私人備份沿用「研究材料庫 → 建立私人備份」，包含 CMS、材料及覆核三個 SQLite。

首輪使用[渣打香港馬拉松 2027 躍動少年跑](https://www.hkmarathon.com/zh-hant/youth-run)。直接以巡查程式讀取原始 HTML，驗證報名時間精度、費用、同址起點終點同頁面連出嘅往屆圖。官方來源列出 2027 年 1 月 16 日比賽，現有目錄報名開放、截止同費用一致。起終點目前已有敘述，巡查建議將兩者加入結構化組別欄位。連結檔名標示 2026 嘅圖留在私人待查，官方 [2027 年新聞稿第 4 頁](https://resources.hkmarathon.com/file/Standard%20Chartered%20Hong%20Kong%20Marathon%202027%20Main%20race%20registration%20reaches%20a%20record%20high%20of%20over%20140%2C000%20entries.pdf#page=4)另有本屆圖，應以人工覆核兩條來源後補證。

## 三輪驗收

1. **官方公告至 CMS。** 執行 `node --use-system-ca scripts/race-monitoring/run.mjs --preview --race=schkm-youth-2027 --source=https://www.hkmarathon.com/zh-hant/youth-run`。輸出分列差異與待跟進；API token、SQLite 同工作分支都毋須設定。隔離測試 `node --test tests/race-monitoring.node.mjs` 用虛構值模擬提交成功但回應遺失、第三個值、關閉、採用或手改合併值。測試會用臨時 SQLite 還原備份並補拉兩輪。
2. **其餘來源同路線欄位。** [來源設定](../scripts/race-monitoring/sources.json)列出香港田總、渣馬公告同報名平台入口，以及沿用嘅 12 個屆次報名解析器。巡查另讀公開 catalog 內嘅官方賽事及渠道 URL。各解析器只核實已寫明規則嘅欄位；慈善、住宿、旅遊按現有指定夥伴規則核對連結。無明確組別或同組多個同類渠道嘅公告留待人工。今屆少年跑可讀文字起終點，亦識別當屆及往屆檔名。當屆指定圖檔讀取成功先生成內容 SHA-256。路線 schema 同詳情頁支援按組別保存官方圖、PDF 頁、爬升下降、起點、終點、集合區、補給及醫療。圖例、GPS 精度、多次經過站點及其他主辦方圖表要人工補證。
3. **賽後研究。** CMS 同步巡查時建立第 2 同第 7 日工作，按屆次、組別及輪次去重。首次補拉由 2026-12-01 起計，輪次沿用七類來源進度同原有材料、草稿及確認流程。研究平台須由操作者逐類核對。未覆核或排除嘅材料禁止支撐數字評分。更改逐條決定會令相關分析及交接基準失效。美津濃沿用 `mizuno-run-fest` preset。中英文評分總覽連至組別及屆次評分，既有入口保留。

## GitHub 首次設定

- 建立由營運者控制嘅**私人**紀錄 repo，初始化預設分支。設 Actions variable `RACE_MONITOR_HISTORY_REPO` 為 `owner/repo`，設 `RACE_MONITOR_HISTORY_TOKEN` 為只可讀取呢個 repo metadata 同讀寫 Contents 嘅憑證。巡查記錄存於 `race-monitoring/v1/YYYY-MM/`，Actions artifact 可作輔助診斷。私人 repo 不應用作靜態網站或公開分享。
- 設 `RACE_MONITOR_PUBLIC_TOKEN` 為營運者控制嘅 GitHub App 憑證或細粒度 token，授權本 repo Contents 同 Pull requests 讀寫。PR 由呢個身份建立，以便既有 `pull_request` CI 執行。Actions 內置 token 只有讀取權，無須開啟全 repo 寫入授權。
- Actions → Official race monitoring → Run workflow。預設勾選 Preview。可填 catalog 屆次 ID、年份、組別 ID 同指定來源 URL。正式執行會先保存私人紀錄，再提交可核實變更。排程係香港時間每日 08:17，可改 workflow cron。私人交接或 GitHub 提交錯誤時工作會失敗；由同一次 run 按 Re-run jobs 可沿用同一記錄 ID。
- 未設定真實 token 前，正式 GitHub 排程、跨 repo 寫入、機械人開 PR 後嘅必要 checks 同合併回讀只屬模擬範圍。啟用時先手動跑 preview，再用測試 repo 驗證正式流程。

## Office 電腦驗收及換機

本機方式需要 Git checkout、Node 24、私人資料目錄寫入權、GitHub API 出站，以及受限 token。CMS 環境變數 `RACE_MONITOR_HISTORY_REPO` 同 `RACE_MONITOR_HISTORY_TOKEN` 可用只讀 token。提交補證另用 `RACE_MONITOR_PUBLIC_REPO` 同 `RACE_MONITOR_PUBLIC_TOKEN`。在啟動 CMS 嘅環境設定，避免寫入公開設定或瀏覽器。

開啟 CMS → 賽事資料 → 同步賽事紀錄。未同步時顯示「尚未同步」。入待跟進按原因篩選，核對證據、上次成功同步時間及欄位現值。補證後選擇可公開嘅證據先提交。重試會先找同一建議嘅 PR，亦可以由同一欄位查 PR 結果。真實登入由營運者喺官方頁完成，將可保存證據帶返 CMS。

Office 只容許瀏覽器時，可用營運者自管私有主機及具 MFA 嘅瀏覽器遠端桌面，在主機內開 loopback CMS。主機需要 Node、專用帳戶、磁碟加密、可保留私人磁碟、GitHub 出站同私人備份目的地。SQLite 繼續留在主機 `.editorial-private/`，備份目錄同樣只由受授權人員讀取。瀏覽器遠端桌面同主機需另行配置，CMS 保留現有本機 Host、Origin 及 token 檢查。

- **可重播紀錄**由私人 repo 補拉，包括巡查、逐欄證據及已記錄 PR 結果。
- **CMS 本機資料**由 SQLite 備份還原，包括補證、拒絕或不適用原因、配對、未提交決定、草稿及待辦。現有材料流程將文字同來源連結存入 SQLite。外部檔案如另行保存，需與 SQLite 分開備份。
- 換機先停 CMS，按[私人備份及還原流程](COMMENT_RESEARCH.md)驗證 manifest 同 SQLite 完整性，還原三個資料庫，啟動後再補拉離線期間紀錄。私人備份放於 `.editorial-private/backups/<UUID>/`，另存由自己控制嘅加密位置。

## 仍需人工或後續擴充

通用新賽事發現目前讀取設定入口，只有少年跑適配器能由明確官方比賽日期建立候選屆次。其他系列需新增當屆公告解析、別稱配對及替代來源發現。改期、取消、重開、加額、早鳥、章程及手冊改版、賽前 14 日通知，以及非少年跑路線圖、設施同 PDF 圖例未有通用自動提取。

PR 目前按欄位提交並保留已有待審建議。跨欄位合併 PR、在同一 PR 安全更新多個欄位，以及候選由人工逐欄補全後生成完整新 catalog 項目仍要後續擴充。公眾部署屬另一個操作，現有巡查同步只記巡查同實際 GitHub 合併。賽後研究建立工作後仍需操作者執行來源核對。
