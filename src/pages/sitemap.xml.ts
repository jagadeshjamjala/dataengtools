import type { APIRoute } from 'astro';
import { config } from '../config';
import { tools, toolUrl } from '../registry';

export const GET: APIRoute = () => {
  const base = import.meta.env.BASE_URL;
  const paths = [base, `${base}lab/`, ...tools.filter((t) => !t.href).map((t) => toolUrl(t, base)).filter((u): u is string => !!u)];
  const urls = paths.map((p) => `<url><loc>${new URL(p, config.site)}</loc></url>`).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, {
    headers: { 'Content-Type': 'application/xml' },
  });
};
