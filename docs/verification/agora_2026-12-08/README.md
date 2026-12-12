# Agora 前端與瀏覽器驗證：2026-12-08 固定快照

本目錄是 [Pantheon 完整實作驗證報告 PR #8612](https://github.com/ajoe734/pantheon/pull/8612)的前端證據，依程式碼歸屬保留在 execute-plans。請先閱讀報告頂端的發布版本註記；歷史結果不構成最新 dev 的驗收。

## 已驗證的版本與結果

- execute-plans：`3bf4cc664485e9dd58732f770bfc4c3a6b5bf01b`。
- Pantheon：`a4a7056ff533d9b5af655055971ddd13cdb5eabd`。
- 315 個前端既有案例通過，16 個新增契約案例為 9 通過、7 失敗。前端合計 331 個案例，324 通過、7 失敗。
- TypeScript、原配對 contract drift、strict-live production build 與既有 Management bundle gate 通過。真 Chromium／Firebase CSP 實驗另列，不算進上述 Vitest 案例數。
- 發布前 13:00:54 Asia/Taipei：BE dev 已至 `6ae45e5a9733b83d0e285d1cf20110a5819d1580`，Factor [#8605](https://github.com/ajoe734/pantheon/pull/8605) 已合併；Library [#8606](https://github.com/ajoe734/pantheon/pull/8606) 為 OPEN。本次沒有重跑新的跨 repo 配對。原 Factor Registry 缺項與 contract PASS 不得推廣到該新版本。

## 內容

| 目錄 | 證據 |
|---|---|
| `frontend/` | 詳細 README／summary、exact commands 與輸出、16 個契約驗收測試、audit Vitest config、build manifest／bundle 統計與測量腳本 |
| `browser/` | 真 browser policy result、命令輸出、CSP runner 與 Firebase popup 實驗入口 |
| `publication_manifest.json` | 此 repo 實際發布清單、原 bytes 的 SHA256 與大小 |

各原 summary 引用當時的 scratch 路徑；首次環境安裝／CDN／shallow history 的診斷輸出未全部收錄。`publication_manifest.json` 才是本次 GitHub 發布清單。沒有提交 build 產物、browser binaries、node_modules 或依賴副本。

## 重跑

先在新的隔離 worktree checkout 上述 FE SHA，以鎖檔安裝依賴；跨 repo contract checker 另外需要上述 BE SHA 的完整歷史與來源。依 [frontend/README.md](./frontend/README.md) 和 `frontend/summary.json` 記錄的 exact commands，把 `direction-contract.test.tsx` 複製到該 worktree 的 `.audit/`，將 `vitest.audit.config.ts` 複製到 worktree 根目錄。先檢查兩個檔案的相對 import 與本機輸出路徑，再執行。

原 audit config 沿用產品 plugins／aliases／jsdom／setup files，明確省略原 global setup 的 Playwright browser download。原安裝遇到 CDN 錯誤，因此結果是指定的實際模組／元件測試；不能宣稱原始全 suite 或全 browser E2E 通過。獨立 Chromium／Firebase 實驗見 `browser/`，其 positive control 只證明 script admission，不是 OAuth 成功。

原 Python／bundle runner 含絕對路徑，需在副本調整；它們是保存當輪條件的證據，並非一鍵 installer。真瀏覽器實驗依原記錄使用 Chromium 158.0.8127 與 Firebase 12.16.0，需要另行取得相符工具與依賴。Browser runner 的 `ROOT/OUT/BE` 與 Chromium binary 路徑需要一起調整；先用該 FE checkout 的 esbuild／Firebase dependency，將 `firebase_popup_entry.mjs` 打包為新輸出目錄的 `firebase_popup_bundle.js`，再用 Python Playwright 與可用 Chromium 執行。二進位與 bundle 不隨文件提交。

所有 probe 會寫入輸出，應複製到新的執行目錄，不能在已提交的證據目錄重跑。歷史重現保持原 source pins；驗證修正版時同步更新 runner 的 SHA／版本標記，另存新 SHA／命令／輸出與路徑調整，保留本目錄的歷史結果。

## 發布與驗收邊界

這次只新增文件與歸檔證據，未改產品原始碼、測試選擇設定或 CI policy。歸檔測試位於 docs，不由產品預設 `src/**/*` Vitest include 自動執行。新增失敗斷言不是新產品合併測試的通過紀錄。

發布分支識別碼不代表 canonical TaskStore 已登錄、跨家族 reviewer 已指派或合併已核准；後續仍需既有 review／supervisor 流程。本次本機驗證限定檔案 hash、JSON、文件連結與提交 hooks，未重跑產品驗收。
