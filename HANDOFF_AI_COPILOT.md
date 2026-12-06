# 航司企划 · AI 运营副驾（未完成的收尾清单）

> 交接报告。写给接手这个任务的 AI。
> 项目路径：`D:\exam\模拟航空`（游戏本体在 `航司企划/`）
> 写报告时状态：**代码已写完但未接线、未测试、未提交**

---

## 0. 一句话现状

用户要求「加一个 AI 辅助功能（纯前端）：填 API 地址 + 密钥，自动拉模型列表，选模型，
然后通过对话让 AI 用工具管理整个航司（除驾驶飞机外的一切）。OpenAI 兼容接口即可」。

我读完了整个项目（约 2.5 万行，纯前端单页游戏，全局对象 `State / Company / Research /
Capital / Pass / AcMarket / Accident / UI / App`），**写完了核心文件**，但用户中途叫停：

- `js/ui/ai_v5.0.2.js` 已创建（约 900 行）：配置、拉模型、OpenAI 兼容调用、
  工具定义（30+ 个）、工具实现、审批弹窗、右侧对话面板 UI —— **全部写成功，`node --check` 通过**
- **没有做的事**：CSS、index.html 接线、顶栏/菜单入口、`App.setSpeed` 暴露、浏览器实测
- 最后一次 Edit 是给工具加「收购航司」（`acquire_airline`），**已完成**
- 没有 git 仓库、没有提交

---

## 1. 已完成：`js/ui/ai_v5.0.2.js`

### 1.1 结构

IIFE，导出 `window.AI`：

| 导出 | 作用 |
|---|---|
| `AI.cfg()` / `AI.saveCfg(patch)` | 读写 localStorage 键 `ap_ai_cfg`（字段：base/key/model/models/temp/maxRounds/autoApprove） |
| `AI.endpoints(base)` | 把玩家各种填法统一成 `{root, chat, models}`，兼容 `/v1`、`/v1/chat/completions`、结尾斜杠 |
| `AI.listModels()` | GET `<base>/models`，过滤 embedding/rerank/tts 等，返回 id 数组；404 时抛 `err.soft=true` |
| `AI.testConnection()` | 发一条 `max_tokens:8` 的 ping |
| `AI.TOOLS` | OpenAI `tools` 数组（function schema），30+ 个 |
| `AI.IMPL` | 工具实现映射表 |
| `AI.runTool(name,args)` | 直接调 `IMPL`，同步返回，异常包成 `{error}` |
| `AI.send(text)` | 一轮对话 + 工具循环（最多 `maxRounds` 轮，默认 8），返回 Promise |
| `AI.messages()` / `AI.clear()` | 对话上下文 / 清空 |
| `AI.openPanel/closePanel/togglePanel/openSettings/mount` | UI |

### 1.2 API 调用细节（这些是刻意设计的，别简化掉）

- **非流式** `POST /chat/completions`，`stream:false`。理由：工具调用循环用非流式最稳，
  部分国产网关的 SSE 会漏 `tool_calls` 增量。**用户要求「流式」时再加。**
- 请求体带 `tools`、`tool_choice:'auto'`、`temperature`。
- 历史消息里 assistant 的 `tool_calls` **原样回填**，tool 消息带 `tool_call_id`，
  这是 OpenAI 工具协议的硬要求。
- 错误用 `errText(status, body)` 翻译：401/403/404/429/5xx 各自给中文提示 + 网关原话。
- 超时用 `AbortController`，默认 120s。
- 上下文用 `messages.slice(-40)` 落盘，防止无限增长。

### 1.3 工具清单（已实现，全部走游戏自己的业务函数）

**只读（直接执行，不弹窗）**
`get_overview`、`list_fleet`、`list_routes`、`search_airports`、`list_aircraft_types`、
`preview_route`、`list_bases`、`list_research`、`list_companies`、`list_services`、
`get_finance`、`list_auctions`、`list_company_offers`

**写操作（默认逐条弹窗确认）**
`lease_aircraft`、`buy_aircraft`、`buyout_aircraft`、`sell_aircraft`、`maintain_aircraft`、
`maintain_all`、`move_aircraft`、`convert_to_cargo`、`open_route`、`close_route`、
`assign_aircraft`、`unassign_aircraft`、`set_route_price`、`set_route_service`、`buy_slot`、
`upgrade_service`、`upgrade_safety_training`、`start_research`、`build_lab`、`upgrade_lab`、
`set_auto_maint`、`create_subsidiary`、`set_active_company`、`take_loan`、`repay_loan`、
`claim_pass_rewards`、`buy_aircraft_auction`、`acquire_airline`、`rename_airline`、`set_speed`

对应关系（改写实现前先看这些真实签名）：

| 工具 | 调用的真实 API |
|---|---|
| `open_route` | `State.openRoute(from,to,{price,svc,kind,via,op})` → `State.pickAcForRoute(route)` → `State.assign(uid,id)` |
| `preview_route` | `State.routePreview(from,to,price,svc,kind,op,via,refType)` |
| `buy/lease_aircraft` | `State.buyAircraft/leaseAircraft(typeId,op)` |
| `buy_slot` | `State.buySlot(code,op)`（同时会设基地） |
| `start_research` / lab | `Research.start(id)` / `Research.build(op,code)` / `Research.upgrade(op,code)` |
| `upgrade_safety_training` | `Accident.upgradeTrain()` |
| `claim_pass_rewards` | `Pass.claimAll('free'|'p'|'s')` |
| `buy_aircraft_auction` | `AcMarket.buyNow/bid(listingId)` |
| `acquire_airline` | `offer_id` 以 `cap:` 开头 → `Capital.buyNow(id)`；否则 `Company.acquire(id)` |
| `take_loan` / `repay_loan` | `State.takeLoan(amount,term)` / `State.repayLoan(id)` |

### 1.4 审批机制

- `needApproval(name)`：写操作且未开 `autoApprove` 时返回 true。
- `approve()` 用 `UI.modal` 自建弹窗（**不是** `UI.confirm`，因为 `UI.confirm` 只能拿到
  确定回调，拿不到取消回调，Promise 会永远挂着）。带 250ms 轮询 `#modal-root`，
  玩家点 × 或点遮罩关窗时自动 resolve(false)，避免对话卡死。
- 用户拒绝后工具返回 `{ok:false,declined:true}`，模型能读懂。

### 1.5 面板 UI（DOM 已写，样式未写）

- `<aside id="ai-panel" class="ai-panel hidden">` 插在 `#screen-game` 末尾。
- 头部：状态点 `#ai-dot`、模型名 `#ai-model-tag`、设置/清空/收起按钮。
- `#ai-cfg`：设置区（URL、Key、获取模型、模型下拉、手动填 model id、自动批准开关、测试连接、保存）。
- `#ai-msgs`：消息区（user/ai/tool/note/error 五种气泡，`miniMd()` 极简 markdown：
  先转义再替换 `**粗体**`、反引号代码、``` 代码块、`- ` 列表）。
- `#ai-text` textarea + 发送按钮，Enter 发送、Shift+Enter 换行。
- 空态有 4 个 `data-ai-q` 快捷指令 chip（全面体检 / 处理亏损线 / 开拓新航线 / 检修机队）。
- Ctrl+J 切换面板。
- `body.ai-open` class 已加，供 CSS 用。

### 1.6 系统提示词

`CONFIG_PROMPT`（文件里叫这个名字）已写好中文人设与 7 条工作规则：
先读后改、开线先试算、现金安全线、失败不重试同样参数、多步工具链、简洁给数字、不编数据。
**如果要改行为，先改这里。**

---

## 2. 你必须做的事（按顺序）

### 2.1 `App.setSpeed` 暴露（**必须**，否则 `set_speed` 工具直接抛 TypeError）

`js/app_v5.0.2.js` 里 `speed` 是 IIFE 私有变量，只在顶栏按钮和快捷键里改。
在文件里加：

```js
App.setSpeed=function(v){
  speed=U.clamp(+v||0,0,8);
  if([0,1,2,4,8].indexOf(speed)<0) speed=1;
  document.querySelectorAll('#speed-ctl button').forEach(function(b){
    b.classList.toggle('on',+b.dataset.sp===speed);
  });
  if(G()) G().settings.speed=speed;
};
```

位置：`App.switchView` 附近（约 1044 行前）。`U.clamp` 会给出 3 这种非法值，
所以第二行再兜一层。

### 2.2 `index.html` 接线

在最后一行 `js/app_v5.0.2.js` **之后**加：

```html
<script src="js/ui/ai_v5.0.2.js"></script>
```

必须放在 `app` 之后：`App.mount()` 里要用 `State.on`，而且 `AI.mount()` 由 `App` 在
`enterGame()` 之后调用更安全（见下）。

顶栏加一个入口按钮（`#btn-ai`），位置建议在 `#btn-theme` 左边：

```html
<button class="icon-btn" id="btn-ai" title="AI 运营副驾（Ctrl+J）"><span>AI</span></button>
```

`app_v5.0.2.js` 的 `boot()` 里给 `onClick` 加两个 case：

```js
case 'ai': AI.togglePanel(); break;
case 'ai-settings': AI.openSettings(); break;
```

（`onClick` 是 `document.addEventListener('click',onClick)`，靠 `closest('[data-act]')` 分发，
所以按钮写 `data-act="ai"` 而不是 `id` 也行。但 `#btn-ai` 目前没有绑 onclick，
**最省事的做法是直接在 `boot()` 里 `$('#btn-ai').onclick=function(){AI.togglePanel();};`**）

另外要在 `enterGame()`（或 `boot()` 的 `DOMContentLoaded` 分支）里调一次 `AI.mount()`。
`AI.mount()` 已经会 `restore()` 历史 + 建面板 + 订阅 `State.on`。
**注意：`AI.mount()` 在 `#screen-game` 还不存在时不会报错，但会提前创建面板，
无害；更稳妥是进游戏后再 mount。**

菜单弹窗（`openMenu()`，约 2396 行）里也加一个按钮：
`<button class="btn btn-sm" data-act="ai-settings">AI 运营副驾设置</button>`

### 2.3 CSS（**完全没写**）

在 `css/app_v5.0.2.css` 末尾追加一块。需要覆盖的类：

`#ai-panel`（固定右侧抽屉，宽 380px，`inset:var(--top-h) 0 0 auto`，z-index 介于 rail 和 modal 之间，比如 150）
`.ai-hd`、`.ai-dot`(`.on` 绿点)、`.ai-model-tag`、`.ai-x`、`.ai-cfg`、`.ai-cfg-inner`、
`.ai-field`、`.ai-field-row`、`.ai-model-n`、`.ai-cfg-foot`、`.ai-check`、`.ai-priv`、
`.ai-msgs`、`.ai-empty`、`.ai-chips`、`.ai-chip`、`.ai-msg`（`.ai-me` `.ai-bot` `.ai-tool` `.ai-tool.bad` `.ai-note` `.ai-err`）、
`.ai-bubble`、`.md`、`.ai-code`、`.ai-tool-line`、`.ai-tool-ic`、`.ai-tool-r`、
`.ai-status`（`.show`）、`.ai-input`、`.ai-send`、`.ai-approve`、`.ai-approve-desc`、`.ai-approve-args`、
`body.ai-open`（缩窄 `.stage` 或让面板浮在上面）

设计要求：
- 沿用文件里的设计变量（`--paper` `--ink` `--line` `--navy` `--gold` …），浅色 + `body.dark` 两套
- 手机（`@media (max-width:760px)`）：面板改成全屏覆盖，`inset:0`，底部给 rail 留高
- 深色模式在 `body.dark #ai-panel{...}` 里单独覆盖背景（现有代码习惯是统一写 `body.dark .xxx`）
- `.ai-input textarea` 高度由 `autoGrow()` 控制，CSS 里给 `resize:none;max-height:120px`
- 面板出现时不要挡住 `#toasts`（toasts 是 `right:18px;bottom:18px;z-index:400`，
  面板 z-index 低于 400 即可，或者 `body.ai-open #toasts{right:400px}`）

### 2.4 必须实测的点（用户说「不用测试了」，但你接手后**至少要跑一遍**）

用 `启动游戏.bat`（8767 端口）或 `.claude/launch.json` 里的 `airlines-local`（8791）。
浏览器面板：`preview_start` → 读存档 → 按顶栏 AI 按钮。

1. **语法/加载**：控制台无报错，`window.AI` 存在。
2. **拉模型**：填一个真实 OpenAI 兼容端点（321 中转/DeepSeek/官方都行），点「获取模型」，
   下拉里出现模型 id。
3. **单轮问答**：问「现在现金多少」，不调工具也应能答；调 `get_overview` 应返回真实数字。
4. **工具链路**：问「列出机队不安排的飞机」，看 `list_fleet` 的 `ai-tool` 行是否出现、`ok` 是否绿。
5. **写操作审批**：问「把票价调到 1.1」，应弹审批窗；点「拒绝」后模型应收到 declined；
   点 × 关窗**不能卡死**（这是 250ms 轮询兜的）。
6. **真写**：点「允许」，检查 `State` 里 `route.price` 确实变成 1.1；现金变化符合。
7. **开线**：让 AI 开一条真实航线，验证 `App.switchView('routes')` 没有把它切到奇怪状态、
   `UI.setRouteKind` 是否被漏掉（`openRouteNow` 里有这一步，AI 的 `open_route` **没做**，
   如果开的是货运线，航线页可能还停在客运 tab）。
8. **清空/刷新**：`AI.clear()` 后界面清空；刷新页面后历史仍在（`ap_ai_hist`）。
9. **深色模式**：`#btn-theme` 切一次，面板配色是否可读。
10. **手机宽度**：`preview_resize` mobile 375×812，面板应全屏、输入框可点。

---

## 3. 已知的坑 / 半成品

1. **`App.setSpeed` 不存在** —— `set_speed` 工具会崩（见 2.1）。这是唯一「必崩」的点。
2. **`open_route` 没调 `UI.setRouteKind`** —— 开货运线后航线页 tab 可能不同步，
   建议在 `open_route` 成功后补：
   ```js
   if(window.UI&&UI.setRouteKind) UI.setRouteKind(opt.kind);
   ```
   （`openRouteNow` 在 `app_v5.0.2.js` 约 2270 行有现成写法，照抄。）
3. **`list_company_offers` 的 `cap:` 前缀分流** —— 我假设 `Capital.listings()` 的 `l.id`
   可以直接喂 `Capital.buyNow(id)`。已在实现里 `slice(4)`，**没实测**。
4. **`search_airports` 无参数时返回各公司基地** —— 用的是 `g.bases` + `subs[].bases`，
   如果 `bases` 里有脏代码会返回空对象，`apBrief` 里有 null 保护，但显示会难看。
5. **工具结果截断到 6000 字符** —— `list_fleet` 在大后期（100+ 架）会被截，
   模型可能只看到前几十架。可以改成「先返回摘要 + 分页参数」，但没做。
6. **`maxRounds` 8 轮** —— 复杂任务（「全面重组网络」）可能 8 轮不够，
   超限时会 push 一条 note 让玩家说「继续」。**没做真正的续跑机制**。
7. **没有流式输出** —— 长回答要等很久，UI 只有一个 `#ai-status` 文字。
   如果要做，建议：`stream:true` 时按 SSE 解析 `delta.content` 和 `delta.tool_calls`（后者按
   `index` 拼 arguments 字符串），拼完再走同一个工具循环。
8. **`AI.TOOLS` 里的 `description` 是中文长文本** —— 对国产模型友好，对某些只看英文的模型
   （Anthropic 官方 API 通道、部分海外网关）可能不识别。可以考虑做中英双语。
9. **没有「取消生成本次请求」按钮** —— `busy=true` 期间无法中断，只能等 120s 超时。
   可以加 `AbortController` 实例挂在 `AI` 上，点停止时 abort。
10. **`miniMd()` 只转义了一次** —— `` ``` `` 代码块里的内容没有再二次处理，
    如果模型输出 `</pre>` 会被转义成 `&lt;/pre&gt;`，安全，但代码块里显示会怪。
11. **密钥存在 localStorage 明文** —— 面板里已写免责说明。如果要更安全，
    可改成 `sessionStorage`（但刷新后要重填）。
12. **没有「AI 生成的经营日志」** —— AI 做的操作会进 `G.log`（因为业务函数内部 `log()`），
    但不会额外标注「由 AI 执行」。可以考虑在 `runTool` 成功后 `State.log(...,'ai')`。
13. **`maintain_all` 的返回值字段** —— 我映射了 `n/queued/cost/short`，
    但真实返回还有 `recalled/lost/pax/skipped/need/cash`，没全透传。
14. **`convert_to_cargo` 需要研究** —— 实现里没提前判 `Research.has('paint')`，
    靠 `State.convertCargo` 内部拒绝，报错文案已经是玩家能懂的。
15. **`rename_airline` 没校验代码唯一性** —— 游戏本身也没做（`UI.openRename` 同样不校验），
    保持一致即可。

---

## 4. 项目约定（接手前必读）

- **全局模块**：每个 `js/**/*.js` 是一个 IIFE，末尾 `window.Xxx=...`。
  加载顺序在 `index.html` 末尾按依赖排；`state` 在 `company/acmarket/...` 之前。
- **不要复制业务逻辑**：所有经营规则都在 `State / Company / Research / Capital / Pass / Acmarket / Accident` 里。
  AI 工具必须**调这些函数**，否则数值会和玩家手动操作对不上。
- **`State.emit(type)`** 触发 UI 重绘；`cash/fleet/routes` 会自动 `Save.touchSave()`。
  AI 写完数据后要 `UI.renderAll()`（`set_active_company` / `acquire_airline` 里已做），
  否则玩家看到的是旧界面。
- **`UI.modal / UI.confirm / UI.toast`** 是统一弹层，样式类在 CSS 里；自定义弹窗要用
  `.btn` `.modal-ft` 这些类才能和整体一致。
- **金额格式化统一用 `U.money()`**，机场显示用 `U.apLabel()`，日期用 `U.dateFull()`。
- **版本号**：`window.GAME_VER` 在 `js/data/changelog_v5.0.2.js` 顶部，
  加功能后应改成 `5.1.0` 并在 `window.CHANGELOG` 数组最前面插一条。
  文件名都是 `_v5.0.2.js`，**不要改名**（`index.html` 全量引用它们）；
  如果一定要改，得同步改 `index.html` 的 30 行脚本路径。
- **不要提交**：`D:\exam\模拟航空` 目前**不是 git 仓库**。如果要建仓库，
  记得 `.gitignore` 掉 `.claude/` 里的本地配置、以及任何带密钥的测试文件。

---

## 5. 用户偏好（从这段对话里能确认的）

- 中文交流，代码注释也写中文（他整个项目都是中文注释，且写得非常密）
- 不要过度解释，直接干活
- **讨厌等待**（中途发过「现在到哪一步了，怎么这么久」），所以少读多写，
  读代码时要并行、要精准；别为了「确认」反复 grep 同一样东西
- 说过「不用测试了」——但这是在他叫停整个任务时说的，**不代表新任务可以不做测试**；
  建议接手后仍按 2.4 跑一遍，至少跑 1/2/5/6/7 这 5 条
- 他会自己填 API Key，不要在代码里读写任何真实密钥、也不要把密钥写进报告/仓库

---

## 6. 快速上手清单

```
[ ] 1. 加 App.setSpeed（2.1）
[ ] 2. index.html 加 <script> + #btn-ai（2.2）
[ ] 3. app 里绑 #btn-ai.onclick 和 AI.mount()（2.2）
[ ] 4. openMenu 加 AI 设置入口（2.2）
[ ] 5. 写 CSS（2.3）
[ ] 6. 跑 2.4 的 10 条实测，重点 5/6/7
[ ] 7. 修 open_route 的 setRouteKind（3.2）
[ ] 8. 改版本号 + changelog
[ ] 9. （可选）流式输出、停止按钮、工具结果分页
```
