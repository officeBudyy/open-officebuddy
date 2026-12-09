# officeBuddy 官网

本地优先的 AI 办公助手官网。由设计画布原型（officebuddy-site.astravia-design）转换而来，视觉与原型 1:1 对应。

## 技术栈

- Vite 7 + React 19 + react-router 7
- Tailwind CSS v4（`@theme` 设计令牌来自原型 `theme.css`）
- 图标：`@iconify/tailwind4`（lucide + simple-icons，`icon-[lucide--x]` 语法与设计画布一致）

## 页面 ↔ 原型映射

| 路由 | 来源 |
|---|---|
| `/` | `frames/index.tsx` |
| `/capabilities` | `frames/capabilities.tsx` |
| `/models` | `frames/models.tsx` |
| `/ecosystem` | `frames/ecosystem.tsx` |
| `/pricing` | `frames/pricing.tsx` |
| `/download` | `frames/download.tsx`（已接入 UA 检测与正式下载链接） |

## 常用命令

```bash
bun install        # 安装依赖
bun run dev        # 开发预览 http://localhost:5173
bun run build      # 类型检查 + 构建到 dist/
bun run preview    # 预览构建产物 http://localhost:4173
```

## 下载路由

官网的桌面与手机安装包链接分别使用 `https://dl.officebuddy.work/app/v<version>/` 和
`https://dl.officebuddy.work/client-mobile/`。桌面版的 R2 更新清单使用
`https://dl.officebuddy.work/desktop/stable/` 或对应的 `test` 通道。

新版本的公开地址由 `upload-release-to-r2.yml` 逐文件验证；发布前也应确认
`/desktop/stable/latest-mac.yml`、`/desktop/stable/latest.yml` 和
`/desktop/stable/latest-linux.yml` 返回更新清单，而非官网 HTML。
正式发布使用 GitHub Environment / repository 中的 `ASTRAVIA_UPDATE_URL`、
`ASTRAVIA_UPDATE_URL_STABLE` 和 `ASTRAVIA_UPDATE_URL_TEST` 时，也要把仍指向旧域名的值
更新为 `https://dl.officebuddy.work/desktop/stable` 或对应的 `test` 路径；这些显式配置
优先于 workflow 中的默认地址。

已安装的旧版本会继续读取安装包内的更新源配置。迁移期间必须保留旧域名
`https://dl.officebuddy.site/desktop/stable` 的更新清单与安装包可访问，才能让这些
客户端自动升级到使用新域名的版本。
