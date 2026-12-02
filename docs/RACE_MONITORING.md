# 官方賽事巡查及私人 CMS

## 開始前

以 `f0299dc` 為實作基準。現有報名覆核使用 `registrationTargets`、`extractRegistration` 同指定夥伴連結覆核。CMS 使用 `npm run content:manage`。自動提交沿用現有公開資料欄位套用及 catalog 驗證，原有 CMS 接入入口仍可用。私人備份沿用「研究材料庫 → 建立私人備份」，包含 CMS、材料及覆核三個 SQLite。

首輪使用[渣打香港馬拉松 2027 躍動少年跑](https://www.hkmarathon.com/zh-hant/youth-run)。直接以巡查程式讀取原始 HTML，驗證報名時間精度、費用、同址起點終點同頁面連出嘅往屆圖。官方來源列出 2027 年 1 月 16 日比賽，現有目錄報名開放、截止同費用一致。起終點目前已有敘述，巡查建議將兩者加入結構化組別欄位。連結檔名標示 2026 嘅圖留在私人待查，官方 [2027 年新聞稿第 4 頁](https://resources.hkmarathon.com/file/Standard%20Chartered%20Hong%20Kong%20Marathon%202027%20Main%20race%20registration%20reaches%20a%20record%20high%20of%20over%20140%2C000%20entries.pdf#page=4)另有本屆圖，應以人工覆核兩條來源後補證。

## 三輪驗收

1. **官方公告至 CMS。** 執行 `node --use-system-ca scripts/race-monitoring/run.mjs --preview --race=schkm-youth-2027 --source=https://www.hkmarathon.com/zh-hant/youth-run`。輸出分列差異與待跟進；API token、SQLite 同工作分支都毋須設定。隔離測試 `node --test tests/race-monitoring.node.mjs` 用虛構值模擬提交成功但回應遺失、第三個值、關閉、採用或手改合併值。測試會用臨時 SQLite 還原備份並補拉兩輪。
2. **其餘來源同路線欄位。** [來源設定](../scripts/race-monitoring/sources.json)列出香港田總、渣馬公告同報名平台入口，以及沿用嘅 12 個屆次報名解析器。巡查另讀公開 catalog 內嘅官方賽事及渠道 URL。各解析器只核實已寫明規則嘅欄位；慈善、住宿、旅遊按現有指定夥伴規則核對連結。無明確組別或同組多個同類渠道嘅公告留待人工。今屆少年跑可讀文字起終點，亦識別當屆及往屆檔名。當屆指定圖檔讀取成功先生成內容 SHA-256。路線 schema 同詳情頁支援按組別保存官方圖、PDF 頁、爬升下降、起點、終點、集合區、補給及醫療。圖例、GPS 精度、多次經過站點及其他主辦方圖表要人工補證。
3. **賽後研究。** Actions 摘要列出當日到期嘅第 2 同第 7 日工作數。CMS 同步巡查時補建當日及尚未建立嘅到期工作，按屆次、組別及輪次去重。首次補拉由 2026-12-01 起計，輪次沿用七類來源進度同原有材料、草稿及確認流程。由內容管理嘅「需要我處理」開啟輪次，以先前查閱時間同原文連結續查。本輪只計到期日起實際查閱並記為已讀原文或無相關結果嘅來源。研究平台須由操作者逐類核對。未覆核或排除嘅材料禁止支撐數字評分。更改逐條決定會令相關分析及交接基準失效。美津濃沿用 `mizuno-run-fest` preset。中英文評分總覽連至組別及屆次評分，既有入口保留。

## GitHub 首次設定

- 喺內容 repo 設 Actions variable `RACE_MONITOR_HISTORY_REPO` 為私人紀錄庫嘅 `owner/repo`。建立只選該私人 repo 嘅細粒度 token，授予 Contents 讀寫及 Metadata 讀取，然後存入內容 repo 嘅 Actions secret `RACE_MONITOR_HISTORY_TOKEN`。巡查紀錄存於 `race-monitoring/v1/YYYY-MM/`，Actions artifact 可作輔助診斷。私人 repo 不應用作靜態網站或公開分享。
- 建立只安裝到內容 repo 嘅私人 GitHub App，授予 Contents 同 Pull requests 讀寫及 Metadata 讀取，並停用 webhook。喺內容 repo 設 Actions variable `RACE_MONITOR_APP_CLIENT_ID` 為 App Client ID，將完整 PEM 私鑰存入 Actions secret `RACE_MONITOR_APP_PRIVATE_KEY`。正式工作每次為該 repo 簽發短效 token，由機械人開 PR 並觸發 `pull_request` CI。
- 若沿用細粒度內容 token，留空 `RACE_MONITOR_APP_CLIENT_ID` 並設 `RACE_MONITOR_PUBLIC_TOKEN`，只授權內容 repo 嘅 Contents 同 Pull requests 讀寫。Actions 內置 token 保持讀取權。
- Actions → Official race monitoring → Run workflow。揀要驗收嘅分支，保留預設勾選嘅 Preview，可填 catalog 屆次 ID、年份、組別 ID 同指定來源 URL。唯讀預覽用該次觸發嘅 commit，版本見 Actions 摘要，逐欄結果見步驟日誌。GitHub 要求預設分支已有呢份 workflow 先可手動觸發。正式執行限 `main`，先保存私人紀錄，再提交可核實變更。手動正式執行留空範圍會按定時規則補跑，已於香港當日成功查閱嘅來源會延後。選指定範圍可即時重查，需要全範圍即時重查時勾選 Refresh。唯讀預覽直接檢查選定範圍。排程係香港時間每日 07:00，可改 workflow cron。私人交接或 GitHub 提交錯誤時工作會失敗，由同一次 run 按 Re-run jobs 可沿用同一記錄 ID。
- Actions 工作摘要顯示已讀／未能讀取來源、資料差異、待跟進項、已連結 PR 同提交衝突。即使全部公開欄位無差異，正式執行仍保存私人巡查同摘要。CMS 補拉後可見最近完成嘅定時巡查同最近完成嘅手動或定時巡查。啟用後用首次定時 run 核對 Actions 摘要、私人紀錄庫內同一 run ID 嘅 `.run.json`／`.summary.json` 同 CMS 顯示時間。無可刊新值嘅 run 應有私人紀錄，毋須開公開 PR。
- 隔離 GitHub 驗收已實測私人 repo 寫入、App 機械人 PR 觸發 checks 同合併回讀。正式 workflow 要喺 `main` 可用及配置憑證後先可試跑。先手動跑 preview。獲營運者批准啟用寫入後，先將 Actions variable `RACE_MONITOR_WRITES_ENABLED` 設為 `true`，以啟用手動正式執行同排程寫入。變數未開啟或喺其他分支要求正式執行時，Actions 摘要會顯示「已跳過正式巡查」及原因。

## Office 電腦驗收及換機

本機方式需要 Git checkout、Node 24、私人資料目錄寫入權、GitHub API 出站，以及受限 token。CMS 環境變數 `RACE_MONITOR_HISTORY_REPO` 同 `RACE_MONITOR_HISTORY_TOKEN` 可用只讀 token。提交補證另用 `RACE_MONITOR_PUBLIC_REPO` 同 `RACE_MONITOR_PUBLIC_TOKEN`。在啟動 CMS 嘅環境設定，避免寫入公開設定或瀏覽器。

開啟 CMS → 賽事資料 → 同步賽事紀錄。今日待辦可由共用來源及原因開啟多個欄位，仍保留逐欄決定、歷史及連結。未同步時顯示「尚未同步」。入待跟進按原因篩選，核對證據、上次成功同步時間及欄位現值。補證後選擇可公開嘅證據先提交。重試會先找同一建議嘅 PR，亦可以由同一欄位查 PR 結果。真實登入由營運者喺官方頁完成，將可保存證據帶返 CMS。

Office 只容許瀏覽器時，可用營運者自管私有主機及具 MFA 嘅瀏覽器遠端桌面，在主機內開 loopback CMS。主機需要 Node、專用帳戶、磁碟加密、可保留私人磁碟、GitHub 出站同私人備份目的地。SQLite 繼續留在主機 `.editorial-private/`，備份目錄同樣只由受授權人員讀取。瀏覽器遠端桌面同主機需另行配置，CMS 保留現有本機 Host、Origin 及 token 檢查。

- **可重播紀錄**由私人 repo 補拉，包括巡查、逐欄證據及已記錄 PR 結果。
- **CMS 本機資料**由 SQLite 備份還原，包括補證、拒絕或不適用原因、配對、未提交決定、草稿及待辦。現有材料流程將文字同來源連結存入 SQLite。外部檔案如另行保存，需與 SQLite 分開備份。
- 換機先停 CMS，按[私人備份及還原流程](COMMENT_RESEARCH.md)驗證 manifest 同 SQLite 完整性，還原三個資料庫，啟動後再補拉離線期間紀錄。私人備份放於 `.editorial-private/backups/<UUID>/`，另存由自己控制嘅加密位置。

## 自動來源及人工補證範圍

- 香港田總賽事日曆可讀有明確日期同年份嘅路跑列。實測找到中國沿岸馬拉松同沙田 10K 嘅 2027 屆次。Garmin 賽事全名與別稱集中存於來源設定。無法斷定屆次、地域、別稱或主辦關係嘅資料仍需人工配對。活動目錄、已知主辦方同報名入口亦讀取明確標示香港路跑嘅結構化 Event。
- 下表列出發現入口可提供嘅資料。跨來源候選只有當日期一致、名稱或已知別名吻合而且配對唯一時先合併。保留各自出處同已建立嘅候選 ID。異名、日期未對得上或配對有歧義時，由 CMS 覆核。

| 來源                                                                             | 自動覆蓋                                                                                                     |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [香港田總賽事日曆](https://www.hkaaa.com/en/template.php?menu_refid=72&refid=98) | 路跑名稱同明示日期，作為候選屆次。                                                                           |
| [渣馬公告](https://www.hkmarathon.com/press-release/)                            | 可讀取明示屆次、日期及範圍嘅結構化資料。                                                                     |
| [Run2Gather](https://www.run2gather.com/events)                                  | 明示為香港路跑嘅結構化賽事名稱同日期，作為候選屆次。                                                         |
| [Sportsoho Hub](https://www.sportsoho.com/events)                                | 官方平台賽事卡上明示嘅本地路跑名稱同日期，作為候選屆次。費用、名額、渠道狀態同路線要按賽事或渠道官方頁核實。 |

- 正式定時巡查繼續每日查新賽事入口及可讀嘅當屆官方公告。已截止、額滿或距已知報名日期超過七日嘅獨立渠道，平日可每週查。報名關鍵日期前後七日、仍接受報名／候補、以及賽前十四日維持每日巡查。手動補跑沿用定時規則，指定範圍或啟用 Refresh 時即時重查。需登入嘅來源交 CMS 人手補證，手動可覆查。持續受阻、失效或無法解析嘅來源按 2、4、8、14 日延後，臨近比賽同發現入口最多延至 3 日。短暫網絡錯誤下一輪再試；429 有提供重試時間時，按該時間覆查。
- 支援 ETag／Last-Modified 嘅官網及附件會用條件式請求。內容相同嘅 HTML 可沿用有限額嘅私人解析快取；無快取時照常重讀。文件有自己嘅版本紀錄。Actions 摘要及 CMS 顯示耗時、官方請求、下載量、重用次數、延期次數同 GitHub 請求數。GitHub 計數涵蓋巡查腳本至寫摘要之前。CMS 同時顯示下載量最高嘅來源及最近發現時間。
- CMS 記住已完整匯入嘅月份版本。補拉重看有變更嘅月份，並只下載未匯入紀錄；舊月份新增合併結果亦會補到。匯入中斷時下一次會繼續。正式巡查同一輪共用內容 PR 清單，並重用相同 PR 嘅合併查詢。
- 官方 Event 明示取消、延期或同年改期時核對當屆。相同單日組別可作一次完整改期。結構化報名項目必須同時匹配當屆、組別名稱、渠道名稱及網址。可讀開放、截止、額滿、候補、重開、加額、早鳥、費用及資格。自動來源無法核對名額時保留現值。
- 主辦頁同可讀嘅同站官方通知會逐欄比較。分組官方資料可核對起終點、集合、距離、時限、批次、交通、寄存、領包、補給及醫療。當屆同組別有矛盾時，CMS 保留兩份證據供覆核。對已知嘅手冊／路線附件，按文件獨立核對版本。平日每七日覆查，首次發現、手動全場巡查及賽前 14 日內優先核對，即使主辦頁同附件網址無變。附件無法讀取時沿用上面按原因安排嘅重查間隔。主辦頁暫時受阻時，已知附件仍可按各自排程覆查。只得圖符、PDF 無可用文字、版面未有明確組別或年份、或要登入時，保留來源同私人待辦供補證。
- 以「完整新屆次」儲存 catalog 格式 JSON 時，先核對候選官方日期證據，再以相同 catalog schema 驗證完整公開欄位。選擇提交到內容 PR 先會寫入工作分支。已合併嘅完整刊登可由原候選欄位查結果並連接正式 ID。
- 內容 PR 以賽事屆次分組。排程同 CMS 補證可向已有待審 PR 加獨立欄位；先比對 main 同工作分支兩邊，保留審稿人改動。回應遺失時用建議 ID 或已寫入嘅 commit 記號恢復。按合併前後實際 Git 資料記錄每個欄位。

正式 GitHub 排程及正式憑證仍待上線驗證。受限平台登入及 Office 私人主機仍需用營運者帳戶試跑。巡查紀錄保存公告與 Git 合併結果。按現有部署流程獨立驗證正式網站後，可在 CMS「已核對嘅網站部署」記錄實際部署 commit、網站、時間同證據，呢個入口只記錄核對結果。

## 賽後評論到期檢查

**Race review due check** 每日香港及台灣時間 10:00 執行。官方賽事巡查沿用獨立 workflow。建議先更新本機 CMS，再用 Actions 手動執行預設嘅 Preview；亦可在 repo 用 Node 24 執行 `node scripts/race-monitoring/research-due.mjs --preview`。預覽按目錄快照計算，毋須私人庫憑證。

公開香港賽事按組別完結日（無結束日就用組別比賽日）計 D+2 同 D+7。目錄標示取消或仍延期嘅組別會跳過，改期刊登後以新日期計。補拉起點沿用 2026-12-01。重跑會重用相同日子嘅批次，相同到期名單沿用最近批次。CMS 同步時核對最新目錄，保留原有批次同進度。目錄未跟上嘅項目可於更新後補拉。同屆次及輪次用組別 ID 識別，組別改名會沿用進度。改期後舊待辦會移出有效隊列，可喺「往年跑手評價」查看紀錄；新日期再到期並完成同步後，同一待辦會恢復原有進度。舊版待辦只有組名，同步時按現有目錄嘅唯一同名組別對應；無法確認時保留喺歷史。

營運者批准真實帳戶試跑後，在 `main` 設 `RACE_RESEARCH_WRITES_ENABLED=true`，使用現有私人歷史庫及憑證。內置 Actions token 維持 `contents: read`。跑完同步 CMS，核對兩輪待辦及重跑結果。停用寫入可移除或關閉該變數，之後每日只出唯讀摘要。正式日誌只列到期、重用及新增數量。

此 workflow 只計到期工作。逐來源查閱、原文入庫及續查位置按[研究 SOP](RACE_RESEARCH_SOP.md)處理。
