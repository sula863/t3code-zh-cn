import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { archive, localizeArchive, translate } from '../lib.mjs';

test('reasoning render sites are wrapped without altering normal markdown calls and filenames stay masked', () => {
  const source = `
import * as $ from "react";
import { jsx as _jsx } from "react/jsx-runtime";
function Md({ text }) { return text; }
function Wh(label) { return label; }
function Panel({ entry, msg, o }) {
  const [s] = $.useState(0);
  $.useEffect(() => {}, []);
  const a = (0, _jsx)(Md, { inline: !0, text: entry.detail, extensions: Wh(\`Thought\`) });
  const b = (0, _jsx)(Md, { inline: !0, text: entry.detail, extensions: Wh(\`Thinking\`) });
  const c = o.type === \`reasoning\` && o.text ? (0, _jsx)(Md, { text: o.text }) : null;
  const d = (0, _jsx)(Md, { text: msg.text });
  return [s, a, b, c, d];
}
function Qh({ entries }) {
  const list = entries.map(e => (0, _jsx)(Md, { text: e.detail ?? \`\`, streamingId: e.id, isStreaming: !1 }, e.id));
  return (0, _jsx)(\`div\`, { followLive: !1, children: list });
}
`;
  const result = translate(source, {}, [], [], null, { translateReasoning: true });
  assert.match(result.output, /function __t3zhReasoningMd\(props\)/);
  assert.match(result.output, /\(0, _jsx\)\(__t3zhReasoningMd, \{ inline: !0, text: entry\.detail, extensions: Wh\(`Thought`\)/);
  assert.match(result.output, /\(0, _jsx\)\(__t3zhReasoningMd, \{ inline: !0, text: entry\.detail, extensions: Wh\(`Thinking`\)/);
  assert.match(result.output, /o\.type === `reasoning` && o\.text \? \(0, _jsx\)\(__t3zhReasoningMd, \{ text: o\.text \}\) : null/);
  assert.match(result.output, /function Qh\(\{ entries \}\) \{\s*const list = entries\.map\(e => \(0, _jsx\)\(__t3zhReasoningMd, \{ text: e\.detail/);
  // Normal assistant markdown message must remain untouched.
  assert.match(result.output, /const d = \(0, _jsx\)\(Md, \{ text: msg\.text \}\);/);

  // Verify masking preserves code spans, paths, and filenames verbatim.
  const maskMatch = result.output.match(/function __t3zhMask\(s\)\{[^\n]+\}/);
  const unmaskMatch = result.output.match(/function __t3zhUnmask\(s,k\)\{[^\n]+\}/);
  assert.ok(maskMatch && unmaskMatch);
  const fn = new Function(`${maskMatch[0]}; ${unmaskMatch[0]}; return { __t3zhMask, __t3zhUnmask };`);
  const { __t3zhMask, __t3zhUnmask } = fn();
  const sample = 'Checking `lib.mjs` and E:/CodexData/state.json for server.asar.';
  const masked = __t3zhMask(sample);
  assert.doesNotMatch(masked.text, /lib\.mjs|state\.json|server\.asar/);
  assert.equal(__t3zhUnmask(masked.text, masked.slots), sample);
});

test('non-reasoning modules or incompatible structures are left untouched without throwing', () => {
  const plain = 'import * as R from "react"; export function App() { const [x] = R.useState(0); return x; }';
  const result = translate(plain, {}, [], [], null, { translateReasoning: true });
  assert.equal(result.edits.length, 0);
  assert.equal(result.output, plain);
});

test('hotReload injects extra.js script, server route handler, and runtime fallback lookups', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 't3zh-hot-'));
  const extra = path.join(temp, 'extra.tsv');
  fs.writeFileSync(extra, 'Brand new\t全新功能\n');
  const assets = 'apps/server/dist/client/assets/';
  const files = {
    'apps/server/dist/client/index.html': '<!doctype html><html><head><script type="module" src="/assets/index.js"></script></head></html>',
    'apps/server/dist/server-AAAABBBB.mjs': '#!/usr/bin/env node\nfunction guardHttpResponseWriteErrors(server, onError) { return server; }\n',
    [assets + 'ui-AbCd1234.js']: 'const x = { title: "Brand new", label: "Known" };'
  };
  const tree = { files: {} }, parts = [];
  let offset = 0;
  function put(p, buf) {
    const segs = p.split('/');
    let cur = tree.files;
    for (let i = 0; i < segs.length - 1; i++) {
      cur[segs[i]] ??= { files: {} };
      cur = cur[segs[i]].files;
    }
    cur[segs.at(-1)] = { size: buf.length, offset: String(offset) };
    parts.push(buf);
    offset += buf.length;
  }
  for (const [p, s] of Object.entries(files)) put(p, Buffer.from(s));
  const json = Buffer.from(JSON.stringify(tree)), payload = Math.ceil((4 + json.length) / 4) * 4;
  const header = Buffer.alloc(12 + payload);
  [4, 4 + payload, payload, json.length].forEach((n, i) => header.writeUInt32LE(n, i * 4));
  json.copy(header, 16);
  const res = localizeArchive(Buffer.concat([header, ...parts]), {
    dict: { Known: '已知' }, literalOverrides: {}, displayMaps: {}, formatters: {}, contextTranslations: {},
    hotExtraPaths: [extra], translatorConfigPath: path.join(temp, 'translator.json')
  });
  assert.ok(res.patched);
  const out = archive(res.patched);
  assert.match(out.read('apps/server/dist/client/index.html').toString(), /<script src="\/__t3zh\/extra\.js"><\/script>/);
  const srv = out.read('apps/server/dist/server-AAAABBBB.mjs').toString();
  assert.ok(srv.startsWith('#!/usr/bin/env node\nimport * as __t3zhFs'));
  assert.match(srv, /__t3zhHandleReq/);
  const ui = out.read(assets + 'ui-AbCd1234.js').toString();
  assert.match(ui, /label: "已知"/);
  assert.match(ui, /__t3zhHotDict\?\.\["Brand new"\]\?\?"Brand new"/);
  fs.rmSync(temp, { recursive: true, force: true });
});
