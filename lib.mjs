import crypto from 'node:crypto';
import parser from './vendor/babel-parser.cjs';

export const TRANSLATION_MODES = {
  free: { label: '免费自动翻译（免配置，内置术语纠偏）' },
  gemini: { label: 'Gemini 大模型 API（翻译最自然，需自备 Key）' },
  openai: { label: 'OpenAI 兼容接口（DeepSeek / SiliconFlow / Ollama 等）' },
  off: { label: '关闭思考过程翻译（仅汉化固定界面）' }
};

export const TRANSLATION_STYLES = {
  plain: {
    label: '简洁直白（默认，忠实原意、清楚好懂）',
    prompt: '请将这段英文工作思考内容翻译成简洁、直白、好懂的简体中文。要求：1) 忠实保留原意，用清楚自然的日常中文表达，不要生硬的直译腔，也不要刻意套用过度随意的网络口语；2) 保留文件名、路径、命令参数、代码标识符、反引号内容以及常见英文缩写（如 API、UI、JSON、Git）；3) 只输出译文，不要加额外解释。'
  },
  colloquial: {
    label: '接地气大白话（像同事口头汇报）',
    prompt: '请把下面这段英文工作记录翻成极简、接地气的中文大白话，就像同事在旁边直接口头告诉你他正在干嘛。要求：1) 用日常口语短句，不要翻译腔和书面长难句；2) 保留文件名、路径、命令和常用英文简称；3) 只输出译文，不要加额外解释。'
  },
  concise: {
    label: '超精简要点（1~2 句概括核心动作）',
    prompt: '请把下面这段英文工作思考提炼翻译为1到2句极简中文要点，直接说清在查什么、准备做什么或结论是什么。保留关键文件名、路径和英文缩写，不加任何前缀或解释。'
  },
  technical: {
    label: '专业准确（保留完整技术细节与严谨表述）',
    prompt: '请将这段英文工作思考内容准确翻译为专业、规范的简体中文技术表述。保留所有文件名、路径、命令、变量名和英文技术术语，保持严谨逻辑，只输出译文，不加额外说明。'
  }
};

export function defaultTranslatorConfig(overrides = {}) {
  return {
    mode: 'free',
    style: 'plain',
    geminiApiKey: '',
    geminiModel: 'gemini-3.8-flash',
    openaiBaseUrl: '',
    openaiApiKey: '',
    openaiModel: '',
    systemPrompt: '',
    ...overrides
  };
}

export const sha = b => crypto.createHash('sha256').update(b).digest('hex');
export function archive(buffer) {
  const headerSize = buffer.readUInt32LE(4);
  const tree = JSON.parse(buffer.subarray(16, 16 + buffer.readUInt32LE(12)));
  const entries = [];
  function visit(dir, prefix = '') {
    for (const [name, entry] of Object.entries(dir.files || {})) {
      const path = prefix + name;
      if (entry.files) visit(entry, path + '/');
      else entries.push({ path, entry });
    }
  }
  visit(tree);
  const read = path => {
    const e = entries.find(x => x.path === path)?.entry;
    if (!e || e.unpacked || e.link) throw Error('Unsupported archive entry: ' + path);
    return buffer.subarray(8 + headerSize + Number(e.offset), 8 + headerSize + Number(e.offset) + e.size);
  };
  return { tree, entries, read };
}

export function rebuild(original, replacements) {
  const a = archive(original), parts = [];
  let offset = 0;
  for (const { path, entry } of a.entries) {
    if (entry.unpacked || entry.link) continue;
    const bytes = replacements.get(path) ?? a.read(path);
    entry.offset = String(offset);
    entry.size = bytes.length;
    offset += bytes.length;
    parts.push(bytes);
    if (replacements.has(path)) {
      const blockSize = entry.integrity?.blockSize || 4194304;
      const blocks = [];
      for (let i = 0; i < bytes.length; i += blockSize) blocks.push(sha(bytes.subarray(i, i + blockSize)));
      entry.integrity = { algorithm: 'SHA256', hash: sha(bytes), blockSize, blocks };
    }
  }
  const json = Buffer.from(JSON.stringify(a.tree));
  const payloadSize = Math.ceil((4 + json.length) / 4) * 4;
  const header = Buffer.alloc(8 + 4 + payloadSize);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(4 + payloadSize, 4);
  header.writeUInt32LE(payloadSize, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return Buffer.concat([header, ...parts]);
}

const uiKeys = new Set(['children', 'title', 'description', 'placeholder', 'label', 'tooltip', 'aria-label', 'aria-description', 'emptyMessage', 'loadingText', 'message', 'detail', 'heading', 'actionLabel', 'confirmLabel', 'triggerLabel', 'detailLabel', 'subtitle', 'buttonLabel', 'cancelLabel', 'submitLabel', 'emptyText', 'errorMessage', 'successMessage']);
// Resolve the native message catalog without executing application code. Only
// hashed keys and static strings (including top-level string aliases) qualify.
function catalogNodes(ast) {
  const bindings = new Map();
  for (const statement of ast.program.body) {
    if (statement.type === 'VariableDeclaration') {
      for (const declaration of statement.declarations) {
        if (declaration.id.type === 'Identifier') bindings.set(declaration.id.name, declaration.init);
      }
    }
  }
  let catalog;
  for (const statement of ast.program.body) {
    if (statement.type === 'ExportDefaultDeclaration') catalog = statement.declaration;
    if (statement.type === 'ExportNamedDeclaration') {
      for (const specifier of statement.specifiers) {
        if ((specifier.exported?.name ?? specifier.exported?.value) === 'default') catalog = bindings.get(specifier.local.name);
      }
    }
  }
  if (catalog?.type === 'Identifier') catalog = bindings.get(catalog.name);
  if (catalog?.type !== 'ObjectExpression' || !catalog.properties.length || !catalog.properties.every(p =>
    p.type === 'ObjectProperty' && !p.computed && /^[a-f0-9]{16}$/.test(p.key.name ?? p.key.value))) return new Map();
  const nodes = new Map();
  for (const property of catalog.properties) {
    const value = property.value.type === 'Identifier' ? bindings.get(property.value.name) : property.value;
    if (value?.type === 'StringLiteral' || value?.type === 'TemplateLiteral' && value.expressions.length === 0) nodes.set(property.key.name ?? property.key.value, value);
  }
  return nodes;
}

function walkAst(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'extra', 'comments', 'tokens'].includes(key)) continue;
    if (Array.isArray(value)) for (const child of value) walkAst(child, fn);
    else if (value && typeof value === 'object') walkAst(value, fn);
  }
}

// 0.1.11 centralizes UI messages here. Keep source messages, hashes, variable
// values and account preferences intact; choose Chinese only at display time.
function nativeRuntimeEdits(source, catalogImport) {
  const ast = parser.parse(source, {sourceType:'module'});
  const functions = ast.program.body.filter(n => n.type === 'FunctionDeclaration');
  const plain = functions.filter(fn => {
    let match = false;
    walkAst(fn.body, n => { if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name === 'lookupTranslation') match = true; });
    return match && fn.params[0]?.type === 'Identifier' && fn.params[1]?.type === 'AssignmentPattern' && fn.params[1].left.type === 'Identifier';
  });
  const react = functions.filter(fn => fn.params.length === 1 && fn.params[0].type === 'ObjectPattern' &&
    ['source','target','options','sourceLocale'].every(key => fn.params[0].properties.some(p => p.key?.name === key && p.value?.type === 'Identifier')));
  const hashes = new Set();
  walkAst(ast, n => {
    if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || n.arguments.length !== 2 || n.arguments[1].type !== 'ObjectExpression') return;
    const properties = n.arguments[1].properties;
    if (properties.some(p => p.type === 'SpreadElement') && properties.some(p => (p.key?.name ?? p.key?.value) === '$format' && (p.value?.value === 'ICU' || p.value?.quasis?.[0]?.value.cooked === 'ICU'))) hashes.add(n.callee.name);
  });
  if (plain.length !== 1 || react.length !== 1 || hashes.size !== 1) throw Error('原生消息函数结构不匹配，未修改消息运行时');
  const fn = plain[0], value = fn.params[0].name, options = fn.params[1].left.name;
  const decoders = fn.body.body.filter(n => n.type === 'VariableDeclaration').flatMap(n => n.declarations).filter(n =>
    n.init?.type === 'CallExpression' && n.init.callee.type === 'Identifier' && n.init.arguments.length === 1 && n.init.arguments[0].name === value);
  const returnNode = fn.body.body.find(n => n.type === 'ReturnStatement')?.argument;
  const reactReturn = react[0].body.body.find(n => n.type === 'ReturnStatement')?.argument;
  if (decoders.length !== 1 || returnNode?.type !== 'ConditionalExpression' || returnNode.consequent?.callee?.type !== 'Identifier' ||
    returnNode.consequent.callee.name !== returnNode.alternate?.callee?.name || reactReturn?.type !== 'ConditionalExpression' || reactReturn.alternate?.callee?.type !== 'Identifier') throw Error('原生消息格式化函数不匹配');
  const decode = decoders[0].init.callee.name, format = returnNode.consequent.callee.name, hash = [...hashes][0];
  const prefix = '__t3zhCommandLabelsNative';
  if (source.includes(prefix)) throw Error('消息运行时已含有中文补丁');
  const catalog = prefix + 'Catalog', lookup = prefix + 'Lookup';
  const initialization = 'import ' + catalog + ' from ' + JSON.stringify(catalogImport) + ';\n' +
    'function ' + lookup + '(source,options={}){if(typeof source!=="string")return;let key;try{key=' + hash + '(source,{$format:"ICU",...options});}catch{}const hot=globalThis.__t3zhHotDict;if(hot){const hk=key&&typeof hot["#"+key]==="string"?hot["#"+key]:typeof hot[source]==="string"?hot[source]:undefined;if(hk!==undefined)return {text:hk,hot:!0};}if(key&&Object.prototype.hasOwnProperty.call(' + catalog + ',key)&&typeof ' + catalog + '[key]==="string")return {text:' + catalog + '[key],hot:!1};}\n';
  const plainCode = 'const ' + prefix + 'Meta=' + decode + '(' + value + '),' + prefix + 'Options=typeof ' + prefix + 'Meta?.$_source==="string"?' + prefix + 'Meta:' + options + ',' + prefix + 'Source=typeof ' + prefix + 'Meta?.$_source==="string"?' + prefix + 'Meta.$_source:' + value + ',' + prefix + 'Res=' + lookup + '(' + prefix + 'Source,' + prefix + 'Options);if(' + prefix + 'Res!==undefined){try{return ' + format + '(' + prefix + 'Res.text,{...' + prefix + 'Options,$locale:"zh",$_fallback:' + prefix + 'Source});}catch{if(' + prefix + 'Res.hot)try{const ' + prefix + 'K=' + hash + '(' + prefix + 'Source,{$format:"ICU",...' + prefix + 'Options});if(Object.prototype.hasOwnProperty.call(' + catalog + ',' + prefix + 'K))return ' + format + '(' + catalog + '[' + prefix + 'K],{...' + prefix + 'Options,$locale:"zh",$_fallback:' + prefix + 'Source});}catch{}}}';
  const fields = Object.fromEntries(react[0].params[0].properties.map(p => [p.key.name,p.value.name]));
  const reactCode = 'const ' + prefix + 'Res=' + lookup + '(' + fields.source + ',' + fields.options + ');if(' + prefix + 'Res!==undefined){try{return ' + reactReturn.alternate.callee.name + '(' + prefix + 'Res.text,{...' + fields.options + ',$locale:"zh",$_fallback:' + fields.source + '});}catch{if(' + prefix + 'Res.hot)try{const ' + prefix + 'K=' + hash + '(' + fields.source + ',{$format:"ICU",...' + fields.options + '});if(Object.prototype.hasOwnProperty.call(' + catalog + ',' + prefix + 'K))return ' + reactReturn.alternate.callee.name + '(' + catalog + '[' + prefix + 'K],{...' + fields.options + ',$locale:"zh",$_fallback:' + fields.source + '});}catch{}}}';
  return [{start:0,end:0,replacement:initialization},{start:fn.body.start+1,end:fn.body.start+1,replacement:plainCode},{start:react[0].body.start+1,end:react[0].body.start+1,replacement:reactCode}];
}

export function candidates(source, literalAllowList = [], displayMaps = [], { localeCatalog = false } = {}) {
  const ast = parser.parse(source, { sourceType: 'module' });
  const result = [];
  const approved = new Set(literalAllowList);
  const catalogStrings = localeCatalog ? new Set(catalogNodes(ast).values()) : new Set();
  // Display maps are matched by exact content so they survive bundle offsets changing between versions.
  const approvedMaps = new Set(displayMaps.map(entries => JSON.stringify(entries)));
  const mapSizes = new Set(displayMaps.map(entries => entries.length));
  function visit(node, eligible = false) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ObjectExpression' && mapSizes.has(node.properties.length)) {
      const strings = node.properties.map(p => [p.key?.name ?? p.key?.value, p.value?.type === 'StringLiteral' ? p.value.value : p.value?.type === 'TemplateLiteral' && !p.value.expressions.length ? p.value.quasis[0].value.cooked : null]);
      if (approvedMaps.has(JSON.stringify(strings))) {
        for (const p of node.properties) visit(p.value, true);
        return;
      }
    }
    if (node.type === 'StringLiteral' || node.type === 'TemplateLiteral') {
      const dynamic = node.type === 'TemplateLiteral' && node.expressions.length > 0;
      const value = node.type === 'StringLiteral' ? node.value : node.quasis.map((q, i) => (q.value.cooked ?? q.value.raw) + (i < node.expressions.length ? '${' + i + '}' : '')).join('');
      if ((eligible || approved.has(value) || catalogStrings.has(node)) && value && /[A-Za-z]/.test(value)) {
        result.push({ start: node.start, end: node.end, value, isLiteral: node.type === 'StringLiteral', eligible: Boolean(eligible), ...(dynamic ? { expressions: node.expressions.map(e => source.slice(e.start, e.end)) } : {}) });
      }
      return;
    }
    if (node.type === 'ObjectProperty') {
      const key = node.key.name ?? node.key.value;
      visit(node.value, !node.computed && (uiKeys.has(key) || (typeof key === 'string' && key.startsWith('/settings/'))));
      return;
    }
    // Only follow display branches, never tests, calls, functions, or object keys.
    if (eligible && node.type === 'ConditionalExpression') {
      visit(node.consequent, true); visit(node.alternate, true); return;
    }
    if (eligible && node.type === 'ArrayExpression') {
      for (const child of node.elements) visit(child, true);
      return;
    }
    if (eligible && node.type === 'LogicalExpression') {
      visit(node.right, true); return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'extra', 'comments', 'tokens'].includes(key)) continue;
      if (Array.isArray(value)) for (const child of value) visit(child, false);
      else if (value && typeof value === 'object') visit(value, false);
    }
  }
  visit(ast);
  return result;
}
// Wrap reasoning markdown render sites with debounced, cached client-side translation.
function reasoningTranslationEdits(source) {
  if (!source.includes('`reasoning`') || !source.includes('`Thought`') || source.includes('__t3zhReasoningMd')) return [];
  const ast = parser.parse(source, { sourceType: 'module' });
  const reactIds = new Set();
  const jsxSites = [];
  let mdComp = null, jsxCallee = null;
  function walk(node, inReasoningScope) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'MemberExpression' && !node.computed && node.object?.type === 'Identifier' && (node.property?.name === 'useState' || node.property?.name === 'useEffect')) {
      reactIds.add(node.object.name);
    }
    if (node.type === 'FunctionDeclaration') {
      const fnText = source.slice(node.start, node.end);
      const isReasoningFn = fnText.includes('followLive') && fnText.includes('streamingId') && fnText.includes('.detail');
      walk(node.body, inReasoningScope || isReasoningFn);
      return;
    }
    if (node.type === 'CallExpression' && node.arguments.length >= 2 && node.arguments[0]?.type === 'Identifier' && node.arguments[1]?.type === 'ObjectExpression') {
      const calleeText = source.slice(node.callee.start, node.callee.end);
      if (calleeText.includes('jsx')) {
        const props = node.arguments[1];
        const hasTextProp = props.properties.some(p => p.type === 'ObjectProperty' && !p.computed && (p.key?.name ?? p.key?.value) === 'text');
        const extProp = props.properties.find(p => p.type === 'ObjectProperty' && !p.computed && (p.key?.name ?? p.key?.value) === 'extensions');
        const extText = extProp ? source.slice(extProp.value.start, extProp.value.end) : '';
        const isReasoningExt = extText.includes('(`Thought`)') || extText.includes('(`Thinking`)') || extText.includes('("Thought")') || extText.includes('("Thinking")');
        if (hasTextProp && (isReasoningExt || inReasoningScope)) {
          const name = node.arguments[0].name;
          if (!mdComp) mdComp = name;
          if (!jsxCallee) jsxCallee = calleeText;
          if (mdComp === name) jsxSites.push(node.arguments[0]);
        }
      }
    }
    if (node.type === 'ConditionalExpression') {
      const testText = source.slice(node.test.start, node.test.end);
      const isReasoningCond = /===\s*['"`]reasoning['"`]/.test(testText) && testText.includes('.text');
      walk(node.test, false);
      walk(node.consequent, inReasoningScope || isReasoningCond);
      walk(node.alternate, inReasoningScope);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'extra', 'comments', 'tokens'].includes(key)) continue;
      if (Array.isArray(value)) for (const child of value) walk(child, inReasoningScope);
      else if (value && typeof value === 'object') walk(value, inReasoningScope);
    }
  }
  walk(ast, false);
  if (reactIds.size !== 1 || !mdComp || !jsxCallee || !jsxSites.length) return [];
  const reactId = [...reactIds][0];
  const lastImport = ast.program.body.filter(n => n.type === 'ImportDeclaration').at(-1);
  const insertPos = lastImport ? lastImport.end : 0;
  const helper = `
const __t3zhRC=new Map(),__t3zhRP=new Map(),__t3zhSK="t3zh:rc:v2";
try{if(typeof localStorage<"u"){const d=JSON.parse(localStorage.getItem(__t3zhSK)||"[]");if(Array.isArray(d))for(const[k,v]of d)if(typeof k==="string"&&typeof v==="string")__t3zhRC.set(k,v);}}catch{}
function __t3zhRev(){return typeof globalThis.__t3zhCfgRev==="string"?globalThis.__t3zhCfgRev:"";}
function __t3zhSave(k,v){if(__t3zhRC.size>=200)__t3zhRC.delete(__t3zhRC.keys().next().value);__t3zhRC.set(k,v);try{if(typeof localStorage<"u")localStorage.setItem(__t3zhSK,JSON.stringify([...__t3zhRC.entries()].slice(-200)));}catch{}}
function __t3zhMask(s){let pfx="T3MK";while(s.includes(pfx))pfx+="Z";const k=[],p=/\`[^\`]+\`|(?:[A-Za-z]:[\\\\/]|[.]{1,2}[\\\\/])?[A-Za-z0-9_.-]+(?:[\\\\/][A-Za-z0-9_.-]+)+|\\b[A-Za-z0-9_-]+\\.(?:mjs|cjs|js|ts|tsx|jsx|json|tsv|md|ps1|cmd|sh|asar|exe|log|png|html|css|yml|yaml|txt)\\b|--[a-z0-9-]+/gi;return{pfx,text:s.replace(p,m=>{const t=pfx+k.length+"X";k.push(m);return t;}),slots:k};}
function __t3zhUnmask(s,k,pfx="T3MK"){return s.replace(new RegExp(pfx+"(\\\\d+)X","gi"),(m,i)=>k[Number(i)]??m);}
async function __t3zhTrChunk(q){if(typeof location<"u"&&/^https?:/.test(location.protocol)){try{const r=await fetch("/__t3zh/translate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({q}),signal:AbortSignal.timeout(10000)});if(!r.ok)return null;const j=await r.json();return j?.status==="translated"&&typeof j.text==="string"&&j.text.trim()?j.text:null;}catch{return null;}}const m=__t3zhMask(q);try{const r=await fetch("https://aidemo.youdao.com/trans",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({q:m.text,from:"en",to:"zh-CHS"}),signal:AbortSignal.timeout(6000)});if(r.ok){const j=await r.json();if(Array.isArray(j?.translation)&&j.translation[0])return __t3zhUnmask(j.translation.join("\\n"),m.slots,m.pfx);}}catch{}try{const r=await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q="+encodeURIComponent(m.text),{signal:AbortSignal.timeout(6000)});if(r.ok){const j=await r.json();if(Array.isArray(j?.[0]))return __t3zhUnmask(j[0].map(x=>x?.[0]||"").join(""),m.slots,m.pfx);}}catch{}return null;}
function __t3zhSplitLong(ln,max=450){const out=[];for(const sent of ln.split(/(?<=[.!?])\\s+/)){if(sent.length<=max){out.push(sent);continue;}let b="";for(const w of sent.split(/(\\s+)/)){if(b&&b.length+w.length>max){out.push(b.trim());b=w;}else b+=w;if(b.length>max){while(b.length>max){out.push(b.slice(0,max));b=b.slice(max);}}}if(b.trim())out.push(b.trim());}return out;}
function __t3zhTr(raw){const rev=__t3zhRev(),ck=rev+"::"+raw;if(__t3zhRC.has(ck))return Promise.resolve(__t3zhRC.get(ck));if(__t3zhRP.has(ck))return __t3zhRP.get(ck);const p=(async()=>{const segs=[];for(const ln of raw.split("\\n")){if(ln.length<=450)segs.push(ln);else segs.push(...__t3zhSplitLong(ln,450));}const parts=[];let buf="";for(const ln of segs){if(buf&&buf.length+ln.length+1>450){parts.push(buf);buf=ln;}else buf=buf?buf+"\\n"+ln:ln;}if(buf)parts.push(buf);const out=[];for(const pt of parts){if(!/[A-Za-z]{3,}/.test(pt)){out.push(pt);continue;}const t=await __t3zhTrChunk(pt);if(!t)return null;out.push(t);}const res=out.join("\\n");__t3zhSave(ck,res);return res;})().finally(()=>__t3zhRP.delete(ck));__t3zhRP.set(ck,p);return p;}
function __t3zhReasoningMd(props){const raw=props?.text,rev=__t3zhRev(),disabled=globalThis.__t3zhReasoningEnabled===!1||(typeof localStorage<"u"&&localStorage.getItem("t3zh:translate-reasoning")==="0"),need=!disabled&&typeof raw==="string"&&raw.trim().length>12&&/[A-Za-z]{3,}/.test(raw)&&((raw.match(/[\\u4e00-\\u9fff]/g)?.length||0)/raw.length)<0.25,ck=rev+"::"+raw,[zh,setZh]=${reactId}.useState(()=>{const h=need?__t3zhRC.get(ck):null;return h?{raw,rev,text:h}:null;});${reactId}.useEffect(()=>{if(!need){setZh(null);return;}const hit=__t3zhRC.get(ck);if(hit){setZh({raw,rev,text:hit});return;}let stop=!1;const timer=setTimeout(()=>{__t3zhTr(raw).then(res=>{if(!stop&&res)setZh({raw,rev,text:res});});},props?.isStreaming?1200:250);return()=>{stop=!0;clearTimeout(timer);};},[raw,rev,need,props?.isStreaming]);const shown=need&&zh&&zh.raw===raw&&zh.rev===rev?zh.text:raw;return (${jsxCallee})(${mdComp},Object.assign({},props,{text:shown}));}
`;
  return [{ start: insertPos, end: insertPos, replacement: helper }, ...jsxSites.map(n => ({ start: n.start, end: n.end, replacement: '__t3zhReasoningMd' }))];
}

// Chunk file names carry a content hash (e.g. "SettingsPanels-BNss_vkZ.js"); rules are keyed by the stable part.
export const chunkBase = file => file.split('/').pop().replace(/-[A-Za-z0-9_-]{8}\.js$/, '');
export function translate(source, dictionary, literalAllowList = [], displayMaps = [], formatter = null, options = {}) {
  const allCandidates = candidates(source, literalAllowList, displayMaps, options);
  const edits = allCandidates.filter(e => Object.hasOwn(dictionary, e.value));
  const untranslated = allCandidates.filter(e => !Object.hasOwn(dictionary, e.value)).map(e => e.value);
  if (options.hotReload && !options.localeCatalog) {
    for (const e of allCandidates) {
      if (e.isLiteral && e.eligible && !e.expressions && !Object.hasOwn(dictionary, e.value)) {
        const k = JSON.stringify(e.value);
        edits.push({ start: e.start, end: e.end, replacement: `(globalThis.__t3zhHotDict?.[${k}]??${k})` });
      }
    }
  }
  if (options.nativeCatalogImport) edits.push(...nativeRuntimeEdits(source, options.nativeCatalogImport));
  const reasoningEdits = options.translateReasoning ? reasoningTranslationEdits(source) : [];
  if (reasoningEdits.length) edits.push(...reasoningEdits);
  if (formatter) {
    const ast = parser.parse(source, { sourceType: 'module' });
    const targets = ast.program.body.filter(n => n.type === 'FunctionDeclaration' && n.id?.name === formatter.functionName);
    if (targets.length !== 1 || targets[0].params.length !== 1 || targets[0].params[0].name !== formatter.argument) throw Error('显示名称函数不匹配');
    const pos = targets[0].body.start + 1;
    const prefix = 'const ' + PATCH_MARKER + '=' + JSON.stringify(formatter.labels) + ';if(Object.prototype.hasOwnProperty.call(' + PATCH_MARKER + ',' + formatter.argument + '))return ' + PATCH_MARKER + '[' + formatter.argument + '];';
    edits.push({ start: pos, end: pos, replacement: prefix });
  }
  let output = source;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    let replacement = e.replacement ?? JSON.stringify(dictionary[e.value]);
    if (e.expressions) {
      const pieces = dictionary[e.value].split(/\$\{(\d+)\}/g);
      const slots = pieces.filter((_, i) => i % 2 === 1).map(Number);
      if (slots.length !== e.expressions.length || slots.some((s, i) => s !== i)) throw Error('动态翻译必须保留插值及其求值顺序：' + e.value);
      replacement = '`' + pieces.map((s, i) => i % 2 ? '${' + e.expressions[Number(s)] + '}' : s.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${')).join('') + '`';
    }
    output = output.slice(0, e.start) + replacement + output.slice(e.end);
  }
  if (edits.length) parser.parse(output, { sourceType: 'module' });
  return { output, edits, untranslated, reasoningCount: reasoningEdits.length };
}

// Locate the command-label function by its content instead of its minified name.
export function findFormatter(source, marker) {
  const ast = parser.parse(source, { sourceType: 'module' });
  const found = ast.program.body.filter(n => n.type === 'FunctionDeclaration' && n.params.length === 1 && n.params[0].type === 'Identifier'
    && source.slice(n.start, n.end).includes(n.params[0].name + '===`' + marker + '`'));
  return found.length === 1 ? { functionName: found[0].id.name, argument: found[0].params[0].name } : null;
}

export const isClientAsset = ({ path, entry }) => path.startsWith('apps/server/dist/client/assets/') && path.endsWith('.js') && !entry.unpacked && !entry.link;

function hotIndexHtml(html) {
  if (html.includes('/__t3zh/extra.js')) return null;
  const target = '<script type="module"';
  const idx = html.indexOf(target);
  return idx >= 0 ? html.slice(0, idx) + '<script src="/__t3zh/extra.js"></script>\n    ' + html.slice(idx) : null;
}

function hotServerRoutes(source, hotExtraPaths = [], translatorConfigPath = '') {
  const fnName = 'function guardHttpResponseWriteErrors(';
  const fnIdx = source.indexOf(fnName);
  if (fnIdx < 0 || source.includes('__t3zhHandleReq')) return null;
  const brace = source.indexOf('{', fnIdx);
  if (brace < 0) return null;
  const shebangEnd = source.startsWith('#!') ? source.indexOf('\n') + 1 : 0;
  const helper = `import * as __t3zhFs from "node:fs";
const __t3zhExtraFiles=${JSON.stringify(hotExtraPaths)};
const __t3zhCfgFile=${JSON.stringify(translatorConfigPath)};
const __t3zhStyles=${JSON.stringify(Object.fromEntries(Object.entries(TRANSLATION_STYLES).map(([k, v]) => [k, v.prompt])))};
function __t3zhReadExtra(){const d={};for(const f of __t3zhExtraFiles){try{for(const ln of __t3zhFs.readFileSync(f,"utf8").split(/\\r?\\n/)){if(!ln)continue;const p=ln.indexOf("\\t");if(p>0)d[ln.slice(0,p)]=ln.slice(p+1);}}catch{}}return d;}
function __t3zhReadCfg(){if(!__t3zhCfgFile||!__t3zhFs.existsSync(__t3zhCfgFile))return {ok:true,cfg:{}};try{return {ok:true,cfg:JSON.parse(__t3zhFs.readFileSync(__t3zhCfgFile,"utf8"))};}catch{return {ok:false,cfg:null};}}
function __t3zhCfgRev(cfg){const s=[cfg.mode||"",cfg.style||"",cfg.geminiModel||"",cfg.openaiBaseUrl||"",cfg.openaiModel||"",cfg.systemPrompt||""].join("|");let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(36);}
function __t3zhIsTrustedReq(req){
  const ip=req?.socket?.remoteAddress;
  if(ip&&ip!=="127.0.0.1"&&ip!=="::1"&&ip!=="::ffff:127.0.0.1")return false;
  const host=String(req?.headers?.host||"");
  if(host&&!/^(localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?$/i.test(host))return false;
  const origin=req?.headers?.origin;
  if(origin){
    const okOrigin=origin==="http://"+host||origin==="https://"+host||/^(file|app|t3code):\\/\\//i.test(origin);
    if(!okOrigin)return false;
  }
  return true;
}
function __t3zhSrvMask(s){let pfx="T3MK";while(s.includes(pfx))pfx+="Z";const k=[],p=/\`[^\`]+\`|(?:[A-Za-z]:[\\\\/]|[.]{1,2}[\\\\/])?[A-Za-z0-9_.-]+(?:[\\\\/][A-Za-z0-9_.-]+)+|\\b[A-Za-z0-9_-]+\\.(?:mjs|cjs|js|ts|tsx|jsx|json|tsv|md|ps1|cmd|sh|asar|exe|log|png|html|css|yml|yaml|txt)\\b|--[a-z0-9-]+|\\b(?:API|UI|CLI|JSON|TSV|AST|DOM|HTTP|HTTPS|CORS|CSP|SHA256|UTF-8|Electron|React|Windows|Node\\.js)\\b/g;return{pfx,text:s.replace(p,m=>{const t=pfx+k.length+"X";k.push(m);return t;}),slots:k};}
function __t3zhSrvPre(s){return s.replace(/\\btangent\\b/gi,"side topic").replace(/\\bshutdowns?\\b/gi,"exits").replace(/\\bmonologue\\b/gi,"thinking").replace(/\\bdirectives?\\b/gi,"instructions");}
function __t3zhSrvPost(s,k,pfx){const p=s.replace(/切线/g,"偏离主题的支线").replace(/周期性关机/g,"反复退出").replace(/关机/g,"退出").replace(/呈现/g,"渲染").replace(/打包归档|虚拟归档|归档/g,"资源包").replace(/索引偏移不匹配/g,"偏移索引错位");return p.replace(new RegExp(pfx+"(\\\\d+)X","gi"),(m,i)=>k[Number(i)]??m);}
async function __t3zhSrvTranslate(q){
  const loaded=__t3zhReadCfg();
  if(!loaded.ok)return {status:"unavailable",text:null,code:500};
  const cfg=loaded.cfg||{};
  const mode=cfg.mode||(cfg.geminiApiKey?"gemini":(cfg.openaiApiKey||cfg.openaiBaseUrl)?"openai":"free");
  if(mode==="off"||cfg.enabled===false)return {status:"disabled",text:null,code:200};
  const sysPrompt=typeof cfg.systemPrompt==="string"&&cfg.systemPrompt.trim()?cfg.systemPrompt.trim():(__t3zhStyles[cfg.style]||__t3zhStyles.plain);
  const deadline=Date.now()+9000;
  if(mode==="gemini"){
    if(!cfg.geminiApiKey)return {status:"unavailable",text:null,code:503};
    const models=[...new Set([cfg.geminiModel||"gemini-3.8-flash","gemini-3.5-flash","gemini-flash-lite-latest"])];
    for(const mName of models){
      const left=deadline-Date.now();
      if(left<1000)break;
      try{
        const url="https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(mName)+":generateContent?key="+encodeURIComponent(cfg.geminiApiKey.trim());
        const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({systemInstruction:{parts:[{text:sysPrompt}]},contents:[{role:"user",parts:[{text:q}]}],generationConfig:{temperature:0.2}}),signal:AbortSignal.timeout(Math.min(4500,left))});
        if(r.status===400||r.status===401||r.status===403)return {status:"unavailable",text:null,code:502};
        if(r.ok){const j=await r.json();const out=j?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("").trim();if(out)return {status:"translated",text:out,code:200};}
      }catch{}
    }
    return {status:"unavailable",text:null,code:502};
  }
  if(mode==="openai"){
    if(!cfg.openaiApiKey&&!cfg.openaiBaseUrl)return {status:"unavailable",text:null,code:503};
    try{
      const base=(cfg.openaiBaseUrl||"https://api.openai.com/v1").replace(/\\/+$/,"");
      const headers={"Content-Type":"application/json"};
      if(cfg.openaiApiKey?.trim())headers.Authorization="Bearer "+cfg.openaiApiKey.trim();
      const r=await fetch(base+"/chat/completions",{method:"POST",headers,body:JSON.stringify({model:cfg.openaiModel||"gpt-4o-mini",temperature:0.2,messages:[{role:"system",content:sysPrompt},{role:"user",content:q}]}),signal:AbortSignal.timeout(8000)});
      if(r.ok){const j=await r.json();const out=j?.choices?.[0]?.message?.content?.trim();if(out)return {status:"translated",text:out,code:200};}
    }catch{}
    return {status:"unavailable",text:null,code:502};
  }
  const m=__t3zhSrvMask(q),pq=__t3zhSrvPre(m.text);
  try{const r=await fetch("https://aidemo.youdao.com/trans",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({q:pq,from:"en",to:"zh-CHS"}),signal:AbortSignal.timeout(5000)});if(r.ok){const j=await r.json();if(Array.isArray(j?.translation)&&j.translation[0])return {status:"translated",text:__t3zhSrvPost(j.translation.join("\\n"),m.slots,m.pfx),code:200};}}catch{}
  try{const r=await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q="+encodeURIComponent(pq),{signal:AbortSignal.timeout(4500)});if(r.ok){const j=await r.json();if(Array.isArray(j?.[0]))return {status:"translated",text:__t3zhSrvPost(j[0].map(x=>x?.[0]||"").join(""),m.slots,m.pfx),code:200};}}catch{}
  return {status:"unavailable",text:null,code:502};
}
function __t3zhHandleReq(req,res){
  if(!__t3zhIsTrustedReq(req)){res.writeHead(403).end();return;}
  const p=(req.url||"").split("?")[0];
  if(p==="/__t3zh/extra.js"){
    if(req.method&&req.method!=="GET"){res.writeHead(405).end();return;}
    if(req.headers?.["sec-fetch-site"]==="cross-site"){res.writeHead(403).end();return;}
    const loaded=__t3zhReadCfg();
    const cfg=loaded.ok?(loaded.cfg||{}):{mode:"off"};
    const enabled=loaded.ok&&cfg.mode!=="off"&&cfg.enabled!==false;
    const js="globalThis.__t3zhReasoningEnabled="+enabled+";globalThis.__t3zhCfgRev="+JSON.stringify(__t3zhCfgRev(cfg))+";globalThis.__t3zhHotDict=Object.assign(Object.create(null),"+JSON.stringify(__t3zhReadExtra())+");\\n";
    res.writeHead(200,{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-store"});
    res.end(js);
    return;
  }
  if(p==="/__t3zh/translate"){
    if(req.method!=="POST"){res.writeHead(405).end();return;}
    const ct=String(req.headers?.["content-type"]||"");
    if(!ct.toLowerCase().includes("application/json")){res.writeHead(415).end();return;}
    const chunks=[];let total=0,tooBig=false;
    req.on("data",c=>{if(tooBig)return;total+=c.length;if(total>65536){tooBig=true;res.writeHead(413,{"Content-Type":"application/json; charset=utf-8"}).end("{\\"status\\":\\"unavailable\\",\\"text\\":null}");req.destroy?.();return;}chunks.push(c);});
    req.on("end",async()=>{
      if(tooBig)return;
      let body;
      try{body=JSON.parse(Buffer.concat(chunks).toString("utf8")||"{}");}
      catch{res.writeHead(400,{"Content-Type":"application/json; charset=utf-8"}).end("{\\"status\\":\\"unavailable\\",\\"text\\":null}");return;}
      if(typeof body?.q!=="string"||!body.q.trim()){res.writeHead(400,{"Content-Type":"application/json; charset=utf-8"}).end("{\\"status\\":\\"unavailable\\",\\"text\\":null}");return;}
      const out=await __t3zhSrvTranslate(body.q);
      res.writeHead(out.code,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
      res.end(JSON.stringify({status:out.status,text:out.text}));
    });
    return;
  }
  res.writeHead(404).end();
}
`;
  const hook = `if(!server.__t3zhWrapped){server.__t3zhWrapped=true;const __t3zhEmit=server.emit;server.emit=function(ev,req,res,...rest){const u=ev==="request"&&req?.url?req.url.split("?")[0]:"";if(u==="/__t3zh/extra.js"||u==="/__t3zh/translate"){__t3zhHandleReq(req,res);return true;}return __t3zhEmit.call(this,ev,req,res,...rest);};}`;
  return source.slice(0, shebangEnd) + helper + source.slice(shebangEnd, brace + 1) + hook + source.slice(brace + 1);
}

// Translate every frontend chunk of any T3 Code build. Unknown text stays English;
// a chunk that cannot be processed is left untouched and reported in `skipped`.
export function localizeArchive(buffer, rules) {
  const { dict, literalOverrides, displayMaps, formatters, contextTranslations, hotExtraPaths, translatorConfigPath } = rules;
  const hotReload = Array.isArray(hotExtraPaths) && hotExtraPaths.length > 0;
  const a = archive(buffer), replacements = new Map(), skipped = [], missing = new Map();
  let count = 0, nativeMessageCount = 0, reasoningCount = 0, uiAssetCount = 0;
  const clients = a.entries.filter(isClientAsset);
  const nativeFile = base => clients.find(item => chunkBase(item.path) === base);
  const english = nativeFile('en'), chinese = nativeFile('zh'), messages = nativeFile('messages') || clients.find(item => {
    const s = a.read(item.path).toString('utf8');
    if (!s.includes('lookupTranslation') || !s.includes('sourceLocale') || !s.includes('$format')) return false;
    try { nativeRuntimeEdits(s, './zh.js'); return true; } catch { return false; }
  });
  let nativeCatalogImport, nativeStatus = (english || chinese) ? (messages ? 'incomplete-catalog' : 'missing-runtime') : 'none';
  if (english && chinese && messages && english.path.slice(0,english.path.lastIndexOf('/')) === chinese.path.slice(0,chinese.path.lastIndexOf('/')) && chinese.path.slice(0,chinese.path.lastIndexOf('/')) === messages.path.slice(0,messages.path.lastIndexOf('/'))) {
    const en = catalogNodes(parser.parse(a.read(english.path).toString('utf8'),{sourceType:'module'}));
    const zh = catalogNodes(parser.parse(a.read(chinese.path).toString('utf8'),{sourceType:'module'}));
    const shared = [...en.keys()].filter(key => zh.has(key));
    if (shared.length && shared.length === en.size && en.size === zh.size) nativeCatalogImport = './' + chinese.path.split('/').pop();
    if (nativeCatalogImport) {
      nativeMessageCount = shared.length;
      nativeStatus = 'ok';
    }
  }
  for (const item of clients) {
    const base = chunkBase(item.path);
    try {
      const source = a.read(item.path).toString('utf8');
      // Command helpers moved from KeybindingsSettings.logic to settingsSearch
      // in 0.1.10. Require a unique content match rather than a chunk name.
      const matches = Object.values(formatters).flatMap(spec => {
        if (!source.includes('`' + spec.marker + '`')) return [];
        const located = findFormatter(source, spec.marker);
        return located ? [{ ...located, labels: spec.labels }] : [];
      });
      if (matches.length > 1) throw Error('显示名称函数存在多个匹配规则');
      const t = translate(source, { ...dict, ...contextTranslations[base] }, literalOverrides[base] || [], displayMaps[base] || [], matches[0] || null, { localeCatalog: base === 'en', translateReasoning: true, hotReload: hotReload && !base.toLowerCase().includes('worker'), ...(item === messages && nativeCatalogImport ? {nativeCatalogImport} : {}) });
      if (t.edits.length) {
        replacements.set(item.path, Buffer.from(t.output));
        count += t.edits.length;
        uiAssetCount += 1;
        reasoningCount += t.reasoningCount || 0;
      }
      if (!(base === 'en' && nativeCatalogImport)) {
        for (const value of t.untranslated) if (!missing.has(value)) missing.set(value, base);
      }
    } catch (error) {
      skipped.push({ path: item.path, reason: error.message });
      if (item === messages) {
        nativeMessageCount = 0;
        nativeStatus = 'runtime-error';
      }
    }
  }
  const untranslated = [...missing.entries()].map(([value, base]) => ({ value, base }));
  if (!uiAssetCount) return { patched: null, fileCount: 0, count: 0, skipped, untranslated, nativeStatus };
  if (hotReload) {
    const htmlEntry = a.entries.find(e => e.path === 'apps/server/dist/client/index.html' && !e.entry.unpacked && !e.entry.link);
    if (htmlEntry) {
      const nextHtml = hotIndexHtml(a.read(htmlEntry.path).toString('utf8'));
      if (nextHtml) replacements.set(htmlEntry.path, Buffer.from(nextHtml));
    }
    const srvEntry = a.entries.find(e => e.path.startsWith('apps/server/dist/server-') && e.path.endsWith('.mjs') && !e.entry.unpacked && !e.entry.link);
    if (srvEntry) {
      const nextSrv = hotServerRoutes(a.read(srvEntry.path).toString('utf8'), hotExtraPaths, translatorConfigPath || '');
      if (nextSrv) replacements.set(srvEntry.path, Buffer.from(nextSrv));
    }
  }
  if (![...replacements.values()].some(buf => buf.includes(PATCH_MARKER))) {
    const firstClientPath = [...replacements.keys()].find(p => p.startsWith('apps/server/dist/client/assets/') && p.endsWith('.js'));
    if (firstClientPath) replacements.set(firstClientPath, Buffer.concat([replacements.get(firstClientPath), Buffer.from('\n/*' + PATCH_MARKER + '*/\n')]));
  }
  const patched = rebuild(buffer, replacements), verified = archive(patched);
  // Every other packed resource must be byte-for-byte identical.
  for (const { path, entry } of a.entries) {
    if (entry.unpacked || entry.link) continue;
    const expected = replacements.get(path) ?? a.read(path);
    if (!verified.read(path).equals(expected)) throw Error('重建资源校验失败：' + path);
  }
  return { patched, fileCount: replacements.size, count, skipped, nativeMessageCount, reasoningCount, untranslated, nativeStatus };
}

export const PATCH_MARKER = '__t3zhCommandLabels';
