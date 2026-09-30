import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function loadSecrets(customPath = '') {
  const secrets = {};
  const pathsToCheck = [
    customPath,
    path.join(os.homedir(), '.secrets'),
    path.join(os.homedir(), '.secrets.dir'),
    path.join(os.homedir(), '.secrets.d'),
  ];

  const seen = new Set();
  for (const p of pathsToCheck) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    if (!fs.existsSync(p)) continue;

    try {
      const stat = fs.statSync(p);
      if (stat.isFile()) {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const t = line.trim();
          if (!t || t.startsWith('#')) continue;
          if (t.includes('=')) {
            const idx = t.indexOf('=');
            const k = t.slice(0, idx).trim();
            const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
            if (k) secrets[k] = v;
          } else if (t.includes(':')) {
            const idx = t.indexOf(':');
            const k = t.slice(0, idx).trim();
            const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
            if (k) secrets[k] = v;
          }
        }
      } else if (stat.isDirectory()) {
        for (const fname of fs.readdirSync(p)) {
          const fpath = path.join(p, fname);
          try {
            const fstat = fs.statSync(fpath);
            if (fstat.isFile()) {
              const fileContent = fs.readFileSync(fpath, 'utf8').trim();
              if (fileContent.includes('=') && fileContent.split('\n').length > 1) {
                for (const line of fileContent.split('\n')) {
                  const t = line.trim();
                  if (!t || t.startsWith('#') || !t.includes('=')) continue;
                  const idx = t.indexOf('=');
                  const k = t.slice(0, idx).trim();
                  const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
                  if (k) secrets[k] = v;
                }
              } else {
                secrets[fname] = fileContent;
              }
            }
          } catch {}
        }
      }
    } catch {}
  }

  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !(k in secrets)) {
      secrets[k] = v;
    }
  }

  return secrets;
}

export function parseSimpleYaml(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && parsed.pools) return parsed;
  } catch {}

  const rawLines = text.split('\n');
  const lines = [];
  for (const r of rawLines) {
    let clean = '';
    let quote = null;
    for (let i = 0; i < r.length; i++) {
      const c = r[i];
      if (quote) {
        clean += c;
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
        clean += c;
      } else if (c === '#') {
        break;
      } else {
        clean += c;
      }
    }
    clean = clean.trimEnd();
    if (clean.trim()) lines.push(clean);
  }

  const indentOf = s => s.length - s.trimStart().length;
  let pos = 0;

  function parseBlock(minIndent) {
    let items = null;
    while (pos < lines.length) {
      const line = lines[pos];
      const ind = indentOf(line);
      if (ind < minIndent) break;

      const stripped = line.trim();
      if (stripped.startsWith('- ')) {
        if (items === null) items = [];
        if (!Array.isArray(items)) break;
        pos++;
        const rest = stripped.slice(2).trim();
        if (!rest) {
          items.push(parseBlock(ind + 1));
        } else if (rest.includes(':') && !rest.startsWith('[') && !rest.startsWith('{')) {
          const idx = rest.indexOf(':');
          const k = rest.slice(0, idx).trim();
          const v = rest.slice(idx + 1).trim();
          const d = {};
          if (v) d[k] = parseScalar(v);
          else d[k] = parseBlock(ind + 1);
          items.push(d);
        } else {
          items.push(parseScalar(rest));
        }
      } else if (stripped.includes(':')) {
        if (items === null) items = {};
        if (Array.isArray(items) || typeof items !== 'object') break;
        const idx = stripped.indexOf(':');
        const k = stripped.slice(0, idx).trim();
        const v = stripped.slice(idx + 1).trim();
        pos++;
        if (v) {
          items[k] = parseScalar(v);
        } else {
          if (pos < lines.length && indentOf(lines[pos]) > ind) {
            items[k] = parseBlock(indentOf(lines[pos]));
          } else {
            items[k] = null;
          }
        }
      } else {
        pos++;
      }
    }
    return items ?? {};
  }

  function parseScalar(val) {
    const v = val.trim();
    if (v === 'true' || v === 'True') return true;
    if (v === 'false' || v === 'False') return false;
    if (v === 'null' || v === '~' || v === '') return null;
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) {
      return v.slice(1, -1);
    }
    if (v.startsWith('[') && v.endsWith(']')) {
      const inner = v.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(',').map(s => parseScalar(s.trim()));
    }
    const num = Number(v);
    if (!Number.isNaN(num) && /^-?\d+(\.\d+)?$/.test(v)) return num;
    return v;
  }

  const result = parseBlock(0);
  return result?.pools ? result : { pools: {} };
}

export function validateConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object') {
    return { valid: false, errors: ['Configuration must be a non-null object'] };
  }
  if (!config.pools || typeof config.pools !== 'object' || Object.keys(config.pools).length === 0) {
    errors.push('Configuration must define at least one pool under "pools"');
    return { valid: false, errors };
  }

  for (const [poolName, pcfg] of Object.entries(config.pools)) {
    if (!pcfg || typeof pcfg !== 'object') {
      errors.push(`Pool "${poolName}" must be an object`);
      continue;
    }
    const pool = pcfg;
    if (!pool.upstream || typeof pool.upstream !== 'string') {
      errors.push(`Pool "${poolName}" is missing required string "upstream"`);
    } else {
      try {
        new URL(pool.upstream);
      } catch {
        errors.push(`Pool "${poolName}" has invalid upstream URL: "${pool.upstream}"`);
      }
    }

    if (!Array.isArray(pool.keys) || pool.keys.length === 0) {
      errors.push(`Pool "${poolName}" must define at least one key in "keys"`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function parseConfig(rawContent) {
  const doc = parseSimpleYaml(rawContent);
  const validation = validateConfig(doc);
  if (!validation.valid) {
    throw new Error(`Invalid KeyPool configuration:\n- ${validation.errors.join('\n- ')}`);
  }
  return doc;
}
