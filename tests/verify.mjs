import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

// 1. Validate manifest.json & ensure all referenced assets exist
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3, 'manifest_version must be 3');
assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length >= 2);

const referencedFiles = new Set();
for (const entry of manifest.content_scripts) {
  for (const rel of [...(entry.js || []), ...(entry.css || [])]) {
    referencedFiles.add(rel);
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `Missing asset referenced in manifest.json: ${rel}`);
  }
}

// 2. Syntax-check every JS file under src/
function walkJs(dir) {
  const out = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...walkJs(full));
    else if (item.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const jsFiles = walkJs(path.join(root, 'src'));
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

// 3. Unit-test adapter-registry + all built-in adapters routing in a sandboxed VM
const sandbox = {
  window: {
    location: {
      href: 'https://weread.qq.com/web/reader/abc123kdef456',
      pathname: '/web/reader/abc123kdef456',
      search: ''
    }
  },
  URL,
  URLSearchParams
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'src/core/adapter-registry.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'src/adapters/weread.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'src/adapters/weread-search.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'src/adapters/twitter.js'), 'utf8'), sandbox);

const registry = sandbox.window.__CX_REGISTRY__;
assert.ok(registry, '__CX_REGISTRY__ should be initialized');
assert.equal(registry.listAdapters().length, 3);

const wereadReader = registry.resolveAdapter('https://weread.qq.com/web/reader/abc123kdef456');
assert.equal(wereadReader?.id, 'weread');
assert.equal(wereadReader.getBookId(), 'weread:abc123');
assert.equal(typeof wereadReader.mountNativeChapterSidebar, 'function');
assert.equal(typeof wereadReader.setNativeChapterMask, 'function');

const wereadSearch = registry.resolveAdapter('https://weread.qq.com/web/search/books?keyword=test');
assert.equal(wereadSearch?.id, 'weread-search');
assert.equal(wereadSearch?.mode, 'search');
assert.equal(typeof wereadSearch.onQuery, 'function');

const wereadShelf = registry.resolveAdapter('https://weread.qq.com/web/shelf');
assert.equal(wereadShelf?.id, 'weread-search');

const twitterFeed = registry.resolveAdapter('https://x.com/home');
assert.equal(twitterFeed?.id, 'twitter');
assert.equal(twitterFeed?.mode, 'feed');
assert.equal(typeof twitterFeed.onQuery, 'function');

const unmatched = registry.resolveAdapter('https://example.org/unknown');
assert.equal(unmatched, null);

assert.throws(() => registry.registerAdapter({ id: 'broken' }), /Invalid adapter/);

console.log(`All checks passed (${referencedFiles.size} manifest assets, ${jsFiles.length} JS files, 3 adapters).`);
