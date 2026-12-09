import { expect, it } from 'vitest';
import { rankTools, searchTools } from '../src/lib/prefs';
import type { Tool } from '../src/registry';

const t = (id: string, status: Tool['status'] = 'live'): Tool => ({ id, name: id, oneLiner: '', moment: 'learning', keywords: [id + 'kw'], status });

it('ranks favorites, then recents, then the rest', () => {
  const list = [t('a'), t('b'), t('c'), t('d', 'soon'), t('e')];
  expect(rankTools(list, ['e'], ['c', 'b']).map((x) => x.id)).toEqual(['e', 'c', 'b', 'a', 'd']);
  expect(rankTools(list, [], []).map((x) => x.id)).toEqual(['a', 'b', 'c', 'e', 'd']);
});

it('searches name and keywords, all words must match', () => {
  const list = [t('alpha'), t('beta')];
  expect(searchTools(list, 'BETAkw').map((x) => x.id)).toEqual(['beta']);
  expect(searchTools(list, 'alpha zzz')).toEqual([]);
  expect(searchTools(list, '  ')).toHaveLength(2);
});
