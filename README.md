# 直播内容复核台

为人工复核节目转录提供队列、时间线、证据和处置历史。应用自带虚构节目及审核员，可从本机录入合成转录。处置结果是工作台内的记录。

## 运行

使用 Node.js 22.23.4、锁定的 Rollup 3.29.5 和 Playwright Core 1.56.0。已安装依赖的环境中可执行：

- `npm start` 打开本地工作台 `http://127.0.0.1:4173`。
- `npm test` 检查收录、案卷、正式凭证、重启及 HTTP 行为。
- `npm run build` 构建按需与整包。使用 `/?delivery=full` 查看整包。
- `npm run acceptance` 用 Chromium 录制同一复核办理的脚本传输、布局偏移和业务结果。默认使用镜像 Chromium 1194，也可用 `CHROMIUM_EXECUTABLE` 设置路径。

`REVIEW_ARCHIVE` 选择本地档案路径，默认 `.local/review.json`。每份档案由一个本地进程负责。切换审核员是合成演示的一部分。

## 办理

在队列中打开案卷并在时间线选中已有版本。处置前若当前证据片段已修订，须查看新版、再次保存证据。时间线可按秒定位，查看已收到的不同版本或所选版本附近的当前上下文。当前案卷由一人办理，另一人可从相同票面接手；已结案可由当前负责人重新复核。每次正式处置的证据快照可单独下载。收录可处理具有相同标识的新版本，重复的完全相同版本会保留首份，旧版晚到会被忽略。重复提交同一操作编号可得到原回执。

## 接口

`GET /api/cases` 支持 `phase`、`program`、`owner` 筛选。打开案卷后，`GET /api/cases/R1` 返回票面和当前证据。`GET /api/cases/R1/export?rev=3` 针对指定正式处置版本下载，未给版本时为最近的一次处置。

新建案卷使用 `POST /api/cases`，提交 `actor`、`request`、`program`、`topic`、`priority`、`note`。在案卷路径下使用 `annotate`、`claim`、`decide`、`reopen` 办理。这些请求均带 `actor`、`request` 和 `base`，其中 `annotate` 带 `choice` 片段编号和版本的数组，其他带 `note`，处置带 `outcome`。

`/api/programs/garden/captions` 可读取当前片段，支持 `from`（毫秒）、`limit` 和前页给出的 `after`。向同入口提交 `request` 和 `items` 接收片段，条目包含 `id`、`rev`、`start`、`end` 和 `text`。在入口后加片段编号可读取旧版，继续附加 `compare?left=1&right=2` 或 `context?rev=1` 可核对修订或相邻当前片段。
