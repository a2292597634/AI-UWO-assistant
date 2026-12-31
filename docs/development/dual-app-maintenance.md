# 新端維護與舊端封存手冊

## 當前規則（2026-11-12）

使用者確認新端已部署上線、舊端停止更新；原倉庫繼續使用，不新建倉庫或重寫歷史。

- 本機日常入口為 `E:\AI UWO assistant`，AppID `wxd0bc7afdc9cd334a`。整合後從最新 main 建立短期任務分支，PR 目標為 main；開發不能直接在 main 進行。
- 本輪候選基線 `006024d0ce472a79abb250a99e02a8e2e9baa881`；整合前 main 仍是 `e5765d09cf7bfde2aad1064dacc4770b26e48471`。這是整合前基線記錄；實際提交、合併及推送結果以 [開發現況](current-state.md) 的遠端 main 與 Verify 入口為準。
- 新任務分支、工作樹、提交與 PR 命名按 [AGENTS 命名規則](../../AGENTS.md#21-分支工作樹與提交命名)執行；名稱記錄任務建立時間，實際合併順序以 Git 與 PR 歷史為準。
- 新端上傳前在已核對的新端工程根目錄使用 Node 22 執行 `node node_modules/tsx/dist/cli.mjs tools/release/check-target.ts --target new --project-root (Get-Location).Path`。這是本機診斷。上傳前另按[上傳核對](#上傳核對)檢查遠端與工程指紋，依 [D-0023](../../DECISIONS.md#d-0023) 在任務分支先上傳未提交試用包，主線發布候選另行核對。
- 新端上傳版本號以同一 AppID 的微信公眾平台記錄為準。上傳前核對開發版、體驗版及正式版的最新可取得記錄，再依專案的版本策略選號。平台狀態無法讀回時，記錄證據來源及未能查到的版本狀態，避免從單一目錄的上傳收據推定平台最新版本。
- 舊端停止日常開發、上傳與發布。`--target old` 仍可輸出診斷，但固定回傳 `OLD_TARGET_FROZEN`、ready=false。舊工作區內尚未更新的歷史工具沒有此保護，不能據此繼續發布。
- `E:\AI-UWO-old` 與舊工作區因含既有未提交修復及文檔修改而保留，僅作回溯；其實體路徑說明及歷史兼容聯結見下方記錄。
- 舊端最新代碼快照 `27e3762` 對應 2.5.4 體驗版候選；原任務最後確認的正式版是 2.5.3。標籤 `archive/old-end-code-27e3762` 只證明代碼身份，不宣稱 2.5.4 已正式發布。
- 新端 0.2.2 上傳收據綁定 `006024d`；使用者於本輪回報新端已上線。未重新查微信公眾平台的正式版本及發布時間，不修改歷史 delivery.json 的 released=false。
- 共享環境 `cloud1-d7gxfuxfe813b4eaa`、資源方舊 AppID 與身份相容邏輯持續保留。前端停更不等於刪除雲資源；共享部署仍以新端相容實現作最小增量，先比較線上與備份並取得具體部署授權。
- 完整門禁、頁面／真機／真雲驗收、提交確認及上傳／送審／正式發布的區分維持原規則。

- Codex 對話歸檔會連帶排程工作區歸檔，不能視為只隱藏對話。歸檔前核對對話 cwd、全部附加 worktree、realpath／junction、dirty 及 ignored 備份；任何關聯工作區受保護或 ignored 尚未備份時，保持對話可見。執行後重讀 App 歸檔 queue 與完整 Git worktree 清單，出現意外排程先取消對話歸檔，不直接改寫 App 內部配置。

## 單主線流程

自 2026-12-25 起依 [D-0017](../../DECISIONS.md#d-0017) 執行。`stable/1.1.40` 凍結在 1.1.41 的 `fe2d0dc`，1.1.40 的代碼見[版本台帳](current-state.md#新端版本台帳)。不從穩定線開工、續補或回合。恢復維護須另行決定。

1. **辨認入口**　Dell 開啟 `E:\AI UWO assistant` 實體目錄。下方舊聯結和各次上傳副本只供歷史核對。其他機器先核實自己的工作區。讀 AGENTS、HANDOFF、相關決策與工作樹內的任務記錄。現有任務沿原分支接續，新任務才建立新分支。
2. **核對上游**　下列命令只讀。確認 origin 指向 `a2292597634/AI-UWO-assistant`，遠端 HEAD 指向 main。Dell 固定入口應在 main。比較 HEAD、本地 main、origin/main 及即時遠端 SHA。若不同先分辨落後、分叉或錯倉。保護現有工作並核對授權後才更新引用及快進，不能用強切、重設或清理消除差異。離線只做本機盤點或接續已知工作，不聲稱基線最新。

```powershell
git rev-parse --show-toplevel
git remote get-url origin
git branch --show-current
git worktree list --porcelain
git status --short --branch --untracked-files=all
git ls-files --others --ignored --exclude-standard --directory
git rev-parse HEAD refs/heads/main refs/remotes/origin/main
git ls-remote --symref origin HEAD refs/heads/main
```

3. **建立任務**　在確認一致的入口用 Node 22、npm 10 以上執行 `npm run -s task:branch -- 任務簡述`。工具只產生命名。用 `git worktree add -b <分支> <新目錄> <已核實的完整main提交>`，在新目錄複查分支、HEAD 和乾淨狀態。按[工作區規範](workspace-and-evidence-management.md)記錄副本及證據，依 [CI](../../.github/workflows/verify.yml) 準備鎖定依賴、獨立公告依賴與素材。
4. **未提交試用**　完成 `npm run verify` 和適用專項後，依下節上傳新端開發版。列試用方式、變更檔案、驗證、缺口和擬用訊息，保留工作樹等待本人試用。
5. **確認後整合**　使用者試用通過並明確要求提交後，核對試用內容未變再提交。另按授權推送、建立 PR 及合併。PR 目標 main。核對 PR 與合併後 main 各自的 SHA 和 CI。再同步入口，記錄合併結果及未驗項。分支、工作樹、對話與證據分開收尾。

## 上傳核對

兩條路徑都須使用 Node 22，核對新端 AppID `wxd0bc7afdc9cd334a` 的開發版、體驗版、審核中與正式版。缺項記錄來源與限制，結果不明先查原回執，避免重傳。檢查工具只讀，不會上傳或部署。

### 提交前試用（預設）

1. 在最新遠端 main 起點的獨立短期工作樹，核對 HEAD、分支、所有 tracked／untracked 及 ignored 輸入。只保留本次候選。保留未提交狀態，禁止為了上傳先提交、推送、開 PR 或合併。僅文件、工具或後端變更沒有可試用的小程序差異時，說明適用的驗證及限制，仍須等待提交指示。
2. 通過完整門禁和適用專項。頁面變更從同一工作樹的 `devtools:changed --mode final` 通過報告，核對每張當輪截圖的 `evidence.source`、穩定狀態及來源指紋。其他小程序變更在驗收前後用 [captureReviewSource](../../tools/miniprogram-review/evidence.ts) 保存同一工程的指紋。若有編譯副本，另核對執行根與映射。不可在上傳時臨時重算指紋充當驗收證據。
3. 在該工作樹執行 `node node_modules/tsx/dist/cli.mjs tools/release/check-target.ts --target new --project-root (Get-Location).Path --verify-trial 已驗收指紋`。必須退出碼 0，`trialCandidate`、`ready`、`sourceVerified` 均為 true。工具核對任務分支、遠端 main 基線、工程根、帳號和包來源。人工核對任務範圍、版本及驗收。新檔亦須納入指紋，不得混入私有設定、被忽略或跳過檢查的輸入。
4. 使用者已要求每次可試用的小程序變更先上傳。直接從上述同一絕對工程根用微信開發者工具上傳開發版，記錄版本、描述、基線 SHA、分支、差異清單、驗收記錄、指紋、退出碼、包體、時間及官方回執。再次執行同一核對。此處 `commit` 只標示基線。來源或遠端有變即暫停，查清已上傳的內容。
5. 回報體驗版是否指向該版本。未確認時明示需核對或設為體驗版。上傳成功不能代替使用者試用通過，亦不會更新雲函數。說明可測與不可測功能，設體驗版、雲端操作、送審和發布須另有對應授權。
6. 有問題就繼續在未提交工作樹修正，重跑驗收並上傳新版本供重新試用。使用者確認試用通過且要求提交後，以官方回執對應的指紋和分支再核對，暫存時檢查沒有漏掉新檔或夾帶其他改動。若試用內容變更，先重新試用。提交後記錄對應 SHA，按授權推送及建立 PR。合併後毋須為同一試用內容自動再傳一次。

### 主線發布候選

另有發布候選上傳需求時，使用新端獨立乾淨 main 副本。試用指紋不能代替主線驗收。

- 在副本根目錄用 Node 22 執行 `node node_modules/tsx/dist/cli.mjs tools/release/check-target.ts --target new --project-root (Get-Location).Path --verify-main`。核對 `ready`、`appid`、`commit`、`remoteMain`，記錄 `git rev-parse 'HEAD^{tree}'` 與 `candidateSha256`。首次只產生指紋，`sourceVerified` 仍為 false。
- 嚴格檢查直接讀 GitHub 的 HEAD 與 main，拒絕遠端不可確認、舊提交、已忽略的私有設定或小程序輸入及跳過檢查的索引項。使用 [captureReviewSource](../../tools/miniprogram-review/evidence.ts) 核對小程序和工程設定。指紋只代表來源，不代表微信編譯包或雲端。
- 完成該提交的完整門禁及適用驗收。上傳前從已保存的驗收記錄取出 64 位小寫 SHA-256，作為 `--verify-main` 的下一個參數重查，不能用臨時重算值替代。要求退出碼 0、`sourceVerified=true`，並人工比對已驗收的提交、樹、CI 和工程絕對路徑。任何變動都先停止並重新核對。手動按鈕不受腳本攔截。
- 取得當次上傳授權後，只對相同工程操作。完成後重查來源並保存官方回執、退出碼、包體及時間。若期間遠端或來源變動，保留結果、先查實際版本。更新[台帳](current-state.md#新端版本台帳)。開發版上傳、設體驗版、雲函數部署、資料庫變更、送審與發布各自記錄授權及結果，不從前一步推定後一步。
- 發布前另查後端相容性。復用 `check:release-drift`、`check:cloud-contracts` 及可追溯快照，註明採集時間。先核對新舊身分、配隊索引、名單首讀、兌換重試與公告暫停策略。按需讀取，能用快取、摘要或離線快照就避免重複讀寫及輪詢。任何部署、索引切換及回退須另核對備份與授權。

## 網路授權記錄

以下保留既有批准內容，供追溯。實際允許範圍仍以 [AGENTS.md 硬約束](../../AGENTS.md#2-硬約束)、現行掃描器、精確白名單與契約測試共同限定；不得由歷史記錄推導額外授權。

- 用戶於 2026-10-29 明確批准的唯一新增例外：`miniprogram/runtime/major-event-reminder-service.ts` 僅可使用 `wx.cloud.callFunction` 呼叫固定的 `major-event-reminder` 提醒函數；同步精確白名單與契約，既有白名單維持原狀，其餘 API 與檔案禁令不變。
- 用戶於 2026-11-02 批准新 AppID `wxd0bc7afdc9cd334a` 的共享連線例外：`miniprogram/runtime/shared-cloud-client.ts` 可使用 `wx.cloud.Cloud`、`init`、`callFunction`、`uploadFile`，共享資源方僅限舊 AppID `wx8f961bcd8b26996a` 與環境 `cloud1-d7gxfuxfe813b4eaa`。函數僅限原已登記的六個業務函數，上傳僅限既有 `officer-error-reports/` 截圖流程；同步精確白名單與契約，不授權資料庫直連、任意函數或其他網路 API。

- 用戶於 2026-12-11 批准「遊戲公告」自動同步。僅新 AppID 的 `miniprogram/runtime/shared-cloud-client.ts` 可透過既有 `wx.cloud.callFunction` 新增固定只讀函數 `game-announcements`。公告詳情只接受 runtime 服務驗證的 `static-bbs.line.games` 正文圖片原始路徑。小程序不直接訪問官網資料、雲資料庫或採集函數。
- 用戶於 2026-12-11 批准新 AppID 共用客戶端新增固定 `game-announcement-subscriptions`，用於公告提醒狀態和使用者主動授權的登記、取消。發送只由受控雲端定時入口處理。

- 2026-12-27 依 [D-0019](../../DECISIONS.md#d-0019) 授權公告候選。只允許新端 `miniprogram/runtime/game-announcements-service.ts` 透過 `wx.request` GET 固定 `https://uwo-staging-d4guwh8hyd3932655.storage.tcloudbase.com/announcements/v1/` 下的當前／上次版本指標、清單、搜尋及單篇 JSON。不得夾帶身分、搜尋詞、授權或請求內容，不擴充其他 API。固定路徑以掃描器和測試共同核對。仍透過既有共用服務辦理訂閱及制碼。此為讀取程式範圍，伺服器寫入權限、部署及開放推送另驗另授權。

- 2026-12-27 [D-0020](../../DECISIONS.md#d-0020) 調整候選。移除上條 wx.request 例外及直連程式碼。公告列表、正文、搜尋與版本探測透過原有 game-announcements 函數只讀轉發。兩個目錄都維持私有，手機不得讀取私有發布狀態。只在服務端用角色臨時憑據取得限定物件，權限不足時不得降級查庫。

## 歷史雙端維護記錄

以下保留原文及本機路徑修訂，用於追溯；「兩端維護／同步／上傳」等歷史操作由上述新規則取代，不作目前授權。

### 原雙端維護手冊

建立日期：2026-11-03。兩個小程序共用 Git 倉庫、維持兩個維護分支，各自上傳；雲環境仍共用。這份文件是後續維護入口。

## 固定入口

| 項目         | 舊小程序                               | 新小程序                                     |
| ------------ | -------------------------------------- | -------------------------------------------- |
| 日常打開目錄 | `E:\AI-UWO-old`                        | `E:\AI-UWO-new`                              |
| 真實目錄     | `E:\UWO-worktrees\uwo-old-maintenance` | `E:\AI UWO assistant`                        |
| 維護分支     | `codex/phase-20261103-old-maintenance` | `codex/phase-20261102-miniprogram-migration` |
| 固定 AppID   | `wx8f961bcd8b26996a`                   | `wxd0bc7afdc9cd334a`                         |
| 雲端連線     | 原生舊環境                             | 授權共享舊環境，用戶私人身份獨立             |

固定入口是 Windows 目錄聯結，不是兩套另外複製的文件。新入口保留原工程；舊入口經原路徑 `C:\Users\XB\.codex\worktrees\uwo-old-maintenance\AI UWO assistant` 的相容聯結指向 E 盤 worktree。勿刪除／歸檔實際舊工作區或相容聯結，勿把聯結當作需要另備份一份的代碼。移動機器時從 Git 建立兩個分支工作區，再重新建立入口；本機依賴用各自 `npm ci` 恢復。

`main` 是共同的 Git 整合線，目前仍為 `e5765d09cf7bfde2aad1064dacc4770b26e48471`，不是目前新工程的文件內容。它沒有另一個固定目錄，且不得直接在 main 開發。日後 main 前進不會自動更新兩個維護分支，合併前須檢查帳號配置差異。

Verify 工作流已準備監聽 main 及上述兩個維護分支的 push／目標 PR。待確認提交並獲准推送後，兩端才能各自取得對應完整 SHA 的遠端 CI；本輪只做本機驗證，不宣稱遠端 CI 已執行。

## 以後如何提出修改

- 「改舊版」：從舊維護分支建立 `codex/phase-N-具體修改`；驗證、審核及授權提交後整合回舊維護分支，只上傳舊帳號。
- 「改新版」：同樣從新維護分支出發，只上傳新帳號。新分支暫保留遷移任務名稱，便於追溯現有候選。
- 「兩邊都改」：公共修正獨立提交，再逐項 cherry-pick 到另一端；不能直接整分支互合。兩邊都要檢查與分別上傳，兩個版本號各自遞增。

公共修正的提交不要夾帶 `project.config.json` 帳號切換、單端功能開關或發布台帳。若同時涉及 master 數據，仍只手改 data/master，兩邊分別執行生成及門禁，不手改 generated。衝突按兩端功能目的解決，不用整檔覆蓋。每次在同步台帳記錄來源提交、接收提交及兩端驗證結果。

進行工作前讀對應 AGENTS，保護所有既有修改與未追蹤／必要 ignored 輸入。不要因為有固定目錄就假設當下仍在維護分支；在短期分支工作後須核對並整合回正確維護分支才能發布。

## 歷史雙端上傳流程（已停用，現行流程見上傳核對）

1. 確定 old/new、版本號、具體修改及提交；先通過相關測試和完整 `npm run verify`。頁面／共享 runtime 改動按既有 HTML 驗收規範提供報告，真機與真雲另記錄。
2. 展示變更、結果及 message，按 AGENTS 取得確認後提交；未提交時只能作候選調試，不能以乾淨提交版名義上傳。
3. 在對應維護分支、乾淨工作區執行下面的只讀檢查。其 JSON 保存到該工程被忽略的 `artifacts/miniprogram-review/` 內，避免保存到根目錄反而造成 dirty。
4. 開發者工具導入對應固定入口；打開工程詳情，再核對 AppID。官方 CLI 上傳時 `--project` 明確指向檢查 JSON 中的 projectRoot，並再次執行檢查，避免檢查後又改代碼。本工具不攔截開發者工具的手動上傳按鈕，必須按此流程操作。
5. 只有明確要求上傳才執行上傳；記錄目標 AppID、版本號、完整 Git SHA、檢查／驗收報告、時間和官方成功結果。上傳開發版本、設體驗版、提交審核及正式發布是不同操作，不能相互代替。

Node 必須為 22.x。兩個目錄各自安裝鎖定依賴（`npm ci`），不要跨工作區共用 node_modules 聯結。乾淨隔離副本如缺發布測試素材可執行 `npm run assets:ci`，不覆寫原工程素材。

```powershell
# 在對應工程目錄執行。舊端：
node node_modules/tsx/dist/cli.mjs tools/release/check-target.ts --target old --project-root 'E:/AI-UWO-old'
# 新端：
node node_modules/tsx/dist/cli.mjs tools/release/check-target.ts --target new --project-root 'E:/AI-UWO-new'
```

工具要求目錄是 Git 根目錄、AppID 與維護分支匹配、Git tracked/untracked 無未提交改動、Node 22；有任何錯誤退出碼為 1。不切換分支、不改 AppID、不忽略 dirty、不上傳。檢查通過只代表帳號及 Git 版本匹配，不代表平台能力、所有素材、功能及真機通過。私有配置與環境密鑰保持 ignored，不提交、不同帳號盲目互拷；相關工具配置按工程各自設定。

## 共享雲端的特別規則

環境固定為 `cloud1-d7gxfuxfe813b4eaa`，資源方舊 AppID。前端分兩端，部署共享雲函數會同時影響兩端。

**禁止從舊維護分支整包部署雲函數。** 舊分支由 e5765d0 建立，其中函數未包含這次新端共享身份兼容。線上已完成兼容部署及首次建檔修復；用舊源碼覆蓋會破壞新端。

共享函數修改以新端遷移後的兼容實現為基礎，先核對線上差異與備份，再準備最小增量；需要同時驗證舊身份／配置仍可用、新身份隔離、新首次保存及清理，以及涉及的功能。禁止改寫舊用戶歸屬以達成共用帳號。正式部署前按既有授權與工具確認流程操作；本只讀檢查始終輸出 cloudDeploymentAllowed=false，不能作雲端部署許可。

前端回退與雲端回退獨立：舊前端可回其已驗證提交；新前端不可回到不支援共享連線的舊提交；共享雲函數不能直接回退到遷移前版本。任何雲端回退須保留兩端兼容及數據結構可用，先比較實際線上內容與備份。

舊小程序、舊環境及資源帳號需持續可用；停用或取消共享前，另做新環境／數據遷移，不能僅因舊前端停更就刪除資源。新端目前提醒／廣告、留言發布及管理員能力仍未開通，不因建立維護分支而改變。

## 版本與同步台帳

| 目標／內容         | 微信版本／狀態                           | Git 對應                                                   | 證據與限制                                                                                                                                             |
| ------------------ | ---------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 舊端維護起點       | 本輪未上傳舊版；線上版本號未重新核對     | e5765d09cf7bfde2aad1064dacc4770b26e48471                   | 舊 AppID 的本地維護基線；不能推斷為現在線上包的精確來源                                                                                                |
| 新端遷移測試候選   | 開發版本 0.1.0，2026-11-02 23:41:57 上傳 | e5765d0 基線＋當時未提交遷移候選，沒有可聲稱的精確提交 SHA | [遷移記錄](2026-11-02-miniprogram-migration.md)；artifacts/miniprogram-review/migration-20261102/upload-version-ui-confirmation.json；未審核／正式發布 |
| 新舊共享雲函數     | 六函數兼容更新＋三入口首次建檔修復       | 實際增量部署產物及 hash，獨立於前端上傳                    | 遷移記錄的 incremental-manifest.json、firstdoc-incremental-manifest.json 及各部署任務成功結果；不是 Git 提交版部署                                     |
| 雙端維護工具與手冊 | 本地維護分支版本，沒有新增微信版本       | 兩端分別提交；以各維護分支的 git log 記錄真實 SHA          | 用戶已於2026-11-03確認本地提交；不把事後提交冒充此前 0.1.0 的確切上傳提交                                                                              |

目前沒有公共修正需要跨端移植，因此沒有虛構同步提交。之後每次增加一行：修改目的、來源 SHA、另一端 cherry-pick SHA、驗證證據、兩端各自發布版本／未發布狀態。

## 本機恢復與提交記錄

本輪保護備份在 `E:\AI-UWO-verification\dual-app-20261103-backup`，含原遷移候選、私有配置及 hash，僅本機保存，不加入 Git。它包含本機私有設定，不作公開附件。

用戶已於2026-11-03確認按展示清單分別建立兩筆本地提交。精確 SHA 以對應維護分支的 `git log -1` 為準；本機結果另存 `E:\AI UWO assistant\artifacts\miniprogram-review\dual-app-20261103\committed-versions.json`。提交後重新執行目標檢查，不能沿用提交前的拒絕JSON。日後如有未提交修改，檢查仍會如實拒絕 dirty 候選；這不影響開發者工具調試。本輪不改 main，不推送，不新增上傳／部署，不提交審核或正式發布。

## 2026-11-03：舊號免廣告提醒與共享雲相容增量

使用者已確認提交舊維護分支、同步共享雲三檔兼容增量、驗證後部署及上傳舊號測試版；未授權推送或正式發布。

- 公共來源：adf3589e8d98bfa4b51b1ac4645ce8031fced4fc → 新版兼容移植abbb07ba177fa23f7fc4c32be29aa4049b473756。真雲發現原生FROM_APPID／FROM_OPENID為空字串，嚴格存在性檢查誤拒；以紅綠測試修正，舊端be8b6628281a2a333577044f9cbc6294f362878f、新版兼容97961354696923fce28aaa2fba5a4158238afc08。只允許缺失或空字串的FROM欄位，舊AppID仍須精確匹配；非空、null等其他形狀拒絕，新號共享提醒仍停用。
- 舊號前端流程為一次微信授權後直接開通，三個提前量仍為3小時／1小時／10分鐘，過期不補；保留歷史廣告任務，不假造廣告權益。
- 雲端只更新business handler.js／service.js及worker worker.js；來源為新版兼容實現，對照當時線上完整包只替換這三檔。5839／5836個檔案及原wx-server-sdk 4.0.2依賴逐檔SHA256核對；環境只新增MAJOR_REMINDER_ALLOW_DIRECT=true，函數執行設定、觸發器及權限保持，worker客戶端仍禁止。18條抽樣既有任務的owner／模板／場次／generation未變。
- 真雲只讀驗證：舊號三模板正常、原11場提醒可讀，新增接口已通過來源與開關校驗（故意缺失session返回not-found）；新號無模板、保持disabled、本人0場。不是實際發送驗收。
- 配置回歸：舊號戰鬥2／冒險3保持，新號本次唯一臨時配置新建／7艘船讀取／刪除成功，baseline=final=0且清理確認；新號讀舊ID仍not-found。未修改舊私人配置或歸屬。
- 完整門禁：舊端239檔3381測試＋13檔101資料契約；新版兼容隔離候選242檔3445測試＋13檔101資料契約。舊端一次並行驗證的架構掃描5秒逾時已保留，單獨原測試及順序完整門禁皆通過，未放寬時間或掃描規則。
- 舊號開發測試版2.5.3已官方CLI上傳，AppID wx8f961bcd8b26996a，上傳精確SHA be8b6628281a2a333577044f9cbc6294f362878f；主包1845755 bytes、總包5627706 bytes。後續本節的文件提交不改變已上傳的程式碼。新號未重新上傳，未提交審核／正式發布，也未推送或宣稱遠端CI通過。
- 頁面：列表／篩選／詳情／返回日程保存場景通過並取得4張實際截圖；免廣告完整交互fixture因開發者工具不能替換callFunction而阻塞，仍待手機原生授權及通知實收。
- 證據主入口：舊工作區artifacts/miniprogram-review/old-reminder-direct-final/report.html；同目錄保留兩端門禁、最小包核對、live-final-stable.json、dual-fleet-roundtrip.json及upload-2.5.3.json。私有線上備份僅本機保存，不作公開附件。
