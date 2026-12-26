# 01. Vision and Goals

## 1.1 願景（Vision）

打造一套**強制執行、規格真實、可審計**的 AI 軟體開發系統。  
Agent 不再是「被提醒才會用正確流程」的工具，而是被系統**強制引導**通過完整的規格驅動開發閉環。

最終使用者體驗應接近：

> 我告訴 agent 我想做什麼 → agent 自動走完整個流程（釐清 → 規格 → 計畫 → TDD 實作 → 驗證 → 審查 → 完成），中間幾乎不需要我手動提醒它去用某個 skill 或跑 drift check。

## 1.2 核心目標（Goals）

### G1. 流程強制性（Process Enforcement）
- 在關鍵節點，agent **必須**執行指定 skill，不能直接跳到寫 code。
- 使用 SessionStart hook、skill 優先檢查、以及明確的 gate 來達成。

### G2. 規格真實性（Spec Fidelity）
- 所有重要行為都有對應的 Spec，且 Spec 帶有可驗證的 citation（來源位置 + digest）。
- 程式碼變更後能自動偵測 drift。
- Spec 與 code 的對齊狀態是可見、可查詢、可阻擋完成的。

### G3. 單一真相來源（Single Source of Truth）
- Spec Store 是開發過程中規格的權威來源。
- 計畫（plan）、任務（task）、審查結果都應能連結回 Spec Store 中的節點。

### G4. 高度自動化（High Automation）
- 減少「人工提醒 agent 去用某個工具」的次數。
- 在 design 完成、task 開始、實作中、branch 結束等節點自動觸發必要檢查。

### G5. 可組合與可擴充
- 保留 superpowers 與 wagui 原有的技能與 MCP tools 能力。
- 新系統以整合層（orchestration layer）串接兩邊，而不是完全重寫。

## 1.3 成功定義（Definition of Success）

一個成功的 superwagui 實作應滿足以下觀察結果：

1. 使用者說「幫我做一個 XXX 功能」後，agent 會先進入 brainstorming / 規格釐清，而不是直接寫 code。
2. Design 被核准後，系統會自動或半自動在 Spec Store 建立對應節點。
3. 每個 implementation task 都關聯至少一個 verified spec。
4. 實作過程強制走 TDD（紅 → 綠 → 重構）。
5. 在準備結束 branch 或 merge 前，系統會自動跑 drift detection 與必要的 coverage/citation 檢查。
6. 若 drift 存在或 citation 失效，agent 不能宣稱「完成」，必須先處理或明確記錄例外。
7. 整個過程的關鍵決策有審計軌跡（audit trail）。

## 1.4 非目標（Non-Goals）

- 不追求支援世界上所有 coding harness（初期鎖定 1–2 個主要目標即可）。
- 不要求把 superpowers 或 wagui 的原始 repo 完全 fork 並改寫所有歷史。
- 不追求一次到位的完美 UI / Web 介面（CLI + MCP + skill 優先）。
- 不取代人類最終決策權（設計核准、重大架構選擇仍需人類確認）。

## 1.5 設計原則

1. **強制優於建議**：關鍵流程用 gate 與 hook，而不是「建議 agent 記得做」。
2. **規格優先於實作**：沒有關聯 verified spec 的 task，不應進入實作階段。
3. **可驗證優於可描述**：Spec 必須能對回原始碼位置與內容 digest。
4. **最小必要狀態**：只把真正需要跨 session 持久化的資訊放進 Spec Store。
5. **失敗要明顯**：檢查失敗時要清楚阻擋，並給出可行動的下一步。

## 1.6 目標使用者

- 已經在使用 AI coding agent（Claude Code、pi、Cursor 等）的開發者。
- 需要處理既有大型 codebase，又希望新功能開發有紀律的人。
- 希望減少「agent 亂寫、規格與 code 脫節」的團隊或個人。
