# 云屿签到（yunyu-signin）

面向信息学/学科课堂老师的 **Android 单机版课堂签到与学情记录工具**。

- 应用名：云屿签到 ｜ 包名：`club.yunyu.signin`
- 当前版本：**v2.12.0**（versionCode 23）
- 形态：Capacitor 7 + 无框架 H5 + 本机 IndexedDB，数据只存在老师自己的手机上
- OJ 联动：按班级号读取 `st.cpolar.cn`（Liuser's OJ）的班级名单、作业与完成情况，**只读，不写回网站**

---

## 功能概览

### 点名（首页）

- 顶部横向班级条切换班级；无班级时引导输入 OJ 班号建班，或从当前 OJ 账号「我创建的班级」里直接选。
- 一个班一天只记一次点名：点学生卡片即记为「到课」，再点取消；首次操作自动创建当天的课次。
- 上方 4 个统计格（已到 / 未标记 / 请假 / 旷课）同时是筛选按钮，再点一次取消筛选。
- 搜索姓名 / OJ 账号 / 电话；「全选」只把未标记的学生记为到课，不动请假、迟到等已有状态。
- 卡片右上角「⋯」修改签到状态：**到课 / 迟到（补签）/ 请假**（进行中可清除为未标记）；请假可选病假 / 事假 / 公假并填原因；迟到自动记录离开课多少分钟。
- 底栏一行三按钮：删除（删除本次签到记录，同时清除本次签到与课堂表现，需确认）、截图（生成签到情况长图，可预览、保存相册、分享）、完成签到（完成后变为「改签说明」）。
- 完成点名弹窗只汇总各状态人数：未标记学生**保持未标记**，完成后再点卡片或「⋯」补签。
- 点学生卡片查看/记录**上课表现**（预设标签、表现分、评语）；弹窗右上角「⋯」可原地改签到状态。
- 最近课次列表可回看历史课次、改签、补记表现或删除记录。
- 「重新拉取」带确认，按 OJ 班号同步学生名单（本机手改姓名保留）；「课次设置」可改课程名、日期、起止时间、教室备注。

### 学生档案

- 入口：设置页「打开学生档案」，或点名页卡片「⋯ → 编辑学生档案」。
- 字段（6 项）：姓名（可留空）、性别、监护人、联系方式、OJ 账号、学籍状态（在读 / 休学 / 转班 / 退学）。表单按「姓名 + 性别 / 监护人 + 联系方式 / OJ 账号 + 学籍状态」三行两列排布，性别与学籍状态用自定义下拉菜单选择（纯文本选项列表，无图片）。
- 列表 3 列卡片展示：副标题优先显示手机号（默认脱敏中间四位），其次 OJ 账号、监护人；非「在读」学生带学籍状态小标。
- 编辑档案支持「删除该学生」：进行中的课次同步剔除该生，已完成课次保留历史。
- 支持 Excel 模板下载、批量导入（按「姓名 + 手机号 / OJ 账号」去重）、导出花名册（与档案同 6 字段 + 授课教师 / 班级）。

### 统计

统计页只有一层选项卡、一张统一卡片，顺序为 **出勤记录（默认）/ 课堂作业 / 做题详情**；选项卡行不放操作按钮，「截图」「同步」「横屏」都放在各页信息行右侧。系统返回键逐级回退：阅读页（题面 / 提交代码）→ 横屏 → 展开的作业详情 → 子页 / 模块首页 → 首页连按两次退出。

- **出勤记录**（默认）
  - 顶部 4 项统计：平均到课率、已完成课次、学生数、需关注人数。
  - 重点关注：连续缺勤 ≥2 次或到课率 <80% 的学生。
  - **出勤统计**：横向为签到日期、纵向为学生，格内为当次签到状态；姓名后显示 `到课/总课次` 徽标（低于 80% 标红）。信息行右侧「截图」「横屏」：「截图」按当前横竖屏状态生成统计图（竖屏为长图、横屏为横版图）并保存相册 + 唤起微信发送（未装微信回退系统分享）；「横屏」全屏显示出勤统计表，首行为班级名、截图、返回。
- **课堂作业**
  - 按 OJ 班号同步作业列表；每次作业整表离线缓存（题目编号 + 标题 + 每人每题通过情况 / 得分 / 排名）。
  - 信息行右侧只有一个主同步按钮：有缺项时「同步未拉取（N 项）」直接补缺，无作业时「同步作业与完成情况」首次同步，全部已缓存时「同步作业…」弹出双选弹窗——「刷新作业列表」只更新目录、「全量重拉全部」逐项联网覆盖全部快照（取消不发请求）。原有独立同步卡片已删除，同步进度与结果在本行下方内联显示。
  - 条目就地展开：详情头只保留「快照 <时间>」（不再重复显示有效时间），右上角「截图」生成该次作业的「作业情况」长图并保存相册 + 唤起微信，「同步」可只更新本次作业（已缓存需确认）。
  - 「各题通过情况」行右侧有单个「一键展开 / 一键折叠」按钮（交替显示），说明文字另起一行；各题按**通过 / 做过未通过 / 未做过**三态统计（绿 / 橙 / 灰，悬停可见该题分数）。点**题目标题**只读取标题与「题目描述 / 输入格式 / 输出格式 / 样例输入 / 样例输出 / 数据范围与提示（可选）」并按此顺序重排到手机全屏阅读页（过滤限制、来源、样例解释与导航，样例可复制、图片自适应）；点**题目卡**向下展开做过该题者姓名与该生该题分数（卡片左边框与题目字母卡对齐），点编号卡或学生完成情况中的彩色题号，直接按排行榜分数单元格里的代码记录链接打开该生该题**最新提交代码**页（语法高亮、行号、字号调节、一键复制、可打开 OJ 原页）。
  - **题面与代码缓存**：首次阅读后持久化到 IndexedDB `ojReaderCache`（题面按作业+题目、代码按作业+题目+OJ 账号分键），重复查看直接读缓存、不再请求网站；阅读页显示缓存时间并提供「刷新」按钮，联网失败自动回退旧缓存；设置页可查看条数与体积并分别清除题面 / 代码缓存。
  - 学生完成情况显示题号三态色块 + 题数 + 得分；下方附跨作业题目通过率总览。
  - 同步策略：已缓存不重复拉取；新作业补缺；全量重拉与单项同步均明确区分、不误触。
- **做题详情**
  - 顶部 4 项汇总：已缓存作业、总题数、人均完成题、平均完成率。
  - 学生汇总与完成矩阵合并为单表：每行学生显示姓名，下方为 `作业 x/y · 题 a/b` 小字（作业完成比按完成率着色，不重复显示百分比），右侧各列为每次作业的 `完成题数/总题数` 色标格；点姓名看该生明细（含未通过题目），点作业名或格子跳「课堂作业」并展开该次。说明行注明 `作业 n/N` 为该生个人完成率、顶部「平均完成率」为全班均值。
  - 信息行右侧「截图」「横屏」：「截图」按当前横竖屏状态生成统计图（竖屏长图 `_做题详情.png` / 横屏横版图 `_做题详情_横屏.png`）并保存相册 + 唤起微信；「横屏」锁定横屏全屏显示表格，首行为班级名、截图、返回（返回或系统返回键还原竖屏）。横屏点作业格先高亮该作业列，再退回竖屏并展开「课堂作业」对应条目；等待期间按返回键可取消跳转。

### OJ 班级号联动

- 默认 OJ 账号 `novice`，登录页自动预填用户名与本机加密保存的密码（只回填、不自动提交）；验证码与 Cerberus 安全验证由老师人工完成。
- **多账号凭证**：可保存多个 OJ 账号的登录 Cookie（持久化 30 天；启动或抓取时自动恢复写回 WebView，服务端会话真过期才要求重新登录）；密码经 Android Keystore AES-GCM 加密只存本机，随账号删除一并清除，不进备份或导出；点选账号即可切换登录态；升级自动迁移旧登录态。
- 绑定班级号后可拉取学生名单、全部作业与完成情况；名单合并遵循「本机手改姓名优先，未手改跟随网站」，姓名差异可逐项选择「保留本机 / 采用网站」。
- 站点基址与 6 个链接模板（登录、我的班级、班级页、班级作业列表、作业题目页、排行榜）可在设置页高级项中修改。

### 导出与备份

- Excel（`.xlsx`，带「授课教师」页眉与署名文件名，支持日期范围与联系方式脱敏）：
  - 综合报表（多 Sheet）、花名册、出勤统计、课堂表现、作业完成情况、综合学情、单次课签到表。
  - 先在页面选好分类，点「下载所选报表」并确认后才生成文件。
- 全量备份：导出 `.yunyusignin`（JSON 快照，含设置、UI 与全部业务数据），换机或升级前可恢复；清空全部数据需二次确认。

### 应用内更新

- 版本清单 `releases/version.json` 与 APK 托管在 GitHub Release，APK 只走内置 GitHub 镜像站。
- 启动静默检查 + 顶栏标题后的版本号角标点击检查 + 设置页手动检查；顶部横幅提示新版本，可忽略该版本；发现新版本时角标与设置页版本按钮高亮。
- 清单多源并行竞速（自定义清单 → 各镜像 raw / releases/latest → jsDelivr → GitHub raw），所有请求带唯一防缓存参数；主动检查会清除历史清单缓存与镜像冷却并强制联网核对，旧于当前版本的缓存清单不会被当成「已是最新」。
- 设置页重排为渐变头 + 分组标题 + 图标徽章卡片布局（教学设置 / OJ 联动与本机档案 / 数据与软件），保留全部入口与表单。
- 下载前对镜像首字节测速排序；原生多镜像自动切换、进度双通道（事件 + 400ms 轮询）显示百分比与进度条；下载后校验大小与 SHA-256，再调起系统安装；未授权「安装未知应用」时授权返回可续装。
- 跟随「云屿」系列：应用图标与启动页、系统栏安全区适配（Android 15+ 边到边）、底部 5 个模块（点名 / 统计 / OJ / 导出 / 设置）。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| 壳与打包 | Capacitor 7（`@capacitor/android` / `cli` / `core`），`webDir: web` |
| 前端 | 原生 HTML / CSS / JavaScript（无框架、无构建步骤），Canvas 生成截图 |
| 本地数据 | IndexedDB `yunyu_signin_v1`（v3，14 个 store，含题面与代码缓存 `ojReaderCache`）；少量偏好与 OJ 账号凭证存 `localStorage`；OJ 密码存 Android Keystore 加密的 `SharedPreferences` |
| Excel | SheetJS（`web/vendor/xlsx.full.min.js`） |
| 原生插件 | `SigninNativePlugin`（版本、安全区、屏幕方向锁、截图保存/分享、APK 下载安装）、`OjBridgePlugin` + `OjWebViewActivity`（OJ 页面抓取、登录、可见原页打开） |
| 构建 | Android SDK 35 / minSdk 23 / JDK 21，Gradle `assembleRelease` |
| 测试 | Node 脚本 `tools/test-web.js`，经 CDP 驱动本机 Chrome 做端到端回归 |

---

## 目录结构

```
yunyu-signin/
├─ web/                         # 前端资源（直接作为 Capacitor webDir）
│  ├─ index.html
│  ├─ styles.css                # 全局样式（CSS 变量 + 分区注释）
│  ├─ updater.config.js         # 应用版本号、GitHub 仓库与内置镜像列表
│  ├─ img/app-icon.png
│  ├─ vendor/xlsx.full.min.js
│  └─ js/
│     ├─ utils.js               # 通用工具、弹窗、toast、状态文案
│     ├─ db.js                  # IndexedDB 读写与查询辅助
│     ├─ oj-parser.js           # OJ 页面 DOM 解析器（班级/作业/题目/排行榜/我的班级/题面/提交记录与代码）
│     ├─ oj.js                  # OJ 联动：账号凭证、抓取、名单合并、作业快照、统计报告
│     ├─ exporter.js            # Excel 报表、备份恢复、四张 Canvas 截图
│     ├─ updater.js             # 检查更新、镜像测速、下载安装
│     └─ app.js                 # 页面渲染与全部交互
├─ android/                     # Capacitor Android 工程（含原生插件）
│  └─ app/src/main/java/club/yunyu/signin/
│     ├─ MainActivity.java      # 注册插件、接管返回键
│     ├─ SigninNativePlugin.java
│     ├─ OjBridgePlugin.java
│     └─ OjWebViewActivity.java
├─ tools/
│  ├─ test-web.js               # 网页端端到端回归测试（27 组）
│  ├─ fixtures/                 # OJ 真实页面 HTML 夹具（本地保留，未入库）
│  ├─ build-apk.sh              # cap sync + gradle assembleRelease
│  ├─ bump-version.mjs          # 一键同步版本号并写入发版说明
│  ├─ release.mjs               # 生成 version.json 与 Release 说明
│  ├─ publish-mchub.mjs         # 上架到本机云屿软件中心并刷新 jsDelivr 缓存
│  ├─ verify-release.mjs        # 校验 Release、清单、MCHub 与签名一致
│  ├─ make-icons.py             # 由 tools/icon-source.png 生成各尺寸图标与启动图
│  └─ icon-source.png
├─ releases/
│  ├─ version.json              # 当前版本清单（CI 生成并回写 main）
│  └─ notes/<version>.md        # 各版本更新说明
├─ .github/workflows/           # push tag v* 时自动签名构建并发布 Release
├─ capacitor.config.json
└─ package.json
```

---

## 本地开发与构建

环境要求：Node.js 20+、JDK 21、Android SDK（platform 35 / build-tools 35）。Windows 下 `tools/build-apk.sh` 会优先使用 `F:/小游戏/.tools/` 下的 JDK 与 SDK，也可用 `JAVA_HOME` / `ANDROID_HOME` 指向本机安装位置。

```bash
npm ci

# 网页端回归测试（需要本机 Chrome；SHOT=1 时同时把页面截图输出到 .shots/）
npm run test:web
SHOT=1 npm run test:web

# 同步前端到 Android 工程并构建签名 Release APK（输出 dist/yunyu-signin.apk）
bash tools/build-apk.sh
```

签名信息按优先级读取环境变量（`SIGNIN_STORE_FILE` / `SIGNIN_STORE_PASSWORD` / `SIGNIN_KEY_ALIAS` / `SIGNIN_KEY_PASSWORD`）或本机仓库根目录 `.tools/signing.env`（不入库）。签名证书 SHA-256：

```
72cfa715596347eceda74b7e6caefedee737d15afe7682ba795275cfb8c200d5
```

其他脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run sync` | `npx cap sync android` |
| `npm run bump -- 2.12.1 --notes-file releases/notes/2.12.1.md` | 同步 `package.json`、`android/app/build.gradle`、`web/updater.config.js` 版本号 |
| `npm run publish:mchub -- --apk dist/yunyu-signin-<ver>.apk` | 上架/更新到本地云屿软件中心（要求 APK 与 `version.json` 同 SHA-256） |
| `npm run verify:release -- --apk dist/yunyu-signin-<ver>.apk --cert <sha256>` | 校验 CI 产物、版本清单、MCHub 上架与签名指纹一致 |

---

## 发布流程

1. 写 `releases/notes/<新版本>.md`，执行 `node tools/bump-version.mjs <新版本> --notes-file releases/notes/<新版本>.md`（versionCode 自动 +1）。
2. `bash tools/build-apk.sh` 本地编译验证，`npm run test:web` 全量回归通过。
3. 提交并打 tag 推送：`git add -A && git commit -m "..." && git tag v<新版本>`，推 `main` 与 tag。
4. GitHub Actions 读取 Secrets 中的签名 keystore，自动构建并发布 Release（`yunyu-signin-<版本>.apk` + `version.json`），同时把 `releases/version.json` 回写 `main`。
5. 拉回 `main` 并下载 CI 构建的 APK 到 `dist/`，执行 `npm run publish:mchub -- --apk dist/yunyu-signin-<版本>.apk`（成功后自动 purge jsDelivr 版本清单缓存）。
6. 运行 `verify:release` 确认 GitHub Release、版本清单、MCHub 与本地 APK 的 SHA-256 和签名证书完全一致。

---

## 数据与隐私

- 所有班级、学生、签到、课堂表现、OJ 快照数据都保存在本机 IndexedDB；无后台服务器，不上传任何数据。
- OJ 账号密码经 Android Keystore AES-GCM 加密仅存本机，不写进 WebView `localStorage`、不写进 APK、不参与任何备份或导出；只用于登录页回填，不自动提交登录，验证码与 Cerberus 验证仍由老师人工完成；Cookie 凭证与加密密码可随账号删除一并清除。
- OJ 数据仅只读抓取；软件内修改学生姓名只影响本机副本，不回写网站。
- 联系方式默认脱敏显示，导出时可选择是否脱敏。

## 已知限制

- OJ 相关功能（登录、拉取班级/作业/完成情况）只在 APK 内可用；浏览器打开网页版仅用于查看已有本机数据与界面调试。
- 网站域名变化时需在「设置 → 高级：站点与链接模板」中更新基址；OJ 页面结构变化时需同步调整 `web/js/oj-parser.js`。
- 应用内安装依赖系统「允许安装未知应用」权限；部分厂商系统还可能要求关闭安全拦截或允许自安装。
- 单机数据不自动同步，换机或清理数据前请先导出 `.yunyusignin` 备份。
