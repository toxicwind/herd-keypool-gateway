import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function stripTypeScript(source) {
  let s = source;
  // Strip import type
  s = s.replace(/^import\s+type\s+[\s\S]*?;/gm, '');
  // Strip export type Foo = ...; or type Foo = ...;
  s = s.replace(/^(export\s+)?type\s+[A-Za-z0-9_]+(?:\s*<[^>]+>)?\s*=[\s\S]*?;/gm, '');
  // Strip interface declarations
  s = s.replace(/^(export\s+)?interface\s+[A-Za-z0-9_]+(?:\s*<[^>]+>)?\s*\{[\s\S]*?^\}/gm, '');
  // Strip "as Type" or "as any"
  s = s.replace(/\s+as\s+[A-Za-z0-9_<>\[\]|&.]+/g, '');
  return s;
}

export async function resolve(specifier, context, defaultResolve) {
  try {
    return defaultResolve(specifier, context);
  } catch (err) {
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      const parentUrl = context.parentURL;
      const targetUrl = new URL(specifier, parentUrl);
      const filePath = fileURLToPath(targetUrl);

      if (specifier.endsWith('.ts') && existsSync(filePath)) {
        return { url: targetUrl.href, shortCircuit: true };
      }
      if (specifier.endsWith('.js')) {
        const tsPath = filePath.replace(/\.js$/, '.ts');
        if (existsSync(tsPath)) {
          return { url: targetUrl.href.replace(/\.js$/, '.ts'), shortCircuit: true };
        }
      }
      if (!specifier.endsWith('.js') && !specifier.endsWith('.ts')) {
        if (existsSync(filePath + '.ts')) {
          return { url: targetUrl.href + '.ts', shortCircuit: true };
        }
        if (existsSync(filePath + '.js')) {
          return { url: targetUrl.href + '.js', shortCircuit: true };
        }
      }
    }
    throw err;
  }
}

export async function load(url, context, defaultLoad) {
  if (url.endsWith('.ts')) {
    const raw = await readFile(fileURLToPath(url), 'utf8');
    const source = stripTypeScript(raw);
    return {
      format: 'module',
      shortCircuit: true,
      source,
    };
  }
  return defaultLoad(url, context);
}
