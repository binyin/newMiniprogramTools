# 分享功能设计（转发给朋友 + 分享到朋友圈）

日期：2026-11-19
状态：待实施

---

## 1. 意图与背景

### 为什么做

这是一个给**小微商户**用的成本核算小程序。用户群是卖菜的、卖包子的个体户，客单价低、利润薄，靠的是"算清楚单品成本、别亏本卖"。这类工具天然依赖口碑传播——店主之间互相推荐是主要获客方式。

但目前小程序**没有任何分享能力**：

- 页面没有定义 `onShareAppMessage`，微信右上角「···」菜单里**没有「转发给朋友」这一项**，用户根本无法把工具分享出去。
- 更关键的是：即使能分享，当前 `app.js` 的启动流程是**无条件 `wx.reLaunch` 到「选择操作文档」页**。任何人从任何入口打开小程序，第一屏都是一个"选择要编辑哪个历史文档"的弹层。这对老用户合理，但对**第一次接触的新访客**是糟糕的第一印象——他看到的是一屏历史账本，而不是这个工具能帮他干什么。

同时，小微商户的传播路径不止微信好友：他们同样活跃在**微信朋友圈**（卖菜的摊位、包子铺的微信群和朋友圈是他们的主战场）。朋友圈引流成本低、覆盖广。

### 目标

1. 让用户能把小程序分享出去：微信右上角菜单支持「转发给朋友」，并且支持「分享到朋友圈」。
2. 分享出来的落地页要**直接可用**：新访客点开就能看到一个已经填好默认数据的文档（默认产品、默认固定开支），立刻能体验到"这个工具在帮我算什么"，而不是先面对一屏"请选择文档"。
3. **分享不携带任何参数**：不传 query、不传自定义业务标识。分享出去的只是一个"入口"，不含分享者的任何数据。

### 非目标（Anti-goals）

- **不传递数据**。不做"分享时把当前文档一起带过去"。技术上这是死路：朋友圈打开走「单页模式」，微信官方明确「本地存储与小程序普通模式不共用」，分享者的数据到不了对方设备上。任何"把数据带过去"的设计在朋友圈场景下都必然失败。本方案的核心是——**让对方在自己设备上生成默认文档**，而不是搬运数据。
- **不做单页模式只读降级**。朋友圈单页模式下，页面里的编辑类交互会被微信禁用（点击弹 toast「请前往小程序使用完整服务」）。我们接受这个降级，只保证页面**能正常渲染、不白屏、内容可读**。这是本轮的明确取舍（用户已确认）。
- 不做分享计数、分享奖励等运营功能。
- 不改动现有「选择操作文档」页的使用流程和文案。

---

## 2. 约束

### 2.1 微信平台约束

| 约束 | 影响 |
|---|---|
| `onShareAppMessage` 未定义 ⇒ 右上角菜单无「转发给朋友」 | 必须在**每个可分享页面**定义该方法 |
| `onShareTimeline` 必须与 `onShareAppMessage` **同时存在**才生效 | 每个页面两个方法都要写 |
| 朋友圈分享**不支持自定义 path**，只能用 `query` | 朋友圈的落地页 = 分享时所在页。我们不传 query，所以落地页就是当前页 |
| 朋友圈打开走**单页模式**：不允许跳转到其他页面 | `app.js` 的 `wx.reLaunch` 在单页模式下是**非法跳页**，必须跳过 |
| 单页模式下 **tabBar 不渲染** | 朋友圈落地页没有底部 tab 栏，属于可接受的降级 |
| 单页模式下**本地存储与普通模式不共用** | 对方设备上的数据是空的（首次访问自动落盘默认种子）——这正好是我们要的"默认文档" |
| 单页模式场景值：`1154`（朋友圈内打开单页模式）、`1155`（单页模式打开小程序） | 用这两个值判定单页模式 |
| 场景值来源：`App.onLaunch(options)` / `App.onShow(options)` / `wx.getLaunchOptionsSync()` | 基础库 2.1.2+ |
| 分享标题上限 30 字 | 固定文案 24 字，安全 |

### 2.2 项目约束（来自 AGENTS.md）

- logic-layer 使用 TypeScript，**一个独立功能一个文件**，接口先行，先定契约。
- 每个 TS 文件头必须包含：核心职责、输入、输出、接口功能和参数描述。
- 禁止硬编码，优先用配置。分享文案、路径、场景值全部进 `APP_CONFIG`。
- 完善的错误处理和恢复机制；所有错误必须有日志，且日志含错误上下文。
- 测试只针对接口边界。
- UI 仅在 `patch_ui` 分支可修改——**当前就在 `patch_ui` 分支**，允许改。

### 2.3 现有架构事实

- `src/logic/*.ts` 是源码，`logic/*.js` 是 tsc 编译产物（页面 require 的是 `.js`）。**禁止手改 `logic/*.js`**，必须改 `src/logic/*.ts` 后重新编译。
- 构建：`npm run build:logic`；测试：`npm test`（= build:logic + `node tests/logic-contract.test.js`，204 项契约测试）。
- `storage.get()`：本地存储为空时**自动落盘默认种子数据**并返回它。默认种子 = 3 个产品（鲜肉大包 / 红糖馒头 / 醇香豆浆）+ 5 项固定开支（房租 / 人工 / 水费 / 电费 / 燃气油费），`history` 为空数组、`activeDocId` 未设置 ⇒ 状态即「新建（未归档）」的草稿文档。
- `domain.getSaleView()` 返回的 `docStatusText` 在无活动文档时显示 `APP_CONFIG.document.draftText`（`'当前文档：新建（未归档）'`）。

---

## 3. 设计

### 3.1 「默认文档」如何免费获得

这是整个方案最关键的一点，也是方案成立的前提。

新访客（无论是好友转发还是朋友圈单页模式）落在 `/pages/sale/sale` 时：

1. 页面读取数据走 `storage.get()`。
2. 对方设备上的存储是空的 ⇒ `storage.get()` **自动落盘默认种子**并返回。
3. 默认种子里 `activeDocId` 未设置、`history` 为空 ⇒ `findActiveDocument()` 返回 `null` ⇒ `docStatusText` = `'当前文档：新建（未归档）'`。
4. 页面上呈现：3 个产品的成本表 + 5 项固定开支 + 可拖动的销量滑块。

**结论：不需要写任何"创建默认文档"的代码。** 新访客天然看到一份带默认数据的可操作文档。这比"跳到文档页让用户点新建空白文档"好得多——少一次点击，且首屏就有内容。

设计上的推论：**分享的落地页必须是 `sale` 页**（盈利模拟），因为它是唯一能在首屏同时展示"产品成本 + 固定开支 + 利润"三个维度的页面，是这个工具价值的最强展示。

### 3.2 逻辑层：`src/logic/share.ts`（新增文件）

**文件头注释**（按 AGENTS.md 要求列出核心职责 / 输入 / 输出 / 依赖）。

**类型契约**：

```ts
/** 分享内容（对齐微信 onShareAppMessage / onShareTimeline 的返回结构） */
export interface ShareContent {
  /** 分享标题 */
  title: string;
  /** 落地页路径（仅转发给好友有效；朋友圈不支持） */
  path?: string;
  /** 分享图（本地路径或网络地址） */
  imageUrl?: string;
}
```

**坑：`imageUrl` 为空字符串时必须整个字段省略，不能传空串。** 微信对 `imageUrl: ''` 的处理不明确（可能报参数错误，也可能退化成异常的空封面）。因此配置里 `imageUrl` 留空时，返回的 `ShareContent` 对象**根本不该有 `imageUrl` 这个键**。实现上用条件展开：

```ts
const cfg = APP_CONFIG.share;
const content: ShareContent = { title: cfg.title };
const image = String(cfg.imageUrl || '').trim();
if (image) content.imageUrl = image;   // 有图才带上
return content;
```

同理，`path` 只在 `buildShareContent` 里给，`buildTimelineContent` **完全不带 `path` 键**（朋友圈不支持，传了无效且误导）。

**导出函数**：

| 函数 | 签名 | 职责 |
|---|---|---|
| `buildShareContent` | `() => ShareContent` | 构造**转发给好友**的分享内容：`{ title, path }` |
| `buildTimelineContent` | `() => ShareContent` | 构造**分享到朋友圈**的分享内容：`{ title, imageUrl }`，**不带 query** |
| `isSinglePageMode` | `(scene?: number) => boolean` | 判定场景值是否属于单页模式（1154 / 1155） |
| `resolveLaunchRoute` | `(options?: LaunchOptions) => LaunchRoute` | 根据启动参数决定落地路由（见 3.4） |

**关键设计点**：

- 朋友圈的 `ShareContent` **不含 `path` 字段**。因为朋友圈不支持自定义 path，传了也无效，留着反而误导。微信会自行使用当前页面路径。
- 好友转发的 `path` 取 `APP_CONFIG.ui.salePath`（已是 `'/pages/sale/sale'`），**不带任何 query 串**。
- `buildShareContent` / `buildTimelineContent` **不接收参数**。文案来自 `APP_CONFIG.share.title`，路径来自 `APP_CONFIG.ui.salePath`。这满足"无参数传递"的要求：分享出去的链接就是干净的页面路径。
- 所有函数内部 `try/catch`，出错时**返回安全的兜底值**（标题用配置兜底文案），并 `log.errorFrom` 记录上下文。分享失败绝不能导致页面崩溃。
- `isSinglePageMode(scene)` 接受可选 scene；不传时自行调 `wx.getLaunchOptionsSync()` 读取。读取失败（低版本基础库 / 非微信环境）⇒ 返回 `false`（宁可当作普通模式，也不要误判后跳过必要的路由）。

**不做的事**：`share.ts` **不依赖** `storage` / `domain`。它只负责"造内容"和"判场景"，不碰业务数据。这样它可以独立测试、独立演进。

### 3.3 配置层

**关键点：落地页路径已经有配置了，不要重复造。**

`APP_CONFIG.ui.salePath` 已存在，值就是 `'/pages/sale/sale'`（现有代码里 `documents.js`、`profit.js` 跳转到盈利模拟页都用它）。**转发给好友的 `path` 直接复用 `APP_CONFIG.ui.salePath`**，不新增 `share.friendPath`。这既满足"禁止硬编码"，也避免了两处配置漂移。

```ts
/** 分享相关 */
share: {
  /** 分享标题（转发给好友与朋友圈共用） */
  title: '小微商户成本核算工具，帮你算清单品成本和利润',
  /** 分享封面图（朋友圈为 1:1，转发给好友为 5:4）。留空则用微信自动截图 */
  imageUrl: '',
  /** 单页模式场景值：朋友圈内打开「单页模式」/ 「单页模式」打开小程序 */
  singlePageScenes: [1154, 1155]
}
```

`imageUrl` 留空：微信会截取页面当前画面作为封面，效果可接受，且避免引入二进制资源文件。若后续要定制封面，只需往配置里填本地图片路径，无需改代码。

**新增 `APP_CONFIG.app` 段**存放启动路由相关的路径，替代 `app.js` 里的模块级硬编码常量：

```ts
/** 应用启动相关 */
app: {
  /** 启动后进入的文档选择页路径（相对 app.json 的 pages 项） */
  documentPickerPath: '/pages/documents/documents'
}
```

现有 `app.js` 里 `const DOCUMENT_PICKER_PATH = 'pages/documents/documents'`（无前导斜杠）改为读 `APP_CONFIG.app.documentPickerPath`（统一带前导斜杠，因为 `wx.reLaunch` 的 url 需要 `/` 开头）。

### 3.3.1 硬约束：tabBar 页面不能用 `wx.reLaunch` 打开

微信规定 **tabBar 页面必须用 `wx.switchTab` 打开**，`wx.reLaunch` 打开 tab 页会失败。

现状印证：`sale` / `products` / `profit` 三个 tab 页之间互跳，现有代码**全部**用 `wx.switchTab`；唯一用 `wx.reLaunch` 的目标是 `documents` 页——它不是 tab 页，所以合法。

**这对本方案的影响：路由决策恰好天然规避了这个坑。** 我们的决策只有两种结果：

- **不跳转** —— 启动 path 已经是 `/pages/sale/sale`，页面已经在那里，**不需要任何跳转 API**。
- **跳到 `/pages/documents/documents`** —— 非 tab 页，用 `wx.reLaunch` **合法**。

**我们从来不需要主动跳转到 sale 页**，因此不需要 `switchTab`，也就不存在 "reLaunch 打开 tab 页失败" 的风险。这一点必须在实现时保持清醒：如果后续有人想加"启动时主动跳 sale 页"，必须改用 `wx.switchTab`，不能沿用 `reLaunch`。

### 3.4 启动路由策略

**目标**：分享进来的直达 `sale` 页；正常启动仍走「选择操作文档」页。

**判定依据**：`wx.getLaunchOptionsSync()` 返回的 `path` 字段。

**path 归一化**：微信在不同场景下返回的 path 前导斜杠可能不一致（有的带 `/`，有的不带）。比较前统一去掉前导 `/` 并转小写：

```
normalize(p) = String(p || '').replace(/^\/+/, '').toLowerCase()

normalize(启动 path) === normalize(APP_CONFIG.ui.salePath)  →  已在盈利模拟页，不 reLaunch
否则                                                        →  reLaunch 到 documents 页
```

比较时用**归一化后的** `salePath`（`pages/sale/sale`），配置里 `APP_CONFIG.ui.salePath` 是带 `/` 的 `/pages/sale/sale`，归一化后即可匹配。

```
启动 path === APP_CONFIG.ui.salePath（'/pages/sale/sale'）  →  已在盈利模拟页，不 reLaunch
启动 path === 其他（'pages/documents/documents' 或任意值）  →  reLaunch 到 documents 页
```

**为什么不只看"是不是分享进来的"？** 因为微信无法直接区分"从转发卡片进入"和"直接打开小程序"——两者 `path` 可能都是 `/pages/sale/sale`。但这**恰好不影响正确性**：

- 若用户是从**首页图标**启动小程序，`path` 是 `app.json` 里的第一个页面 `pages/documents/documents`（小程序默认启动第一个 `pages` 数组元素）⇒ 走 documents 页，**现有流程完全不变**。
- 若用户是**从转发卡片**进入，`path` 是 `/pages/sale/sale` ⇒ 直达 sale 页，**符合预期**。
- 若用户在**小程序内切到 sale 页后**杀掉重开（热启动走 `onShow` 不走 `onLaunch`，不会触发 reLaunch）⇒ 无影响。

**单页模式的处理**：

单页模式下 `wx.reLaunch` 是非法跳页。因此：

```
若 isSinglePageMode(scene)  →  完全不 reLaunch（单页模式本来就只渲染一个页面）
否则若 path !== salePath    →  reLaunch 到 documents 页
否则（path === salePath）    →  不 reLaunch，直接渲染 sale 页
```

**「默认文档」的兜底**：正常模式下 `app.js` 的 reLaunch 到 documents 页时，用户可能什么都不点。此时 `sale` 页的 `docStatusText` 仍是「新建（未归档）」，也有一份默认文档——**这条路径不变，不需要额外处理**。

### 3.5 页面层

**四个页面都加两个生命周期钩子**（`sale` / `products` / `profit` / `documents`）：

```js
onShareAppMessage() {
  return share.buildShareContent();
},
onShareTimeline() {
  return share.buildTimelineContent();
}
```

**为什么四个页面都要加？** 因为微信右上角菜单是**当前页面级**的：没定义 `onShareAppMessage` 的页面，右上角菜单里就没有「转发给朋友」。用户在任何一个页面想分享都必须能分享。

**`documents` 页也要加吗？** 要。它是启动首屏，用户第一眼看到的就是它，最可能想从这里分享出去。而且朋友圈分享必须与 `onShareAppMessage` 同时存在。

**`path` 用固定的 `/pages/sale/sale`，而不是"当前页面路径"吗？** 是，固定。理由：分享卡片是给别人看的，落地页应该**永远是最有展示价值的那一页**，而不是分享者当时碰巧在哪个页面（比如他正在编辑某个产品的成本弹窗，落到 products 页对新访者是错位的）。固定 `sale` 页保证落地体验一致。

**单页模式下的页面表现**：不做降级，页面正常渲染。副作用是：
- tabBar 不渲染 ⇒ 朋友圈落地页看不到底部 tab 栏。这是微信行为，无法规避（除非改用非 tab 页）。
- 页面里的编辑弹窗、`wx.showModal` 等交互类 API 在单页模式下会弹 toast「请前往小程序使用完整服务」。这是微信行为，**我们不拦截、不自造提示**，避免画蛇添足。
- 顶部导航栏标题取自页面 JSON 配置，`sale` 页的标题配置为盈利模拟相关文案，符合"落地即功能"的定位。

### 3.6 页面标题（可选优化）

单页模式顶部导航栏的标题 = 页面 JSON 的 `navigationBarTitleText`。

四个页面当前的标题：

| 页面 | 当前标题 | 备注 |
|---|---|---|
| `sale` | 盈利模拟 | 分享落地页，朋友圈访客看到的就是它 |
| `products` | 产品与智能定价 | |
| `profit` | 店面财务大盘 | |
| `documents` | 选择操作文档 | 正常启动的首屏 |

`sale` 页的"盈利模拟"是内部术语，朋友圈访客可能不明所以。**建议改为更自解释的文案**（如"算清单品成本和利润"），让朋友圈落地页的标题直接说明这个工具能干什么。

**但这属于 UI 改动**：改 `pages/sale/sale.json` 会同时影响正常模式下的导航栏标题，而 tabBar 上的"盈利模拟"文字（`app.json` 的 `tabBar.list[0].text`）是另一个值、不会跟着变，两者会不一致。

**决定：改为在 `sale.json` 里设置更自解释的标题**（tabBar 文字保持"盈利模拟"，因为 tabBar 是给老用户看的、需要短；导航栏标题给新访客看、可以长）。这一项**留给你最终确认**，实施时可以先不动，不阻塞主流程。

---

## 4. 组件划分

| 层 | 文件 | 改动 |
|---|---|---|
| 配置 | `src/logic/config.ts` | 新增 `APP_CONFIG.app` 段、`APP_CONFIG.share` 段 |
| 逻辑 | `src/logic/share.ts` | **新增**。类型 `ShareContent`、函数 `buildShareContent` / `buildTimelineContent` / `isSinglePageMode` / `resolveLaunchRoute` |
| 入口 | `app.js` | 改用 `resolveLaunchRoute` 决定是否 reLaunch；跳过单页模式；删除模块级硬编码常量 |
| 页面 | `pages/*/*.js` × 4 | 各加 `onShareAppMessage` / `onShareTimeline` |
| 页面配置 | `pages/sale/sale.json` | 视需要调整 `navigationBarTitleText`（见 3.6） |
| 测试 | `tests/logic-contract.test.js` | 新增 `share` 模块的契约测试 |

**依赖方向**：`app.js` / `pages/*` → `logic/share.js` → `logic/config.js` + `logic/logger.js`。`share.ts` 不依赖 `storage` / `domain`，避免循环依赖。

### 4.1 `resolveLaunchRoute` 的返回契约

```ts
/** 启动路由决策结果 */
export interface LaunchRoute {
  /** 是否需要跳转（false = 停留在启动页） */
  shouldRedirect: boolean;
  /** 跳转目标路径（shouldRedirect 为 true 时有效） */
  redirectPath: string;
  /** 决策依据，供日志复盘 */
  reason: 'share-entry' | 'single-page-mode' | 'default-entry';
  /** 启动场景值 */
  scene: number;
  /** 启动路径（原始值） */
  launchPath: string;
}
```

`app.js` 只消费 `shouldRedirect` + `redirectPath`，其余字段进日志。

### 4.2 `app.js` 的改造形态

```js
onLaunch(options) {
  // ... 原有日志与 api.fetchStore() 不动 ...
  const route = share.resolveLaunchRoute(options);
  log.info('启动路由决策', { reason: route.reason, scene: route.scene, launchPath: route.launchPath });
  if (!route.shouldRedirect) return;
  wx.reLaunch({
    url: route.redirectPath,
    fail: (err) => log.errorFrom(err, { module: 'app.onLaunch.reLaunch', url: route.redirectPath })
  });
}
```

`wx.reLaunch` 加 `fail` 回调：路由失败时**记录日志但不阻断启动**——页面已经渲染了，路由失败只是没跳到文档页，用户仍能正常使用当前页。

`onLaunch(options)` 的 `options` 由微信传入（基础库 2.9.0+ 支持 `onLaunch` 接收启动参数）。为兼容更低版本，`resolveLaunchRoute` 内部在 `options` 缺失时回落到 `wx.getLaunchOptionsSync()`。

---

## 5. 契约测试（针对接口边界）

`tests/logic-contract.test.js` 新增 `share` 段，只测接口边界：

1. `buildShareContent()` 返回 `title` 非空且 ≤ 30 字；`path` 等于 `APP_CONFIG.ui.salePath`；`path` **不含 `?`**（保证"无参数传递"）。
2. `buildTimelineContent()` 返回 `title` 非空；**不含 `path` 字段**（朋友圈不支持）；**不含 `query`**。
3. 两个函数的 `title` 相等（固定文案策略）。
4. `isSinglePageMode(1154)` → `true`；`isSinglePageMode(1155)` → `true`；`isSinglePageMode(1007)` → `false`；`isSinglePageMode(undefined)` → 不抛异常（`wx.getLaunchOptionsSync` 不存在时返回 `false`）。
5. `resolveLaunchRoute()`：
   - `{ path: '/pages/sale/sale', scene: 1007 }` → `shouldRedirect === false`，`reason === 'share-entry'`
   - `{ path: '/pages/documents/documents', scene: 1001 }` → `shouldRedirect === true`，`redirectPath === '/pages/documents/documents'`，`reason === 'default-entry'`
   - `{ path: '/pages/sale/sale', scene: 1154 }` → `shouldRedirect === false`，`reason === 'single-page-mode'`
   - `{ path: '/pages/profit/profit', scene: 1001 }` → `shouldRedirect === true`（非 sale 路径一律回文档页）
   - `undefined` / 缺字段 → 不抛异常，返回安全兜底（`shouldRedirect === true` + documents 路径）

**测试环境**：`tests/logic-contract.test.js` 已有的 `global.wx` 桩需要**补 `getLaunchOptionsSync`**（当前桩里没有这个方法）。测试内通过替换 `global.wx.getLaunchOptionsSync` 来控制场景值，用完恢复——与该文件已有的 `getWindowInfo` / `createSelectorQuery` 桩的处理方式一致。

---

## 6. 错误处理与日志

| 位置 | 失败场景 | 处理 |
|---|---|---|
| `buildShareContent` / `buildTimelineContent` | 配置异常（title 为空等） | 兜底返回默认文案；`log.errorFrom` |
| `isSinglePageMode` | `wx.getLaunchOptionsSync` 不存在或抛错 | 返回 `false`；`log.warn` |
| `resolveLaunchRoute` | `options` 缺失 / path 非字符串 | 返回 documents 兜底；`log.warn` |
| `app.js` 路由决策 | `wx.reLaunch` 调用失败 | `log.errorFrom`；**不阻断启动**（页面照常渲染） |
| 页面钩子 | 构造函数内部抛错 | 已被 `buildXxx` 内部 catch 兜住，页面永不崩 |

日志上下文必须包含：模块名、启动 path、scene、判定结果，便于复盘"为什么这次没有跳到文档页"。

---

## 7. 实施顺序

1. `src/logic/config.ts`：加 `APP_CONFIG.app`、`APP_CONFIG.share`。
2. `src/logic/share.ts`：新建，定义类型与四个函数。
3. `npm run build:logic` → `logic/share.js`、`logic/config.js` 生成。
4. `app.js`：接入 `resolveLaunchRoute`，移除模块级硬编码常量。
5. 四个页面：加 `onShareAppMessage` / `onShareTimeline`。
6. `tests/logic-contract.test.js`：补契约测试。
7. `npm test` 全绿。
8. 提交 git（AGENTS.md 要求每次完成即提交）。

---

## 8. 待确认

- `pages/sale/sale.json` 的 `navigationBarTitleText` 是否改成更自解释的文案（见 3.6）。**不阻塞实施。**
- 是否需要定制分享封面图（`APP_CONFIG.share.imageUrl`）。默认留空用微信自动截图。

---

## 附：已做出的决策（由谁决定）

| 决策 | 决定 | 来源 |
|---|---|---|
| 分享触发方式 | 右上角「···」菜单「转发给朋友」，页面不放可见按钮 | 用户 |
| 分享标题 | 固定文案，不按页面定制 | 用户 |
| 朋友圈 | 支持 | 用户 |
| 分享内容携带参数 | 无（path 不带 query） | 用户原始需求 |
| 落地页 | `/pages/sale/sale`，直达默认文档 | 用户 |
| 启动路由策略 | 策略 A：分享路径直达 sale，其他走 documents | 用户 |
| 单页模式只读降级 | **不做** | 用户 |
| 新访客默认文档 | 依赖 `storage.get()` 自动落盘默认种子，不额外写创建逻辑 | 本方案推导 |
| 转发 path 复用已有配置 | 用 `APP_CONFIG.ui.salePath`，不新增 `share.friendPath` | 本方案推导（避免重复硬编码） |
| 文档选择页路径 | 新增 `APP_CONFIG.app.documentPickerPath`，替代 `app.js` 模块级常量 | 本方案推导 |
| 路由跳转 API | 只在需要时 `reLaunch` 到非 tab 的 documents 页；从不主动跳 tab 页 | 本方案推导（微信硬约束） |
