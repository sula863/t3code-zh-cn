import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { archive, defaultTranslatorConfig, localizeArchive, PATCH_MARKER, sha, TRANSLATION_MODES, TRANSLATION_STYLES } from './lib.mjs';
import { detectInstallDir, ensureClosed, resourcesDir, signatureWarning } from './platform.mjs';

// Electron normally exposes .asar paths as virtual directories. We must read
// and atomically replace the raw archive file, just as standalone Node does.
if (process.versions.electron) process.noAsar = true;

const home = path.dirname(fileURLToPath(import.meta.url));
let mode = process.argv[2] || 'status';
const defaultDataRoot = path.join(os.homedir(), '.t3', 'localization', 'zh-CN');
const dataRoot = path.resolve(process.env.T3ZH_DATA_DIR || defaultDataRoot);
const stateFile = path.join(dataRoot, 'state.json');
const translatorCfgFile = path.join(dataRoot, 'translator.json');
const atomicJson = (file, value, fileMode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', ...(fileMode ? { mode: fileMode } : {}) });
    fs.renameSync(temp, file);
    if (fileMode && process.platform !== 'win32') fs.chmodSync(file, fileMode);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
};
function readTranslatorCfg() {
  if (!fs.existsSync(translatorCfgFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(translatorCfgFile, 'utf8'));
  } catch (err) {
    throw Error(`配置文件 JSON 格式损坏，请检查或备份后修复：${translatorCfgFile}（${err.message}）`);
  }
}
function envTranslatorOverrides() {
  const out = {};
  if (process.env.T3ZH_TRANSLATE_MODE) out.mode = process.env.T3ZH_TRANSLATE_MODE;
  if (process.env.T3ZH_TRANSLATE_STYLE) out.style = process.env.T3ZH_TRANSLATE_STYLE;
  if (process.env.T3ZH_GEMINI_KEY !== undefined) out.geminiApiKey = process.env.T3ZH_GEMINI_KEY;
  if (process.env.T3ZH_GEMINI_MODEL) out.geminiModel = process.env.T3ZH_GEMINI_MODEL;
  if (process.env.T3ZH_OPENAI_URL) out.openaiBaseUrl = process.env.T3ZH_OPENAI_URL;
  if (process.env.T3ZH_OPENAI_KEY !== undefined) out.openaiApiKey = process.env.T3ZH_OPENAI_KEY;
  if (process.env.T3ZH_OPENAI_MODEL) out.openaiModel = process.env.T3ZH_OPENAI_MODEL;
  if (process.env.T3ZH_PROMPT !== undefined) out.systemPrompt = process.env.T3ZH_PROMPT;
  return out;
}
function printTranslatorSummary(cfg) {
  const effMode = cfg.mode || (cfg.geminiApiKey ? 'gemini' : (cfg.openaiApiKey || cfg.openaiBaseUrl) ? 'openai' : 'free');
  const m = TRANSLATION_MODES[effMode]?.label || effMode;
  const s = cfg.systemPrompt ? '自定义提示词' : (TRANSLATION_STYLES[cfg.style]?.label || TRANSLATION_STYLES.plain.label);
  const keyHint = effMode === 'gemini' ? (cfg.geminiApiKey ? `（已配置 Key，模型：${cfg.geminiModel || 'gemini-3.8-flash'}）` : '（未填 Key，请先配置 Key）')
    : effMode === 'openai' ? (cfg.openaiApiKey || cfg.openaiBaseUrl ? `（地址：${cfg.openaiBaseUrl || 'https://api.openai.com/v1'}，模型：${cfg.openaiModel || 'gpt-4o-mini'}）` : '（未填地址或 Key）') : '';
  console.log(`思考过程翻译：${m}${keyHint}`);
  if (effMode === 'gemini' || effMode === 'openai') console.log(`翻译风格：${s}`);
  else if (effMode === 'free') console.log('翻译风格：内置技术术语纠偏（免费模式不使用自定义大模型提示词）');
  console.log(`配置文件：${translatorCfgFile}`);
}
async function configureTranslatorInteractive(existing) {
  const base = defaultTranslatorConfig(existing || {});
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\n=== 配置“已思考”实时中文翻译 ===');
    console.log('1) 免费自动翻译（默认，免 Key，内置术语纠偏）');
    console.log('2) Gemini 大模型 API（翻译最自然，需自备 Key）');
    console.log('3) OpenAI 兼容接口（DeepSeek / SiliconFlow / 本地 Ollama 等）');
    console.log('4) 关闭思考过程翻译（只汉化固定界面）');
    const defModeNum = base.mode === 'gemini' ? '2' : base.mode === 'openai' ? '3' : base.mode === 'off' ? '4' : '1';
    const modePick = (await rl.question(`请选择模式 [1-4，回车默认 ${defModeNum}]：`)).trim() || defModeNum;
    base.mode = { '1': 'free', '2': 'gemini', '3': 'openai', '4': 'off' }[modePick] || 'free';
    if (base.mode === 'gemini') {
      const k = (await rl.question(`请输入 Gemini API Key${base.geminiApiKey ? '（直接回车保留当前 Key）' : '（留空回车将暂停用）'}：`)).trim();
      if (k) base.geminiApiKey = k;
      const m = (await rl.question(`Gemini 模型名 [回车默认 ${base.geminiModel || 'gemini-3.8-flash'}]：`)).trim();
      if (m) base.geminiModel = m;
    } else if (base.mode === 'openai') {
      const u = (await rl.question(`接口 Base URL [回车默认 ${base.openaiBaseUrl || 'https://api.openai.com/v1'}，Ollama 可填 http://127.0.0.1:11434/v1]：`)).trim();
      if (u) base.openaiBaseUrl = u;
      const k = (await rl.question(`API Key${base.openaiApiKey ? '（直接回车保留当前 Key）' : '（本地免 Key 接口可直接回车跳过）'}：`)).trim();
      if (k) base.openaiApiKey = k;
      const m = (await rl.question(`模型名 [回车默认 ${base.openaiModel || 'gpt-4o-mini'}]：`)).trim();
      if (m) base.openaiModel = m;
    }
    if (base.mode === 'gemini' || base.mode === 'openai') {
      console.log('\n请选择预设翻译风格：');
      console.log('1) 简洁直白（默认，忠实原意、清楚好懂）');
      console.log('2) 接地气大白话（像同事口头汇报）');
      console.log('3) 超精简要点（1~2 句概括核心动作）');
      console.log('4) 专业准确（保留完整技术细节）');
      const defStyleNum = { plain: '1', colloquial: '2', concise: '3', technical: '4' }[base.style] || '1';
      const stylePick = (await rl.question(`请选择风格 [1-4，回车默认 ${defStyleNum}]：`)).trim() || defStyleNum;
      base.style = { '1': 'plain', '2': 'colloquial', '3': 'concise', '4': 'technical' }[stylePick] || 'plain';
      if (base.systemPrompt) console.log('当前已设置自定义提示词；输入 clear 可清空并改回预设风格。');
      const custom = (await rl.question('如需自定义提示词请直接输入（回车保持当前设置）：')).trim();
      if (custom === 'clear') base.systemPrompt = '';
      else if (custom) base.systemPrompt = custom;
    }
    return base;
  } finally {
    rl.close();
  }
}
async function ensureTranslatorConfig(allowPrompt) {
  const existing = readTranslatorCfg();
  const overrides = envTranslatorOverrides();
  const hasOverrides = Object.keys(overrides).length > 0;
  if (hasOverrides) {
    const next = defaultTranslatorConfig({ ...(existing || {}), ...overrides });
    atomicJson(translatorCfgFile, next, 0o600);
    return { cfg: next, written: true };
  }
  if (allowPrompt && process.stdin.isTTY && process.stdout.isTTY && process.env.T3ZH_YES !== '1') {
    const next = await configureTranslatorInteractive(existing);
    atomicJson(translatorCfgFile, next, 0o600);
    return { cfg: next, written: true };
  }
  if (!existing) {
    const next = defaultTranslatorConfig();
    atomicJson(translatorCfgFile, next, 0o600);
    return { cfg: next, written: true };
  }
  return { cfg: existing, written: false };
}

try {
  if (!['status', 'check', 'apply', 'restore', 'upgrade', 'config'].includes(mode)) throw Error('用法：patch.mjs status|check|apply|restore|upgrade|config [安装目录]');
  if (mode === 'config') {
    const { cfg, written } = await ensureTranslatorConfig(true);
    printTranslatorSummary(cfg);
    if (written) console.log('配置已保存；如果 T3 Code 正在运行，按 Ctrl+R 刷新页面即可生效。');
    else console.log('当前非交互终端且未指定修改参数，未改动现有配置。可使用 --mode / --style 参数或直接编辑上述文件。');
    process.exit(0);
  }
  const installDir = detectInstallDir(process.argv[3]);
  if (!installDir) throw Error('未找到 T3 Code 安装目录，请使用 --install-dir <安装目录>（直接运行 patch.mjs 时传入第 3 个参数），或设置 T3ZH_INSTALL_DIR。');
  const resources = resourcesDir(installDir);
  const target = path.join(resources, 'server.asar');
  const load = name => JSON.parse(fs.readFileSync(path.join(home, name), 'utf8'));
  const inTemp = path.resolve(home).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase());
  const hotExtraPaths = inTemp
    ? [path.join(dataRoot, 'live-extra.tsv')]
    : [path.join(home, 'zh-CN-extra.tsv'), path.join(dataRoot, 'live-extra.tsv')];
  const rules = {
    dict: load('zh-CN.json'),
    literalOverrides: load('literal-overrides.json'),
    displayMaps: load('display-maps.json'),
    formatters: load('formatter-labels.json'),
    contextTranslations: load('context-translations.json'),
    hotExtraPaths,
    translatorConfigPath: translatorCfgFile
  };
  const dictionarySha256 = sha(Buffer.from(JSON.stringify(rules.dict)));
  const rulesSha256 = sha(Buffer.concat([
    fs.readFileSync(path.join(home, 'lib.mjs')),
    Buffer.from(JSON.stringify(rules.literalOverrides)), Buffer.from(JSON.stringify(rules.displayMaps)), Buffer.from(JSON.stringify(rules.formatters)), Buffer.from(JSON.stringify(rules.contextTranslations))
  ]));
  const readState = () => fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  const appVersion = () => {
    try {
      const pkg = JSON.parse(archive(fs.readFileSync(path.join(resources, 'app.asar'))).read('package.json'));
      return { version: pkg.version || '未知', commit: pkg.t3codeCommitHash || '未知' };
    } catch {
      return { version: '未知', commit: '未知' };
    }
  };
  const normPath = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
  const checkStateTarget = state => {
    if (normPath(state.target) !== normPath(target)) throw Error('备份对应其他安装位置，已停止。');
  };
  const backupPath = hash => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('备份哈希格式无效，已停止。');
    return path.join(dataRoot, 'backups', hash + '.server.asar');
  };
  const swap = (buffer, expectedCurrentHash) => {
    // Same-directory rename replaces the archive without an interval where it is absent.
    const temp = `${target}.t3zh-${process.pid}-${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temp, buffer, { flag: 'wx' });
      if (sha(fs.readFileSync(temp)) !== sha(buffer)) throw Error('临时文件写入校验失败。');
      ensureClosed(installDir);
      if (sha(fs.readFileSync(target)) !== expectedCurrentHash) throw Error('资源在操作期间发生变化，已停止。');
      fs.renameSync(temp, target);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  };

  if (!fs.existsSync(target)) throw Error('未找到 T3 Code 资源：' + target);
  const warning = signatureWarning();
  if (warning && mode !== 'status') console.warn('提示：' + warning);
  let original = fs.readFileSync(target), currentHash = sha(original), state = readState();
  const patchedByUs = () => state && currentHash === state.patchedSha256;
  let upgradeOriginalHash = null;
  if (mode === 'upgrade') {
    if (patchedByUs()) {
      checkStateTarget(state);
      const backup = fs.readFileSync(backupPath(state.originalSha256));
      if (sha(backup) !== state.originalSha256) throw Error('备份校验失败，未执行升级。');
      original = backup;
      upgradeOriginalHash = state.originalSha256;
    }
    mode = 'apply';
  }
  const { version, commit } = appVersion();
  if (mode === 'status') {
    const status = patchedByUs() ? '已安装中文补丁（T3 Code ' + state.version + '）'
      : original.includes(PATCH_MARKER) ? '资源含有中文补丁痕迹，但没有对应的安装记录'
      : '英文资源（T3 Code ' + version + '），可安装中文补丁';
    console.log(status + '\n资源：' + target + '\n备份和状态目录：' + dataRoot + '\n热更新词典：' + path.join(dataRoot, 'live-extra.tsv') + '\nSHA256：' + currentHash);
    const cfg = readTranslatorCfg();
    if (cfg) printTranslatorSummary(cfg);
  } else if (mode === 'restore') {
    if (!state) throw Error('没有安装记录，未执行恢复。');
    checkStateTarget(state);
    if (currentHash === state.originalSha256) {
      console.log('已经是原始英文资源，无需恢复。');
    } else {
      if (currentHash !== state.patchedSha256) throw Error('资源已更新或被修改。为避免旧备份覆盖新版，未执行恢复。\n若 T3 Code 已自动更新，新版本本身就是英文，无需恢复。');
      ensureClosed(installDir);
      const backup = fs.readFileSync(backupPath(state.originalSha256));
      if (sha(backup) !== state.originalSha256) throw Error('备份校验失败，未执行恢复。');
      swap(backup, currentHash);
      atomicJson(stateFile, { ...state, status: 'restored', restoredAt: new Date().toISOString() });
      console.log('已恢复原始英文资源，SHA256 与安装前完全一致。现在可以正常启动 T3 Code。');
    }
  } else if (!upgradeOriginalHash && patchedByUs()) {
    checkStateTarget(state);
    if (state.dictionarySha256 !== dictionarySha256 || state.rulesSha256 !== rulesSha256) throw Error('词典或翻译规则已更改，请运行 upgrade 重新汉化。');
    console.log('此中文补丁已安装，无需重复操作。');
  } else {
    // Never back up an already-patched archive as if it were the English original.
    if (!upgradeOriginalHash && original.includes(PATCH_MARKER)) throw Error('资源已含有中文补丁，但没有匹配的安装记录，未做修改。请重新安装 T3 Code 后再汉化。');
    const result = localizeArchive(original, rules);
    if (!result.patched) throw Error('没有匹配到可翻译的界面文字，未做修改。');
    const patchedSha256 = sha(result.patched);
    console.log(`扫描完成：T3 Code ${version}，${result.fileCount} 个界面文件，${result.count} 处中文替换。未收录的文字保留英文。`);
    if (result.nativeMessageCount) console.log(`已接入此构建的 ${result.nativeMessageCount} 条原生中文消息，支持动态插值和默认英语模式；此数量不计入上面的静态替换数。`);
    else if (result.nativeStatus && result.nativeStatus !== 'none') console.log('提示：此构建的原生中文消息运行时未接入（' + result.nativeStatus + '），动态消息将暂保留英文，其余界面已尽量汉化。');
    if (result.skipped.length) console.log(`另有 ${result.skipped.length} 个文件无法处理，已保持原样：` + result.skipped.map(s => path.basename(s.path)).join('、'));
    if (result.untranslated?.length) {
      const counts = new Map();
      for (const item of result.untranslated) counts.set(item.base, (counts.get(item.base) || 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([b, n]) => `${b} (${n})`).join('、');
      console.log(`未汉化提醒：检测到 ${result.untranslated.length} 条未收录的界面文案（暂保留英文），主要分布在：${top}。`);
    }
    if (mode === 'apply') {
      ensureClosed(installDir);
      const hadTranslatorCfg = fs.existsSync(translatorCfgFile);
      const { cfg: translatorCfg } = await ensureTranslatorConfig(!hadTranslatorCfg);
      const originalHash = upgradeOriginalHash || currentHash;
      const backup = backupPath(originalHash);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      if (!fs.existsSync(backup)) fs.writeFileSync(backup, original, { flag: 'wx' });
      if (sha(fs.readFileSync(backup)) !== originalHash) throw Error('原始备份校验失败。');
      // Persist recovery information BEFORE touching installed resources.
      const record = {
        status: 'prepared', version, commit, target,
        originalSha256: originalHash, patchedSha256, dictionarySha256, rulesSha256,
        fileCount: result.fileCount, replacementCount: result.count, nativeMessageCount: result.nativeMessageCount || 0,
        reasoningCount: result.reasoningCount || 0,
        untranslatedCount: result.untranslated?.length || 0, preparedAt: new Date().toISOString()
      };
      atomicJson(stateFile, record);
      swap(result.patched, currentHash);
      atomicJson(stateFile, { ...record, status: 'applied', appliedAt: new Date().toISOString() });
      if (result.untranslated?.length) {
        const reportFile = path.join(dataRoot, 'untranslated-latest.tsv');
        fs.writeFileSync(reportFile, result.untranslated.map(u => JSON.stringify(u.value) + '\t' + u.base).join('\n') + '\n');
        console.log('未汉化清单已保存：' + reportFile);
      }
      printTranslatorSummary(translatorCfg);
      console.log('中文补丁已安装。现在可以从原来的快捷方式正常启动 T3 Code。\n备份和状态目录：' + dataRoot);
      console.log(process.env.T3ZH_CLI === '1'
        ? '恢复命令：t3code-zh-cn restore --install-dir ' + JSON.stringify(installDir) + ' --data-dir ' + JSON.stringify(dataRoot) + '\n修改翻译配置：t3code-zh-cn config --data-dir ' + JSON.stringify(dataRoot)
        : '恢复入口：' + path.join(home, '恢复英文.cmd') + '\n修改翻译配置：' + path.join(home, '配置翻译.cmd'));
    } else {
      console.log('只读检查完成，未修改安装资源。\n补丁后 SHA256：' + patchedSha256);
    }
  }
} catch (error) {
  console.error('操作停止：' + error.message);
  process.exitCode = 1;
}
