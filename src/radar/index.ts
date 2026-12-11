import type { Profile } from './types';
import { validate } from './logic/validate';

const files = import.meta.glob<{ default: Profile }>('./profiles/*.ts', { eager: true });

// Validated on import: a bad profile fails `astro build` with the file and the reason.
export const profiles: Profile[] = Object.entries(files)
  .map(([path, m]) => {
    const id = path.match(/([^/]+)\.ts$/)![1];
    const errors = validate(m.default, id);
    if (errors.length) throw new Error(`Radar profile ${path}: ${errors.join('; ')}`);
    return m.default;
  })
  .sort((a, b) => a.name.localeCompare(b.name));

export const profileById = (id: string) => profiles.find((p) => p.id === id);
