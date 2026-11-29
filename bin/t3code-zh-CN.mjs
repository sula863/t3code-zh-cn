#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const help = `T3 Code 简体中文补丁

用法：t3code-zh-cn <命令> [选项]
也可运行：npx t3code-zh-cn@latest <命令> [选项]

命令：
  apply      一键汉化（自动备份原始资源）
  restore    一键恢复英文
  upgrade    一键更新汉化（使用当前工具内的词典，不下载新包）
  config     设置“已思考”实时翻译模式与预设风格（改完按 Ctrl+R 生效）
  status     查看当前资源和安装状态（默认命令）
  check      只读检查兼容性，不修改文件

选项：
  --install-dir <目录>        指定 T3 Code 安装目录
  --data-dir <目录>           指定备份和状态目录（默认用户 .t3/localization/zh-CN）
  --mode <free|gemini|openai|off>  思考翻译方式（free 免费自动 / gemini / openai / off 关闭）
  --style <plain|colloquial|concise|technical>
                              预设翻译风格（默认 plain 简洁直白）
  --gemini-key <Key>          设置 Gemini API Key
  --gemini-model <模型>       设置 Gemini 模型（默认 gemini-3.8-flash）
  --openai-url <BaseURL>      设置 OpenAI 兼容接口地址
  --openai-key <Key>          设置 OpenAI 兼容接口 Key
  --openai-model <模型>       设置 OpenAI 兼容模型名
  --prompt <自定义提示词>      覆盖预设风格的自定义提示词（传 "" 清空）
  --yes, -y                   跳过交互询问，直接按参数或默认配置执行
  --help, -h                  显示帮助

请先退出 T3 Code，再执行 apply、restore 或 upgrade。
配置“已思考”翻译方式与风格无需退出软件：t3code-zh-cn config
`;
if (args[0] === '--help' || args[0] === '-h') { console.log(help); process.exit(0); }
const command = args[0] || 'status';
if (!['apply', 'restore', 'upgrade', 'status', 'check', 'config'].includes(command)) { console.error('未知命令：' + command + '\n\n' + help); process.exit(2); }
const valueOpts = ['--install-dir', '--data-dir', '--mode', '--style', '--gemini-key', '--gemini-model', '--openai-url', '--openai-key', '--openai-model', '--prompt'];
const allowEmptyOrDashOpts = new Set(['--prompt', '--gemini-key', '--openai-key']);
const flagOpts = ['--yes', '-y'];
const options = new Map();
let yesFlag = false;
for (let i = 1; i < args.length; i++) {
  const rawArg = args[i];
  if (rawArg === '--help' || rawArg === '-h') { console.log(help); process.exit(0); }
  if (flagOpts.includes(rawArg)) { yesFlag = true; continue; }
  const eq = rawArg.indexOf('=');
  const name = eq > 0 ? rawArg.slice(0, eq) : rawArg;
  if (!valueOpts.includes(name)) { console.error('未知选项：' + name); process.exit(2); }
  if (options.has(name)) { console.error('选项重复：' + name); process.exit(2); }
  if (eq > 0) {
    const val = rawArg.slice(eq + 1);
    if (!allowEmptyOrDashOpts.has(name) && !val) { console.error('选项缺少值：' + name); process.exit(2); }
    options.set(name, val);
  } else {
    if (i + 1 >= args.length) { console.error('选项缺少值：' + name); process.exit(2); }
    const nextVal = args[++i];
    if (!allowEmptyOrDashOpts.has(name) && (!nextVal || nextVal.startsWith('-'))) { console.error('选项缺少值：' + name); process.exit(2); }
    options.set(name, nextVal);
  }
}
const modeOpt = options.get('--mode');
if (modeOpt && !['free', 'gemini', 'openai', 'off'].includes(modeOpt)) { console.error('无效的翻译模式：' + modeOpt + '（可选：free / gemini / openai / off）'); process.exit(2); }
const styleOpt = options.get('--style');
if (styleOpt && !['plain', 'colloquial', 'concise', 'technical'].includes(styleOpt)) { console.error('无效的翻译风格：' + styleOpt + '（可选：plain / colloquial / concise / technical）'); process.exit(2); }

const installDir = options.get('--install-dir');
const home = process.env.T3ZH_HOME || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultData = path.join(os.homedir(), '.t3', 'localization', 'zh-CN');
process.env.T3ZH_DATA_DIR = path.resolve(options.get('--data-dir') || process.env.T3ZH_DATA_DIR || defaultData);
process.env.T3ZH_CLI = '1';
if (installDir) process.env.T3ZH_INSTALL_DIR = path.resolve(installDir);
if (modeOpt) process.env.T3ZH_TRANSLATE_MODE = modeOpt;
if (styleOpt) process.env.T3ZH_TRANSLATE_STYLE = styleOpt;
if (options.has('--gemini-key')) process.env.T3ZH_GEMINI_KEY = options.get('--gemini-key');
if (options.has('--gemini-model')) process.env.T3ZH_GEMINI_MODEL = options.get('--gemini-model');
if (options.has('--openai-url')) process.env.T3ZH_OPENAI_URL = options.get('--openai-url');
if (options.has('--openai-key')) process.env.T3ZH_OPENAI_KEY = options.get('--openai-key');
if (options.has('--openai-model')) process.env.T3ZH_OPENAI_MODEL = options.get('--openai-model');
if (options.has('--prompt')) process.env.T3ZH_PROMPT = options.get('--prompt');
if (yesFlag) process.env.T3ZH_YES = '1';
process.argv = [process.argv[0], path.join(home, 'patch.mjs'), command, ...(installDir ? [path.resolve(installDir)] : [])];
try {
  await import(pathToFileURL(path.join(home, 'patch.mjs')));
} catch (error) {
  console.error('操作停止：' + error.message);
  process.exitCode = 1;
}
