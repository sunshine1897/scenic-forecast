# 星景气象 · 全国摄影景观预测（PWA）

纯前端运行的摄影气象预测工具，支持全国任意城市与机位的：
- **气象景观**：朝霞、晚霞（含 80/180/280km 光路云层剖面）、云海、雾凇、彩虹、流星
- **天文历表**：日出、日落（含蓝调/黄金时刻时间轴与方位角罗盘）、月相（真实 SVG 盈亏）

## 目录结构
- `app/`：纯前端 PWA 应用（零后端，可直接托管到 GitHub Pages / Cloudflare Pages）
- `forecast_mvp.py`：Python 命令行验证脚本

## 部署到 GitHub Pages
1. 将本仓库推送到 GitHub 的 `main` 分支。
2. 在仓库页面进入 **Settings → Pages**，将 **Source** 改为 **GitHub Actions**。
3. 等待约 1 分钟部署完成后，在安卓手机浏览器打开生成的 `https://<用户名>.github.io/<仓库名>/`，点击浏览器菜单 **「添加到主屏幕」** 即可作为全屏 App 使用。
