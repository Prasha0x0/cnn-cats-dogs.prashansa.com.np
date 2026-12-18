import type { APIRoute } from 'astro';
import { links } from '../data/run';
export const GET: APIRoute = () => new Response(
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  ['/', '/talk/', '/paper/', '/lab/', '/about/'].map(path => '<url><loc>' + links.site + path + '</loc></url>').join('') +
  '</urlset>', { headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
);
