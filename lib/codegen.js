'use strict';
/* API Studio: detect a key's provider and write ready-to-run code around it. */

const KINDS = {
  openai: { name: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', model: 'gpt-4.1-mini' },
  anthropic: { name: 'Anthropic', kind: 'anthropic', base: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', model: 'claude-opus-5-5' },
  google: { name: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY', model: 'gemini-2.5-flash' },
  xai: { name: 'xAI', kind: 'openai', base: 'https://api.x.ai/v1', env: 'XAI_API_KEY', model: 'grok-3-mini' },
  mistral: { name: 'Mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', model: 'mistral-large-latest' },
  deepseek: { name: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', model: 'deepseek-chat' },
  groq: { name: 'Groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', model: 'llama-3.3-70b-versatile' },
  openrouter: { name: 'OpenRouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', model: 'openrouter/auto' },
  ollama: { name: 'Ollama', kind: 'openai', base: 'http://127.0.0.1:11434/v1', env: 'OLLAMA_API_KEY', model: 'llama3.1' },
  custom: { name: 'Custom API', kind: 'openai', base: 'https://your-endpoint/v1', env: 'MY_API_KEY', model: 'model-name' },
};

function detect(key) {
  const k = String(key || '').trim();
  const r = (provider, confidence, why) => ({ provider, confidence, why, name: KINDS[provider].name });
  if (!k) return r('custom', 'none', 'No key yet');
  if (/^sk-ant-/.test(k)) return r('anthropic', 'high', 'Starts with sk-ant-');
  if (/^sk-or-/.test(k)) return r('openrouter', 'high', 'Starts with sk-or-');
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(k)) return r('google', 'high', 'Google API key (AIza…)');
  if (/^xai-/.test(k)) return r('xai', 'high', 'Starts with xai-');
  if (/^gsk_/.test(k)) return r('groq', 'high', 'Starts with gsk_');
  if (/^sk-(proj|svcacct|admin)-/.test(k)) return r('openai', 'high', 'OpenAI project key');
  if (/^sk-[a-f0-9]{32}$/.test(k)) return r('deepseek', 'medium', 'sk- + 32 hex characters');
  if (/^sk-[A-Za-z0-9_-]{20,}$/.test(k)) return r('openai', 'medium', 'Starts with sk-');
  if (/^[A-Za-z0-9]{32}$/.test(k)) return r('mistral', 'low', '32 characters, no prefix');
  return r('custom', 'low', 'Unknown format, treated as an OpenAI-compatible API');
}

const q = s => JSON.stringify(String(s));
const sq = s => "'" + String(s).replace(/'/g, "''") + "'";

function generate(opts = {}) {
  const det = opts.provider && KINDS[opts.provider] ? { provider: opts.provider } : detect(opts.key);
  const P = KINDS[det.provider];
  const kind = P.kind;
  const base = String(opts.baseUrl || P.base).replace(/\/+$/, '');
  const model = String(opts.model || P.model);
  const envName = /^[A-Z_][A-Z0-9_]{1,40}$/.test(opts.envName || '') ? opts.envName : P.env;
  const key = String(opts.key || '').trim();
  const inline = !!opts.inline && !!key;
  const prompt = String(opts.prompt || 'Explain what an API key is in one sentence.');
  const lang = opts.lang || 'node';
  const keyPy = inline ? q(key) : 'os.environ[' + q(envName) + ']';
  const keyJs = inline ? q(key) : 'process.env.' + envName;
  const keySh = inline ? key : '$' + envName;
  const keyPs = inline ? sq(key) : '$env:' + envName;
  const keyCs = inline ? q(key) : 'Environment.GetEnvironmentVariable(' + q(envName) + ')';
  const files = []; let run = ''; let install = '';

  if (lang === 'python') {
    let code;
    if (kind === 'anthropic') {
      install = 'pip install anthropic';
      code = `import os\nimport anthropic\n\nclient = anthropic.Anthropic(api_key=${keyPy})\n\nwith client.messages.stream(\n    model=${q(model)},\n    max_tokens=1024,\n    messages=[{"role": "user", "content": ${q(prompt)}}],\n) as stream:\n    for text in stream.text_stream:\n        print(text, end="", flush=True)\nprint()\n`;
    } else if (kind === 'gemini') {
      install = 'pip install google-genai';
      code = `import os\nfrom google import genai\n\nclient = genai.Client(api_key=${keyPy})\n\nfor chunk in client.models.generate_content_stream(\n    model=${q(model)},\n    contents=${q(prompt)},\n):\n    print(chunk.text or "", end="", flush=True)\nprint()\n`;
    } else {
      install = 'pip install openai';
      code = `import os\nfrom openai import OpenAI\n\nclient = OpenAI(\n    api_key=${keyPy},\n    base_url=${q(base)},\n)\n\nstream = client.chat.completions.create(\n    model=${q(model)},\n    messages=[{"role": "user", "content": ${q(prompt)}}],\n    stream=True,\n)\nfor chunk in stream:\n    if chunk.choices and chunk.choices[0].delta.content:\n        print(chunk.choices[0].delta.content, end="", flush=True)\nprint()\n`;
    }
    files.push({ name: 'main.py', content: code }); run = 'python main.py';
  } else if (lang === 'node') {
    let call;
    if (kind === 'anthropic') call = `const res = await fetch(${q(base + '/messages')}, {\n  method: 'POST',\n  headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },\n  body: JSON.stringify({ model: ${q(model)}, max_tokens: 1024, messages: [{ role: 'user', content: ${q(prompt)} }] }),\n});\nif (!res.ok) throw new Error(res.status + ' ' + await res.text());\nconst data = await res.json();\nconsole.log(data.content.map(p => p.text || '').join(''));\nconsole.log('\\ntokens:', data.usage);`;
    else if (kind === 'gemini') call = `const res = await fetch(${q(base + '/models/' + model + ':generateContent')}, {\n  method: 'POST',\n  headers: { 'content-type': 'application/json', 'x-goog-api-key': API_KEY },\n  body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: ${q(prompt)} }] }] }),\n});\nif (!res.ok) throw new Error(res.status + ' ' + await res.text());\nconst data = await res.json();\nconsole.log(data.candidates[0].content.parts.map(p => p.text || '').join(''));\nconsole.log('\\ntokens:', data.usageMetadata);`;
    else call = `const res = await fetch(${q(base + '/chat/completions')}, {\n  method: 'POST',\n  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + API_KEY },\n  body: JSON.stringify({ model: ${q(model)}, messages: [{ role: 'user', content: ${q(prompt)} }] }),\n});\nif (!res.ok) throw new Error(res.status + ' ' + await res.text());\nconst data = await res.json();\nconsole.log(data.choices[0].message.content);\nconsole.log('\\ntokens:', data.usage);`;
    files.push({ name: 'main.mjs', content: `// ${P.name} · generated by Chorus API Studio · Node.js 18+, no dependencies\nconst API_KEY = ${keyJs};\nif (!API_KEY) throw new Error('Set ${envName} first');\n\n${call}\n` });
    run = 'node main.mjs';
  } else if (lang === 'curl') {
    let c;
    if (kind === 'anthropic') c = `curl ${base}/messages \\\n  -H "x-api-key: ${keySh}" \\\n  -H "anthropic-version: 2023-06-01" \\\n  -H "content-type: application/json" \\\n  -d '{"model": ${q(model)}, "max_tokens": 1024, "messages": [{"role": "user", "content": ${q(prompt).replace(/'/g, "'\\''")}}]}'`;
    else if (kind === 'gemini') c = `curl "${base}/models/${model}:generateContent" \\\n  -H "x-goog-api-key: ${keySh}" \\\n  -H "content-type: application/json" \\\n  -d '{"contents": [{"parts": [{"text": ${q(prompt).replace(/'/g, "'\\''")}}]}]}'`;
    else c = `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer ${keySh}" \\\n  -H "content-type: application/json" \\\n  -d '{"model": ${q(model)}, "messages": [{"role": "user", "content": ${q(prompt).replace(/'/g, "'\\''")}}]}'`;
    files.push({ name: 'request.sh', content: '#!/usr/bin/env bash\n' + c + '\n' }); run = 'bash request.sh';
  } else if (lang === 'powershell') {
    let c;
    const body = kind === 'anthropic' ? `@{ model = ${sq(model)}; max_tokens = 1024; messages = @(@{ role = 'user'; content = ${sq(prompt)} }) }`
      : kind === 'gemini' ? `@{ contents = @(@{ parts = @(@{ text = ${sq(prompt)} }) }) }`
      : `@{ model = ${sq(model)}; messages = @(@{ role = 'user'; content = ${sq(prompt)} }) }`;
    const headers = kind === 'anthropic' ? `@{ 'x-api-key' = $key; 'anthropic-version' = '2023-06-01' }` : kind === 'gemini' ? `@{ 'x-goog-api-key' = $key }` : `@{ Authorization = "Bearer $key" }`;
    const url = kind === 'anthropic' ? base + '/messages' : kind === 'gemini' ? base + '/models/' + model + ':generateContent' : base + '/chat/completions';
    const out = kind === 'anthropic' ? '$r.content[0].text' : kind === 'gemini' ? '$r.candidates[0].content.parts[0].text' : '$r.choices[0].message.content';
    c = `# ${P.name} · generated by Chorus API Studio\n$key = ${keyPs}\n$body = ${body} | ConvertTo-Json -Depth 8\n$r = Invoke-RestMethod -Method Post -Uri ${sq(url)} -Headers ${headers} -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))\n${out}\n`;
    files.push({ name: 'request.ps1', content: c }); run = 'powershell -ExecutionPolicy Bypass -File request.ps1';
  } else if (lang === 'csharp') {
    const url = kind === 'anthropic' ? base + '/messages' : kind === 'gemini' ? base + '/models/' + model + ':generateContent' : base + '/chat/completions';
    const hdr = kind === 'anthropic' ? `http.DefaultRequestHeaders.Add("x-api-key", key);\nhttp.DefaultRequestHeaders.Add("anthropic-version", "2023-06-01");`
      : kind === 'gemini' ? `http.DefaultRequestHeaders.Add("x-goog-api-key", key);` : `http.DefaultRequestHeaders.Add("Authorization", "Bearer " + key);`;
    const body = kind === 'anthropic' ? `new { model = ${q(model)}, max_tokens = 1024, messages = new[] { new { role = "user", content = ${q(prompt)} } } }`
      : kind === 'gemini' ? `new { contents = new[] { new { parts = new[] { new { text = ${q(prompt)} } } } } }`
      : `new { model = ${q(model)}, messages = new[] { new { role = "user", content = ${q(prompt)} } } }`;
    const read = kind === 'anthropic' ? `doc.RootElement.GetProperty("content")[0].GetProperty("text")` : kind === 'gemini' ? `doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts")[0].GetProperty("text")` : `doc.RootElement.GetProperty("choices")[0].GetProperty("message").GetProperty("content")`;
    files.push({ name: 'Program.cs', content: `// ${P.name} · generated by Chorus API Studio · dotnet new console, then replace Program.cs\nusing System.Net.Http.Json;\nusing System.Text.Json;\n\nvar key = ${keyCs} ?? throw new Exception("Set ${envName} first");\nusing var http = new HttpClient();\n${hdr}\nvar res = await http.PostAsJsonAsync(${q(url)}, ${body});\nvar json = await res.Content.ReadAsStringAsync();\nif (!res.IsSuccessStatusCode) throw new Exception($"{(int)res.StatusCode} {json}");\nusing var doc = JsonDocument.Parse(json);\nConsole.WriteLine(${read}.GetString());\n` });
    install = 'dotnet new console --force'; run = 'dotnet run';
  }
  if (key) files.push({ name: '.env', content: `# Keep this file private. Do not commit it.\n${envName}=${key}\n` });
  files.push({ name: '.gitignore', content: '.env\n' });
  return { provider: det.provider, providerName: P.name, kind, base, model, envName, inline, lang, files, run, install };
}

function headersFor(provider, key) {
  const kind = (KINDS[provider] || KINDS.custom).kind;
  if (kind === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  if (kind === 'gemini') return { 'x-goog-api-key': key };
  return key ? { authorization: 'Bearer ' + key } : {};
}

module.exports = { KINDS, detect, generate, headersFor };
