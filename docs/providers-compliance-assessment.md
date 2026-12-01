# 三平台 Windows 桌面端接入合规评估表（T3.1）

> **编制日期**：2026-12-02  
> **合规红线**：仅服务用户自有账号合法授权；绝不绕过 DRM、绝不破解付费/无版权曲目、绝不隐瞒试听片段状态；凭据经 Windows DPAPI（Electron `safeStorage`）加密并与独立 Electron `Session Partition` 物理隔离；退出账号即刻触发 `accountEpoch++` 并彻底焚毁 Partition Cookie、DPAPI 密文及本地私密歌单缓存。

| 优先级 | 平台 | 登录授权机制 | 隔离 Partition | 权益与版权状态映射 | 歌词能力 | 合规边界与降级策略 |
|---|---|---|---|---|---|---|
| **1** | **网易云音乐 (`netease`)** | 独立隔离登录窗加载官方 `https://music.163.com/#/login`（支持 App 扫码/短信）；凭据 `MUSIC_U` 仅落盘至 Windows DPAPI 加密保险箱 | `persist:meloharbor-provider-netease` | `freeTrialInfo != null` → `trial_only`（明示秒数）<br>`url == null && fee ∈ {1,4}` → `vip_required`<br>`st < 0` → `unavailable`<br>其余返回用户自有黑胶 VIP 授权流 | YRC 逐字 + LRC + 双语译文 (`tlyric`) + 罗马音 (`romalrc`) | 绝不绕过黑胶 VIP / 数字专辑校验；无权或试听曲目提供 `https://music.163.com/#/song?id=<id>` 官方外链；AI 副驾强制过滤 `trial_only` 与 `vip_required` |
| **2** | **酷狗音乐 (`kugou`)** | 独立隔离登录窗加载官方 `https://www.kugou.com/`；会话 `t` / `KugooID` / `userid` 经 DPAPI 加密保存 | `persist:meloharbor-provider-kugou` | `is_free_part === 1` → `trial_only`<br>`privilege >= 8 && !play_url` → `vip_required`<br>其余缺失 → `unavailable` | KRC 逐字 + 标准 LRC | 绝不破解酷狗加密音频或绕过豪华 VIP 校验；提供 `https://www.kugou.com/mixsong/<id>.html` 官网直达 |
| **3** | **QQ 音乐 (`qq`)** | 独立隔离登录窗加载官方 `https://y.qq.com/`（支持微信/QQ 扫码）；`qm_keyst` / `qqmusic_key` / `uin` 经 DPAPI 加密保存 | `persist:meloharbor-provider-qq` | `tryend > trybegin` → `trial_only`<br>`!purl` → `vip_required`<br>缺失版权 → `unavailable` | QRC 逐字 + LRC + 译文 | 绝不破解绿钻 / SVIP 加密流；提供 `https://y.qq.com/n/ryqq/songDetail/<mid>` 官方外链；支持与本地无损曲目按 `dedupe_key` 自动匹配优先本地播 |

## 实机验收前置说明（需用户本人扫码）
1. 自动化测试套件已通过 `MockMusicProvider` 完整验证私密歌单同步、VIP 整曲 vs 30s 试听 vs 无版权识别、凭据过期恢复、本地无损优先切换及登出零残留（DPAPI + Partition + SQLite 三重清零）。
2. 在实机使用您本人的网易云 / 酷狗 / QQ 会员账号验收时，请按顺序点击「曲库 → 多平台账号 → 授权登录」，使用手机 App 扫码登录后点击「同步私密歌单」，即可验证仅本人可见歌单同步与 VIP 整曲完整播放。
