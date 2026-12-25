// Single place for names and URLs, so the site can be renamed by editing this file.
export const config = {
  name: 'DataEngTools',
  tagline: 'Discover. Understand. Build.',
  description: 'Practical tools for the problems data engineers hit every day. Free, no login, and nothing you paste or drop leaves your browser.',
  // GitHub Pages without a custom domain serves from /<repo>/. With a custom domain: site = 'https://domain', base = '/'.
  site: 'https://jagadeshjamjala.github.io',
  base: '/dataengtools/',
  repo: 'https://github.com/jagadeshjamjala/dataengtools',
  // Daily Data Bug #1 is this local date; each later day is the next number.
  dataBugLaunch: '2026-12-26',
  sisters: {
    tube: { name: 'DataEngTube', url: 'https://dataengtube.com/' },
    reads: { name: 'DataEngReads', url: 'https://jagadeshjamjala.github.io/dataengreads/' },
  },
} as const;

export const suggestToolUrl = `${config.repo}/issues/new?title=${encodeURIComponent('Tool suggestion: ')}`;
export const radarSuggestUrl = `${config.repo}/issues/new?template=radar-suggest.yml`;
// Only the profile id (never user input) goes in the URL.
export const radarOutdatedUrl = (id: string) => `${config.repo}/issues/new?template=radar-outdated.yml&title=${encodeURIComponent(`Outdated: ${id}`)}`;
