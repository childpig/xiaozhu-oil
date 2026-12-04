# 小猪油耗

仿照小熊油耗做的手机网页版油耗记录工具。数据保存在 Cloudflare KV，通过环境变量设置访问密码。

**在线地址：https://xiaozhu-oil.pages.dev**（密码见站点管理员）

源码：https://github.com/childpig/xiaozhu-oil

## 功能

- 加油记录：日期、里程表、加油量、单价、金额、实付、备注
- 自动计算：金额 = 加油量 × 单价；单次油耗 = 加油量 ÷ 与上次加油的里程差 × 100
- 首页概览：最新油耗、平均油耗、累计里程、累计油费
- 统计：油耗趋势图、按月汇总
- 车辆信息管理
- 数据导入 / 导出（JSON）
- 密码保护：HttpOnly cookie 会话，30 天有效

## 技术栈

- 前端：原生 HTML / CSS / JS，手机优先响应式
- 后端：Cloudflare Pages Functions（`functions/api/[[path]].js`）
- 存储：Cloudflare KV（绑定名 `OIL_DB`）
- 鉴权：HMAC-SHA256 签名的 token，密钥来自环境变量 `SITE_PASSWORD`

## 部署

### 1. 创建 KV namespace

```bash
npx wrangler kv namespace create OIL_DB
```

把返回的 `id` 填入 `wrangler.toml`：

```toml
[[kv_namespaces]]
binding = "OIL_DB"
id = "你的_namespace_id"
```

### 2. 设置访问密码（secret）

在 Cloudflare 面板：Workers & Pages → 项目 → Settings → Environment variables → Add variable，
类型选 **Secret**，名称 `SITE_PASSWORD`，值为你的访问密码。

⚠️ 不要把密码写进 `wrangler.toml` 的 `[vars]` —— 那会变成明文且被提交到 GitHub。

### 3. 部署

```bash
npx wrangler pages deploy public --project-name=xiaozhu-oil
```

## 数据格式

KV 中只有一个 key：`oil:data:v1`，值为 JSON：

```json
{
  "version": 1,
  "car": { "name": "我的车", "model": "", "plate": "", "initialOdometer": 0 },
  "records": [
    {
      "id": "xxx",
      "date": "2026-11-19",
      "odometer": 36344,
      "liters": 24.24,
      "price": 8.25,
      "amount": 200,
      "paid": 200,
      "remark": "",
      "cspt": null
    }
  ],
  "updatedAt": 1234567890
}
```

## API

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/login` | 登录，`{password}` |
| POST | `/api/logout` | 退出 |
| GET | `/api/me` | 检查登录状态 |
| GET | `/api/data` | 读取数据（需登录） |
| PUT | `/api/data` | 覆盖写入（需登录） |
| GET | `/api/export` | 导出 JSON（需登录） |
