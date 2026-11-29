import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { sha } from '../lib.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = path.join(root, 'bin', 't3code-zh-CN.mjs');
function run(args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8', env: { ...process.env, ...env }
  });
}
function asar(files) {
  const tree = { files: {} }, parts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const bytes = Buffer.from(content);
    tree.files[name] = { size: bytes.length, offset: String(offset) };
    parts.push(bytes);
    offset += bytes.length;
  }
  const json = Buffer.from(JSON.stringify(tree));
  const payloadSize = Math.ceil((4 + json.length) / 4) * 4;
  const header = Buffer.alloc(12 + payloadSize);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(4 + payloadSize, 4);
  header.writeUInt32LE(payloadSize, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return Buffer.concat([header, ...parts]);
}

test('CLI validates commands and options before accessing an installation', () => {
  assert.equal(run(['--help']).status, 0);
  for (const args of [['bad'], ['apply', '--instal-dir', 'x'], ['check', '--data-dir'], ['status', '--data-dir', 'a', '--data-dir', 'b'], ['config', '--mode', 'badmode'], ['config', '--style', 'badstyle']]) {
    assert.equal(run(args).status, 2);
  }
});

test('config command writes translator mode, style preset, and custom prompt non-interactively', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 't3zh-cfg-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const r1 = run(['config', '--data-dir', temp, '--mode', 'gemini', '--style', 'concise', '--gemini-model', 'gemini-3.8-flash', '--yes']);
  assert.equal(r1.status, 0, r1.stderr);
  const cfg1 = JSON.parse(fs.readFileSync(path.join(temp, 'translator.json'), 'utf8'));
  assert.equal(cfg1.mode, 'gemini');
  assert.equal(cfg1.style, 'concise');
  assert.equal(cfg1.geminiModel, 'gemini-3.8-flash');

  const r2 = run(['config', '--data-dir', temp, '--mode', 'off', '--prompt', '自定义风格', '-y']);
  assert.equal(r2.status, 0, r2.stderr);
  const cfg2 = JSON.parse(fs.readFileSync(path.join(temp, 'translator.json'), 'utf8'));
  assert.equal(cfg2.mode, 'off');
  assert.equal(cfg2.systemPrompt, '自定义风格');

  const r3 = run(['config', '--data-dir', temp, '--prompt', '- lead dash', '-y']);
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'translator.json'), 'utf8')).systemPrompt, '- lead dash');

  const r4 = run(['config', '--data-dir', temp, '--prompt', '', '-y']);
  assert.equal(r4.status, 0, r4.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'translator.json'), 'utf8')).systemPrompt, '');
});

test('missing installation produces an actionable error without a stack trace', () => {
  const result = run(['check', '--install-dir', path.join(root, 'does-not-exist')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /操作停止/);
  assert.doesNotMatch(result.stderr, /at ModuleJob/);
});

test('npm CLI lifecycle keeps backups outside tool files and restores across tool builds', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 't3zh-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const tool = path.join(temp, 'tool'), install = path.join(temp, 'app');
  const data = path.join(temp, 'persistent-data');
  fs.mkdirSync(path.join(tool, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(install, 'resources'), { recursive: true });
  for (const file of ['patch.mjs', 'lib.mjs', 'vendor/babel-parser.cjs']) {
    fs.copyFileSync(path.join(root, file), path.join(tool, file));
  }
  // Fixture isolates archive/backup behavior from OS process enumeration.
  fs.writeFileSync(path.join(tool, 'platform.mjs'), `
    import path from 'node:path';
    export const detectInstallDir = value => value;
    export const resourcesDir = value => path.join(value, 'resources');
    export const ensureClosed = () => {};
    export const signatureWarning = () => null;
  `);
  const assets = 'apps/server/dist/client/assets/';
  const source = 'const ui = {title: "Hello"};';
  const original = asar({ [assets + 'ui-AbCd1234.js']: source, 'untouched.txt': 'keep me' });
  const target = path.join(install, 'resources', 'server.asar');
  const json = (name, value) => fs.writeFileSync(path.join(tool, name), JSON.stringify(value));
  json('zh-CN.json', { Hello: '你好' });
  for (const file of ['context-translations.json', 'literal-overrides.json', 'display-maps.json', 'formatter-labels.json']) json(file, {});
  fs.writeFileSync(target, original);
  fs.writeFileSync(path.join(install, 'resources', 'app.asar'), asar({ 'package.json': JSON.stringify({ version: '0.1.8', t3codeCommitHash: 'fixture' }) }));
  const env = { T3ZH_HOME: tool, T3ZH_DATA_DIR: data };
  const invoke = command => run([command, '--install-dir', install], env);
  const success = command => {
    const result = invoke(command);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  success('check');
  assert.deepEqual(fs.readFileSync(target), original);
  assert.equal(fs.existsSync(data), false);
  assert.match(success('apply'), /t3code-zh-cn restore/);
  const patched = fs.readFileSync(target);
  assert.notDeepEqual(patched, original);
  assert.equal(fs.existsSync(path.join(tool, 'state.json')), false);
  assert.match(success('status'), /已安装中文补丁/);
  success('apply');
  assert.deepEqual(fs.readFileSync(target), patched);
  json('zh-CN.json', { Hello: '您好' });
  assert.equal(invoke('apply').status, 1);
  success('upgrade');
  assert.notDeepEqual(fs.readFileSync(target), patched);
  success('restore');
  assert.deepEqual(fs.readFileSync(target), original);
  success('restore');
  success('apply');
  fs.writeFileSync(target, 'updated by app installer');
  assert.equal(invoke('restore').status, 1);
  assert.equal(fs.readFileSync(target, 'utf8'), 'updated by app installer');
  fs.writeFileSync(target, patched);
  // Use the recorded patched bytes so the restore reaches backup verification.
  const state = JSON.parse(fs.readFileSync(path.join(data, 'state.json'), 'utf8'));
  state.patchedSha256 = sha(patched);
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify(state));
  fs.writeFileSync(path.join(data, 'backups', sha(original) + '.server.asar'), 'corrupt');
  assert.equal(invoke('restore').status, 1);
  assert.deepEqual(fs.readFileSync(target), patched);
});

test('any T3 Code build is localized: known text translated, unknown text kept in English', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 't3zh-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const tool = path.join(temp, 'tool'), install = path.join(temp, 'app'), data = path.join(temp, 'data');
  fs.mkdirSync(path.join(tool, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(install, 'resources'), { recursive: true });
  for (const file of ['patch.mjs', 'lib.mjs', 'vendor/babel-parser.cjs']) fs.copyFileSync(path.join(root, file), path.join(tool, file));
  fs.writeFileSync(path.join(tool, 'platform.mjs'), `
    import path from 'node:path';
    export const detectInstallDir = value => value;
    export const resourcesDir = value => path.join(value, 'resources');
    export const ensureClosed = () => {};
    export const signatureWarning = () => null;
  `);
  const json = (name, value) => fs.writeFileSync(path.join(tool, name), JSON.stringify(value));
  json('zh-CN.json', { Hello: '你好', Light: '浅色' });
  json('display-maps.json', { theme: [[['light', 'Light']]] });
  for (const file of ['context-translations.json', 'literal-overrides.json', 'formatter-labels.json']) json(file, {});
  const assets = 'apps/server/dist/client/assets/';
  const target = path.join(install, 'resources', 'server.asar');
  const install_ = (version, files) => {
    fs.writeFileSync(target, asar(files));
    fs.writeFileSync(path.join(install, 'resources', 'app.asar'), asar({ 'package.json': JSON.stringify({ version, t3codeCommitHash: 'c' + version }) }));
  };
  const env = { T3ZH_HOME: tool, T3ZH_DATA_DIR: data };
  const success = command => {
    const result = run([command, '--install-dir', install], env);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const chunk = () => archiveText(fs.readFileSync(target));
  install_('1.0.0', { [assets + 'theme-AAAAAAAA.js']: 'const m = {light: "Light"}; const u = {title: "Hello"};' });
  success('apply');
  assert.match(chunk(), /light: "浅色"/);
  // The app updater replaces the archive with an unseen build; chunk hashes and text changed.
  install_('2.0.0', {
    [assets + 'theme-BBBBBBBB.js']: 'const x = 1; const m = {light: "Light"};',
    [assets + 'new-CCCCCCCC.js']: 'const u = {title: "Hello"}; const v = {title: "Brand new feature"};',
    [assets + 'broken-DDDDDDDD.js']: 'this is not javascript {'
  });
  const updated = fs.readFileSync(target);
  assert.match(success('status'), /英文资源（T3 Code 2\.0\.0）/);
  const applyOut = success('apply');
  assert.match(applyOut, /1 个文件无法处理/);
  assert.match(applyOut, /未汉化提醒：检测到 1 条未收录的界面文案.*new \(1\)/);
  assert.match(fs.readFileSync(path.join(data, 'untranslated-latest.tsv'), 'utf8'), /"Brand new feature"\tnew/);
  const text = chunk();
  assert.match(text, /light: "浅色"/);
  assert.match(text, /title: "你好"/);
  assert.match(text, /Brand new feature/);
  assert.match(text, /this is not javascript \{/);
  success('restore');
  assert.deepEqual(fs.readFileSync(target), updated);
  // An archive that already carries the patch but has no install record is never backed up as original.
  fs.rmSync(data, { recursive: true });
  install_('3.0.0', { [assets + 'x-EEEEEEEE.js']: 'const __t3zhCommandLabels = {}; const u = {title: "Hello"};' });
  assert.equal(run(['apply', '--install-dir', install], env).status, 1);
});

function archiveText(buffer) {
  return buffer.subarray(16 + buffer.readUInt32LE(12)).toString('utf8');
}
