# Aurune Liquid Glass 4.0 声明式 UI Schema 速查手册

所有由 `ctx.ui.updateSlot(slotId, node)` 提交的节点树都会经由宿主安全清洗器校验（最大深度 8、单次最大 160 节点），并自动使用 Aurune 原生 `.mh-liquid-surface`、`.mh-liquid-popover`、`.mh-btn` 与动态封面主题色 `--mh-accent-rgb` 渲染，桌面端与安卓端自动响应适配。

## 一、可用宿主插槽 (`AuruneModSlotId`)

| 插槽 ID | 展示位置 |
| --- | --- |
| `home.widget` | 主页核心视觉区下方悬浮卡片 |
| `player.tools` | 底部播放栏专属 Mod 工具弹出胶囊 |
| `track.context_menu` | 曲库侧栏快捷操作区 |
| `nav.page` | 独立浮窗扩展页（安装后自动显示右下角快捷入口） |
| `lyric.tab` | 歌词创作工坊弹窗扩展区 |
| `settings.section` | 设置面板「Aurune 开放 Mod 插件中心」下方扩展卡 |

## 二、全部声明式组件原语 (`ui.*`)

| 组件 | Helper 用法 | 说明 |
| --- | --- | --- |
| 液态玻璃卡片 | `ui.card({ title, subtitle, badge, glass }, children)` | `glass`: `'surface'` \| `'popover'` \| `'subtle'` |
| 弹性布局 | `ui.stack({ direction, gap, align, justify, wrap }, children)` / `ui.row(children, gap)` | 纵向或横向排布 |
| 响应式栅格 | `ui.grid(columns, children, gap)` | `columns`: `1 \| 2 \| 3 \| 4`，窄屏自动折行 |
| 文本 | `ui.text(value, variant)` | `variant`: `'title'` \| `'body'` \| `'muted'` \| `'accent'` \| `'mono'` |
| 徽章 | `ui.badge(label, tone)` | `tone`: `'accent'` \| `'success'` \| `'warn'` \| `'neutral'` |
| 数据指标卡 | `ui.stat(label, value, hint)` | 等宽数字统计块 |
| 按钮 | `ui.button(label, actionId, { variant, icon, size, payload, disabled })` | `variant`: `'gold'` \| `'active'` \| `'ghost'` \| `'default'` |
| 开关 | `ui.toggle(label, checked, actionId, description)` | 点击触发 `onAction` 并传新布尔值 |
| 滑块 | `ui.slider(label, value, min, max, actionId, { step, unit })` | 复用原生 `.mh-slider` 磁吸样式 |
| 下拉框 | `ui.select(label, value, options, actionId)` | 液态深色下拉菜单 |
| 输入框 | `ui.input(value, actionId, { label, placeholder, submitActionId })` | 支持实时回调与回车提交 |
| 进度条 | `ui.progress(value, max, label)` | 主题金渐变平滑进度条 |
| 列表 | `ui.list(items, emptyText)` | 点击带 `actionId` 的行触发交互 |
| 分割线 | `ui.divider()` | 柔和半透明分隔线 |
| 受控 2D 画布 | `ui.canvas2d(height, commands, width)` | 颜色支持 `'accent'` / `'accent-soft'` / `'text'` / `'muted'` 自动跟随主题 |
