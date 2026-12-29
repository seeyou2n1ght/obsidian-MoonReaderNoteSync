# 更新记录 / Changelog

## 0.8.0

### WebDAV 连接

- 新建连接时，直接粘贴静读天下里配置的 WebDAV 地址。插件默认从 `Apps/Books/.Moon+/Cache/` 读取高亮和批注。粘贴完整目录地址也不会重复添加这段路径。
- 备份在其他目录时，展开「高级设置」修改「笔记相对路径」。留空可直接读取上方地址。升级后已有连接继续使用原目录和缓存。

**已安装误发版本 0.20.0 的用户**可能收不到更新提示。请退出 Obsidian，用本页的 `main.js`、`manifest.json` 和 `styles.css` 覆盖笔记库中 `.obsidian/plugins/obsidian-moonreader-sync/` 下的同名文件，保留 `data.json` 和缓存，然后重启。

### WebDAV setup

- For a new connection, paste the WebDAV URL you use in Moon+ Reader. The plugin reads highlights and annotations from `Apps/Books/.Moon+/Cache/` by default. Pasting the full folder URL also works without repeating the path.
- If your backups are elsewhere, open **Advanced** and edit **Relative notes path**. Leave it blank to use the URL directly. Existing connections keep their folders and cached books.

**If you installed the misnumbered 0.20.0 release**, Obsidian may skip this update. Quit Obsidian and replace only `main.js`, `manifest.json` and `styles.css` in your vault's `.obsidian/plugins/obsidian-moonreader-sync/` folder with the files from this release. Keep `data.json` and the cache, then restart Obsidian.

## 0.7.1

### 版本号更正

0.20.0 的版本号误发。0.7.1 包含该版的全部改动和以下修复。使用 0.6.0 或更早版本的用户可以直接更新。

**已安装 0.20.0 的用户**可能收不到更新提示。请退出 Obsidian，将 [0.7.1 发布页](https://github.com/seeyou2n1ght/obsidian-MoonReaderNoteSync/releases/tag/0.7.1) 的 `main.js`、`manifest.json` 和 `styles.css` 覆盖到笔记库的 `.obsidian/plugins/obsidian-moonreader-sync/`，保留 `data.json` 和缓存文件。重启后在社区插件中确认版本为 0.7.1。

### 修复

- 预览、确认和写入通知统一按模板生成的非空条目计数。未知字段或条件块错误会阻止保存和导入。
- 更改模板或排序后需重新确认替换。目标笔记移动、改名或删除后会停止写入。按书名新建笔记后切换书籍，写入前会提示核对目标。
- 在光标处插入引用块时，补足与前后正文之间的换行。刷新书库期间，导入栏会提示当前使用本地缓存。

### Version correction

0.20.0 was published with the wrong version number. 0.7.1 includes all its changes and the fixes below. You can update directly from 0.6.0 or earlier.

**If you installed 0.20.0**, Obsidian may skip the lower version number. Quit Obsidian and copy `main.js`, `manifest.json` and `styles.css` from the [0.7.1 release](https://github.com/seeyou2n1ght/obsidian-MoonReaderNoteSync/releases/tag/0.7.1) into your vault's `.obsidian/plugins/obsidian-moonreader-sync/` folder. Replace only those files and keep `data.json` and the cache. Restart Obsidian and check that Community plugins shows 0.7.1.

### Fixes

- Preview, confirmation and import notices count only nonblank template results. Unknown fields and invalid conditional blocks prevent saving or importing.
- Changing the template or sort order cancels pending replacement. Imports stop if the destination moves, is renamed or is deleted. Switching books after creating a note named for a book prompts you to check the destination.
- Inserting a blockquote at the cursor keeps surrounding text outside the quote. During a refresh, the import panel tells you when it uses cached notes.

## 0.20.0

> 此版本号误发，已由 0.7.1 取代。 / Published with an incorrect version number and superseded by 0.7.1.

### 主要更新

- 默认导入整本书。书中同时有纯高亮和个人批注时，可选「仅含批注」，保留对应高亮。预览、确认和写入使用相同范围，切换书籍恢复「全部」。
- 书单显示备份日期和笔记条数，优化大书库打开与搜索。按 Ctrl/Cmd+F 搜索，Esc 清空关键词。窄窗口选书时，Ctrl/Cmd+Enter 先进入预览。
- 读取 WebDAV 目录或下载时可取消刷新，保留缓存和上次检查时间。已发出的请求可能继续，迟到结果会被忽略。开始保存缓存后不可取消。修复部分 WebDAV 错误响应被当作空目录的问题。
- 新建目标笔记期间暂停导入。替换正文前会核对目标路径和内容，若笔记已变化则停止替换，需重新确认。
- 改善长书模板渲染性能。保存默认模板时可继续编辑，后续修改会保留为未保存的草稿。

### Highlights

- Books with both plain highlights and personal notes now offer **Annotated**. It keeps each personal note with its highlight. Preview, confirmation and import use the same scope. Switching books restores **All**.
- The book list shows backup dates and note counts. Large libraries open and filter faster. Use Ctrl/Cmd+F to search and Esc to clear the query. In the narrow book list, Ctrl/Cmd+Enter opens the preview first.
- Cancel a WebDAV refresh during listing or download without changing the cache or last check time. Outstanding requests may finish, but late results are ignored. Cancellation stops once saving begins. Fixed a case where WebDAV errors could be mistaken for an empty folder.
- Imports pause while a destination note is being created. If the destination path or contents change before replacement, the plugin stops and requires a fresh confirmation.
- Improved template rendering for long books. Edits made while saving the default template remain visible as unsaved changes.

## 0.6.0

### Highlights / 主要更新

- **Preview & Library UI / 预览与书库体验**
  - Replaced the floating sticky header with a fixed reading-pane toolbar and independent scrollable preview body, and stabilized the modal height so expanding from the first 3 notes to all notes no longer jumps. / 预览区改为固定顶栏与独立滚动正文区，固定弹窗高度，彻底消除展开全部时的跳动与标题栏漂浮感。
  - Added an inline preview status indicator, a bottom "Show all notes" prompt below the first 3 notes, unified text buttons in the top bar, toned down secondary accent colors, and separated the template editor into a card with `Hide template` toggle state, modified indicator, local status feedback, `Reset to default`, and a `{#note}` quick-insert button. / 优化顶栏与模板区层次，统一文字按钮样式，底部新增顺手展开提示、模板未保存标识、恢复默认与 `{#note}` 快捷按钮。
  - Settings page: WebDAV URL now spans full width, removed the stray top border above Username in Obsidian 1.15, and removed the duplicated prefix in the collapsed connection summary. / 修复设置页长 URL 截断、`Username` 上方多余分割线及折叠标题重复前缀。
- **Templates, Rendering & Sorting / 模板渲染与排序**
  - Automatically separate adjacent notes with a blank line (`\n\n`) when a rendered entry lacks a trailing newline, fixing Markdown blockquotes (`>`) merging into the previous note. / 多条笔记拼接时缺尾换行自动补 `\n\n`，修复引用块与上一段批注粘连导致渲染失败。
  - Added `{#field}...{/field}` conditional blocks (adopted in the default template to omit empty note lines) and Moon+ Reader `<BR>` line-break decoding (preserving `>` prefixes inside blockquotes and `<br>` inside inline HTML tags). / 支持 `{#field}...{/field}` 条件块与静读天下 `<BR>` 换行还原（自动适配引用续行与内联 HTML）。
  - Preserved `offset` from `.an` records so chapter sorting orders notes accurately by reading position within each chapter (with graceful fallback for legacy cache). / 保留 `.an` 中的 `offset`，按章节排序时同章内按真实阅读位置排列。
- **Import Flow, Sync & Reliability / 导入、同步与稳定性**
  - Added direct new-note creation from the target note picker (defaulting to the selected book title, with filename sanitization and Windows reserved-name protection). / 目标笔记选择器支持直接新建笔记（默认建议书名，内置非法字符与 Windows 保留名保护）。
  - Improved keyboard & popover handling (`Esc` and outside click close the server details popover; `Ctrl/Cmd+Enter` is ignored while typing in the template editor; `Switch book` is disabled during writes) and synchronized default template saves from Settings to an open library. / 完善 `Esc`/点击外部关闭详情浮层、模板编辑区防误触导入、写入期间禁用切书按钮及设置页保存模板实时同步。
  - Upgraded WebDAV annotation downloads to bounded concurrency (4), propagated `AbortController` on unload/connection change, fixed percent-encoded Chinese book names in failure reports, suppressed late rejected `requestUrl` promises, and included HTTP status codes and parse line diagnostics. / 同步升级为有限并发下载并传导取消信号，修复失败列表中文书名解码与迟到 Promise 拒绝，补充 HTTP 状态码和解析行号诊断。
- **Engineering & Release / 工程与发版**
  - Extracted `ConnectionSection`, modernized `tsconfig`/`esbuild` to `ES2022`, added `eslint` + `eslint-plugin-obsidianmd`, split integration tests by domain, added real Markdown (`marked`) and headless Chrome CSS layout smoke tests, and extracted single-version release notes via `scripts/release-notes.mjs`. / 拆分连接表单模块，升级至 `ES2022`，接入 `eslint-plugin-obsidianmd`、真实 Markdown 与无头浏览器布局冒烟测试，发布流程仅提取当版更新说明。

## 0.5.1

- 修复排序偏好回调的返回类型告警，以及读取缓存检查时间时的类型安全告警。

## 0.5.0

- 支持默认书籍排序、笔记排序、前三条及完整预览；写入使用当前预览对应的完整顺序。
- 首次打开书库先展示缓存并后台检查。连接栏显示服务器、检查进度、更新、移除和逐本失败原因。
- 导入底栏可直接选择目标路径和写入方式；窄窗支持折叠选书，替换和重复导入使用独立确认栏。
- 已配置连接在设置中默认折叠，书库搜索和选中状态更清晰。
- 后台移除所选书籍时要求重新选择，修复空 YAML 属性区替换；减少进度通知、书单重建和无变化时的缓存写入。

## 0.4.2

- 刷新时的目录读取和批注下载均设为 30 秒请求超时，失败后可重试，迟到响应不会覆盖新缓存。
- 原编辑视图关闭后拒绝光标导入，可显式改为文末追加。
- 旧版默认替换设置在加载时归一化为光标插入，移除无调用的凭据状态方法。

## 0.4.1

- 修正社区审核指出的 DOM helper 与定时器调用，改善弹出窗口兼容性，并增加对应回归检查。
- 精简中英文使用说明，补充插件市场和手动下载安装方式，移除旧版升级、开发验证及发布流程。

## 0.4.0

- 重新设计设置页，整合 WebDAV 地址、账号和凭据，分别反馈连接、书库、导入方式和模板的保存结果。
- 支持自定义 Keychain 名称，明确区分已有条目与新建条目，统一验证和保存入口，关闭设置时清除草稿。
- 修复已有缓存无法替换的问题；写入失败可回滚，中断后可恢复。
- 连接检查支持取消及 30 秒超时；取消尚未提交的保存，已开始的提交会完成缓存切换，迟到响应不干扰新操作。
- 修复唯一 Keychain 无法重新选择、偏好保存反馈错位、导入期间书库更新未显示和重复导入记录归属错误。

## 0.3.2

- 设置接入 Obsidian 全局搜索，缓存改用库内文件接口。
- 最低 Obsidian 版本提高到 1.13.0，提供中英文说明。

## 0.3.1

- 恢复社区目录登记的插件 ID `obsidian-moonreader-sync`，修正配置校验和宿主 API 使用问题。
- 发布仅包含三个插件文件，并提供构建来源证明。

## 0.3.0

- 增加书籍展示数量、书名和备份时间排序，保留搜索及当前选书。
- 精简书库与导入目标展示，补充英文使用说明。

## 0.2.0

- 将选书、预览和导入合并为同一面板，支持键盘操作、窄窗口和模板编辑。
- 增加连接测试，密码改用 Obsidian Keychain，最低版本为桌面版 1.11.5。
- 替换正文和同一会话内重复导入均需确认；异常备份或刷新失败时保留缓存。
