import { describe, expect, it } from 'vitest';
import { causes, isCause } from '../src/practice/causes';
import { toolById } from '../src/registry';

describe('cause catalog', () => {
  it('links only to live Lab tools, or to nothing', () => {
    for (const [id, c] of Object.entries(causes)) {
      if (!c.tool) continue;
      const t = toolById(c.tool);
      expect(t?.status, id).toBe('live');
      expect(t?.href, id).toBeUndefined();
    }
  });
  it('has the 12 causes of the brief, each with a label', () => {
    expect(Object.keys(causes)).toHaveLength(12);
    expect(Object.values(causes).every((c) => c.label.length > 0)).toBe(true);
    expect(isCause('FANOUT')).toBe(true);
    expect(isCause('toString')).toBe(false);
  });
});
