# T3Code 汉化（界面 + 思考过程全中文）

> **核心特色：不仅汉化软件菜单与按钮，连 AI 的“已思考”思考过程也能实时翻成中文！**
>
> 基于 [Codepql/t3code-zh-cn](https://github.com/Codepql/t3code-zh-cn) 增强维护，专为 **T3Code（T3 Code）** 桌面端（含 Beta 与 Nightly）打造的一键汉化工具。修改前自动备份原版资源，不改动聊天记录和个人数据，支持一键恢复英文。

## 功能亮点

- **不锁版本号，兼容新版**：按语法树与词典动态扫描 `server.asar`（已适配 `0.1.8 ~ 0.1.14-nightly` 及后续版本）。即便 T3 Code 更新出新界面，也会先把已收录的界面与原生消息汉化，未收录部分保留英文并导出未汉化清单（`untranslated-latest.tsv`）。
- **“已思考”实时中文翻译（可选）**：
  - **免费自动翻译（默认，免配置）**：内置术语纠偏与有道 / Google 备胎，自动保留文件名、路径、命令参数和代码标识。
  - **大模型 API 翻译（自备 Key）**：支持 Google **Gemini API**（默认 `gemini-3.8-flash`，高负载时自动降级 `gemini-3.5-flash` / `gemini-flash-lite-latest`）以及 **OpenAI 兼容接口**（DeepSeek、硅基流动、本地 Ollama 等）。
  - **支持关闭**：可随时切为仅汉化固定界面，不发起任何在线请求。
- **词典 `Ctrl+R` 热刷新**：新增或修改 [zh-CN-extra.tsv](zh-CN-extra.tsv)（或数据目录 `live-extra.tsv`）里的译文后，无需退出软件，在 T3 Code 界面按 `Ctrl+R` 刷新页面即可生效。
- **预设多种翻译风格 + 支持自由定制**：默认采用**简洁直白**风格，也支持大白话、超精简要点、专业准确，或通过 `systemPrompt` 自定义任意语气。

---

## 快速开始

> 汉化、恢复、更新前，请先保存工作并从系统托盘完全退出 T3 Code。修改翻译模式或风格（`config`）**无需退出软件**。

### 方式一：一键在线安装（推荐）

**Windows PowerShell：**

```powershell
# 一键安装中文补丁
irm https://raw.githubusercontent.com/sula863/t3code-zh-cn/main/install.ps1 | iex

# 修改“已思考”翻译模式或风格（随时可运行，无需退出 T3 Code）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sula863/t3code-zh-cn/main/install.ps1))) config

# 恢复原版英文
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sula863/t3code-zh-cn/main/install.ps1))) restore
```

**macOS / Linux：**

```sh
curl -fsSL https://raw.githubusercontent.com/sula863/t3code-zh-cn/main/install.sh | sh
```

### 方式二：下载仓库本地使用（适合经常微调词典）

1. 克隆仓库或下载 ZIP 解压：
   ```sh
   git clone https://github.com/sula863/t3code-zh-cn.git
   cd t3code-zh-cn
   ```
2. **Windows 用户**可直接双击：
   - `汉化.cmd` — 首次安装中文补丁（交互式终端下会引导选择思考翻译模式与风格）
   - `配置翻译.cmd` — 随时切换免费翻译 / Gemini / OpenAI 接口或预设风格
   - `更新汉化.cmd` — 更新仓库词典或 T3 Code 升级后重新应用补丁
   - `恢复英文.cmd` — 一键恢复原版英文
   - `检查状态.cmd` — 查看当前补丁与翻译配置状态
3. **命令行方式**（Node.js 18+）：
   ```sh
   node ./bin/t3code-zh-CN.mjs apply
   node ./bin/t3code-zh-CN.mjs config
   node ./bin/t3code-zh-CN.mjs upgrade
   node ./bin/t3code-zh-CN.mjs check
   node ./bin/t3code-zh-CN.mjs status
   node ./bin/t3code-zh-CN.mjs restore
   ```

---

## 选择思考翻译模式与风格

运行 `apply`（首次交互式安装）或 `config` 时，你可以直接选择：

### 1. 翻译模式

| 模式 | `--mode` 参数 | 说明 |
| --- | --- | --- |
| 免费自动翻译（默认） | `free` | 无需 API Key，内置术语纠偏，优先有道、自动备胎 Google |
| Gemini 大模型 | `gemini` | 翻译自然流畅；需自备 Google AI Studio Key（`--gemini-key`） |
| OpenAI 兼容接口 | `openai` | 支持 DeepSeek / SiliconFlow / 本地 Ollama 等（`--openai-url` / `--openai-key` / `--openai-model`） |
| 关闭思考翻译 | `off` | 仅汉化软件固定界面，不翻译动态思考文本，不发网络请求 |

命令行一步配置示例：

```sh
# 切换为免费自动翻译（默认简洁风格）
node ./bin/t3code-zh-CN.mjs config --mode free --style plain

# 使用自己的 Gemini API Key（默认 gemini-3.8-flash）
node ./bin/t3code-zh-CN.mjs config --mode gemini --gemini-key "AIza..." --style plain

# 使用 OpenAI 兼容接口（例如 DeepSeek 或本地 Ollama）
node ./bin/t3code-zh-CN.mjs config --mode openai --openai-url "https://api.deepseek.com/v1" --openai-key "sk-..." --openai-model "deepseek-chat"

# 关闭思考过程翻译
node ./bin/t3code-zh-CN.mjs config --mode off
```

### 2. 预设翻译风格（默认：`plain` 简洁直白）

| 风格 ID | 名称 | 特点 |
| --- | --- | --- |
| `plain`（默认） | 简洁直白 | 忠实保留原意，用清楚自然的日常中文表达，不过度口语化 |
| `colloquial` | 接地气大白话 | 像同事在旁边口头汇报进度，短句为主 |
| `concise` | 超精简要点 | 浓缩为 1~2 句要点，快速看懂当前在查什么/做什么 |
| `technical` | 专业准确 | 保留完整技术细节与规范术语表述 |

### 3. 如何自定义自己想要的翻译风格？

除了上述 4 种预设外，你可以在配置时通过 `--prompt "..."` 指定，或直接打开数据目录下的 `translator.json`（默认位置：`%USERPROFILE%\.t3\localization\zh-CN\translator.json`），修改其中的 **`systemPrompt`** 字段（**改完保存立刻生效，无需重启 T3 Code**）：

```json
{
  "mode": "gemini",
  "style": "plain",
  "geminiApiKey": "你的Key（仅存在本地，请勿提交到仓库）",
  "geminiModel": "gemini-3.8-flash",
  "systemPrompt": "请用精炼的中文分条总结这段思考，保留文件名和英文技术词，不超过3句话。"
}
```

> 想要恢复默认预设风格时，只需把 `systemPrompt` 改回 `""`（或通过命令行 `--prompt ""` 清空）即可。

---

## 热更新词典与反馈未汉化部分

- **热更新词典**：在数据目录的 `live-extra.tsv`（或本地克隆目录的 `zh-CN-extra.tsv`）按 `英文原文<Tab>中文译文` 添加未收录词条或 `#<消息哈希><Tab>新译文` 覆盖原生消息，保存后在 T3 Code 界面按 `Ctrl+R` 刷新即可生效。
- **查看未汉化清单**：每次安装后，工具会自动把新版未收录的界面文案导出到数据目录的 `untranslated-latest.tsv`，并在终端汇总分布最多的模块，方便后续补充。
- **临时关闭前端思考翻译缓存**：在 T3 Code 开发者工具控制台执行 `localStorage.removeItem('t3zh:rc:v2')` 可清空已缓存的历史译文；执行 `localStorage.setItem('t3zh:translate-reasoning', '0')` 可在当前浏览器环境禁用思考翻译。

## 备份目录与命令行选项

- 所有入口（npm CLI、在线安装脚本、Windows `.cmd`、macOS/Linux `run.sh`）现已统一默认使用同一个用户数据目录（保存 `backups/`、`state.json`、`translator.json`、`live-extra.tsv` 与 `untranslated-latest.tsv`）：
  - Windows：`%USERPROFILE%\.t3\localization\zh-CN`
  - macOS / Linux：`~/.t3/localization/zh-CN`
- 可通过 `--data-dir <目录>` 或环境变量 `T3ZH_DATA_DIR` 指定自定义数据目录；通过 `--install-dir <目录>` 或 `T3ZH_INSTALL_DIR` 指定 T3 Code 安装位置；加 `--yes` / `-y` 可跳过交互询问。
- 随 npm 包发布的是跨平台命令行工具与词典资源；`.cmd`、`run.ps1`、`run.sh` 属于源码仓库 / ZIP 压缩包入口。

## 致谢与许可

- 原项目：[Codepql/t3code-zh-cn](https://github.com/Codepql/t3code-zh-cn)（MIT License）
- 本项目仅包含本地化脚本与词典，不包含 T3 Code 应用本体。
