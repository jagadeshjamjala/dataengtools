// Single place for names and URLs, so the site can be renamed by editing this file.
export const config = {
  name: 'DataEngTools',
  tagline: "Tools for the data day you're actually having.",
  description: 'Free browser tools for the problems data engineers hit every day. Runs in your browser; nothing is uploaded.',
  // GitHub Pages without a custom domain serves from /<repo>/. With a custom domain: site = 'https://domain', base = '/'.
  site: 'https://jagadeshjamjala.github.io',
  base: '/dataengtools/',
  repo: 'https://github.com/jagadeshjamjala/dataengtools',
  sisters: {
    tube: { name: 'DataEngTube', url: 'https://dataengtube.com/' },
    reads: { name: 'DataEngReads', url: 'https://jagadeshjamjala.github.io/dataengreads/' },
  },
} as const;

export const suggestToolUrl = `${config.repo}/issues/new?title=${encodeURIComponent('Tool suggestion: ')}`;
