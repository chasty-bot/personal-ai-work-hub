# Personal AI Work Hub

請幫我建立一套名為「Personal AI Agent System」的個人 AI 行政管理系統。

這是一套給多家公司及診所行政管理人員使用的內部工作管理網站。

第一版請先建立完整的網站介面，包含以下功能：

首頁 Dashboard：顯示今日任務、待處理任務、進行中任務、已逾期任務及完成率。

任務管理：可以新增、編輯、刪除任務，設定任務名稱、分類、所屬公司、負責人、開始日期、截止日期、狀態、優先程度及備註。

權限管理:可以新增管理者、使用者，分化不同工作職位權限。

工作狀態：待處理、進行中、待確認、已完成、暫停。

優先程度：高、中、低。

AI 助理區：預留 AI 今日工作摘要、逾期提醒、工作優先順序建議。

AI 核准中心：顯示 AI 提出的建議，讓管理者選擇核准或拒絕。

執行紀錄：保留 AI 建議及執行結果。

設計風格：

專業、簡潔、現代化。

以桌面版為主要使用情境，同時支援手機。

使用繁體中文。

清楚的側邊欄導覽。

以白色、淺灰色為主要介面。

Dashboard 使用清楚的統計卡片及任務列表。

技術要求：

請使用適合後續串接 Supabase 的架構。

預留 n8n API 串接空間。

不要在第一版加入複雜的 AI 自動執行功能。

先完成完整介面、頁面結構及基本任務管理功能。

請先規劃系統架構，再開始生成網站。

請一步一步完成，並在每個階段說明目前完成了什麼，以及下一步要做什麼。

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/316381ca-ba48-4720-aae0-45aa07bf028e).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
