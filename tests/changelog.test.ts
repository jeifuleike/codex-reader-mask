import { describe, expect, it } from 'vitest';
import changelog from '../CHANGELOG.md?raw';
import readme from '../README.md?raw';

const GROUPS = ['### 新增', '### 优化', '### 修复', '### 工程与自动化'];
const RELEASES = [
  '[未发布]',
  '[v3.2.0] - 2026-12-16',
  '[v3.0.0] - 2026-12-11',
  '[v2.2.0] - 2026-12-10',
  '[v2.1.0] - 2026-12-10'
];

function section(title: string): string {
  const start = changelog.indexOf(`## ${title}`);
  if (start === -1) return '';
  const next = changelog.indexOf('\n## ', start + 1);
  return changelog.slice(start, next === -1 ? undefined : next);
}

describe('CHANGELOG.md', () => {
  it('lists the unreleased block and all released versions in order', () => {
    const positions = RELEASES.map((title) => changelog.indexOf(`## ${title}`));
    for (const [index, position] of positions.entries()) {
      expect(position, `missing changelog section ${RELEASES[index]}`).toBeGreaterThanOrEqual(0);
    }
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('uses the fixed Chinese group headings in every section', () => {
    for (const title of RELEASES) {
      const body = section(title);
      expect(body, `missing section ${title}`).not.toBe('');
      for (const group of GROUPS) {
        expect(body, `section ${title} is missing ${group}`).toContain(group);
      }
    }
  });

  it('formats release headings as ## [vX.Y.Z] - YYYY-MM-DD', () => {
    const headings = changelog.match(/^## .+$/gm) ?? [];
    expect(headings.length).toBeGreaterThanOrEqual(RELEASES.length);
    for (const heading of headings) {
      expect(heading).toMatch(/^## (\[未发布\]|\[v\d+\.\d+\.\d+\] - \d{4}-\d{2}-\d{2})$/);
    }
  });

  it('documents the v3.2.0 local reader, boss key 2.0, and release automation work', () => {
    const body = section('[v3.2.0] - 2026-12-16');
    for (const token of [
      'local-reader.html',
      'EPUB',
      'MOBI',
      'AZW3',
      'IndexedDB',
      '老板键',
      '键盘流',
      'Release'
    ]) {
      expect(body).toContain(token);
    }
  });

  it('documents the v3.0.0 architecture and automation work', () => {
    const body = section('[v3.0.0] - 2026-12-11');
    for (const token of [
      'WXT',
      'Preact',
      'TypeScript',
      'Popup',
      'Biome',
      'Vitest',
      'pnpm run check',
      'OpenHands'
    ]) {
      expect(body).toContain(token);
    }
  });

  it('documents the v2.2.0 adapters, cards, and paging fixes', () => {
    const body = section('[v2.2.0] - 2026-12-10');
    for (const token of [
      'weread-search',
      'twitter',
      'card',
      'document_start',
      '串行',
      'localStorage'
    ]) {
      expect(body).toContain(token);
    }
  });

  it('documents the v2.1.0 decoupling and reader UX', () => {
    const body = section('[v2.1.0] - 2026-12-10');
    for (const token of ['适配器', '原生目录', '伪装章节文本', '打字机']) {
      expect(body).toContain(token);
    }
  });
});

describe('README.md changelog link', () => {
  it('links to the root CHANGELOG.md', () => {
    expect(readme).toMatch(/\[[^\]]+\]\((?:\.\/)?CHANGELOG\.md\)/);
  });

  it('lists every docs guide in the project tree', () => {
    for (const doc of ['ADDING_ADAPTER.md', 'GIT_AUTOMATION.md', 'LINEAR_CONTROL_PLANE.md']) {
      expect(readme, `README docs tree is missing ${doc}`).toContain(doc);
    }
  });
});
