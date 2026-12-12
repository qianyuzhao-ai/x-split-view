# X Split View

> A lightweight Chrome extension that brings a clean widescreen master-detail split view to X (Twitter).  
> 面向宽屏设备的 X（Twitter）网页端双栏阅读 Chrome 扩展。

## Features / 核心功能

- **Widescreen Left-Aligned Layout / 去噪左对齐**：隐藏右侧“趋势 / 推荐关注”边栏，让导航栏与时间线整体靠左排列，释放宽屏空间。
- **Side-by-Side Post & Replies / 双栏主从视图**：在时间线中点击帖子或引用推文（含纯文字引用与嵌套引用），直接在右侧并列展开完整正文与评论，左侧时间线滚动位置纹丝不动。
- **Native Full Interactions / 原生完整体验**：基于同源 iframe + MV3 `declarativeNetRequest` 实现，点赞、回复、转发、收藏、视频、长文与翻译全部原生可用，并优先尝试 SPA 无刷新切换。
- **Thoughtful Details / 交互细节**：
  - 点击时间线中的「显示更多」直接在时间线内原地展开，不影响右侧正在阅读的帖子
  - 拖拽中间分割线自由调整左侧时间线宽度（`480px` – `780px`），支持在弹窗中调整右侧最大宽度
  - 左侧时间线高亮当前正在预览的帖子
  - 打开右侧详情时自动暂停左侧时间线正在播放的视频，避免声音冲突
  - 自动适配 X 的浅色（Light）/ 暗蓝（Dim）/ 纯黑（Lights Out）三种主题
  - 按 `Esc` 关闭右侧面板，按住 `Cmd / Ctrl` 点击保持新标签页打开
  - 点赞、转发、回复、头像、普通帖子大图、视频播放和外部链接均保持原生行为

## Installation / 本地安装

零构建依赖，下载后直接在 Chrome 加载即可：

1. 克隆仓库或点击 **Code → Download ZIP** 解压到本地：
   ```bash
   git clone https://github.com/qianyuzhao-ai/x-split-view.git
   ```
2. 在 Chrome 地址栏打开 `chrome://extensions/`
3. 开启右上角的 **开发者模式（Developer mode）**
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择 `x-split-view` 文件夹
5. 打开或刷新 `https://x.com/home` 即可开始使用（首次安装如遇右侧无法加载，按一次 `Cmd/Ctrl + Shift + R` 硬刷新释放 X 旧 Service Worker 即可）

## Project Structure / 目录结构

```text
x-split-view/
├── manifest.json          # Chrome Manifest V3 配置
├── rules.json             # DNR 响应头规则（允许同源 iframe 加载并屏蔽 sw.js 缓存接管）
├── popup.html             # 扩展工具栏设置弹窗
├── icons/                 # 扩展图标 (16/48/128px)
├── scripts/
│   ├── background.js      # 安装/启动时清理 x.com 旧 Service Worker 与 CacheStorage
│   ├── content.js         # 双栏布局控制、点击拦截、单实例 iframe 通信与主题同步
│   ├── page-bridge.js     # MAIN 世界 React Fiber 桥接（解析纯文字引用推文链接）
│   └── popup.js           # 弹窗配置逻辑
└── styles/
    ├── layout.css         # 顶层页面左对齐与右侧详情面板样式
    └── frame.css          # 详情 iframe 内部瘦身样式
```

## License

[MIT](./LICENSE)
