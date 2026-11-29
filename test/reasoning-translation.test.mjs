import assert from 'node:assert/strict';
import test from 'node:test';
import { translate } from '../lib.mjs';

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
