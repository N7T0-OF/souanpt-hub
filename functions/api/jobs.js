/**
 * /api/jobs?src=remotive|himalayas&search=<mots> — offres pour la page Emploi (v3.30).
 *
 * Remotive publie une API publique gratuite mais sans en-tête CORS : d'où ce
 * relais. Ses conditions (https://remotive.com/api-documentation) : citer
 * Remotive comme source, renvoyer vers l'offre sur Remotive, pas plus de
 * quelques appels par jour. Ce relais met donc chaque recherche en cache 6 h
 * et ne renvoie que les champs utiles, avec l'adresse Remotive de l'offre.
 *
 * Himalayas (API publique, citée et liée) refuse les requêtes venues d'un
 * navigateur : elle passe aussi par ici (cache 1 h). Remote OK et Arbeitnow
 * envoient un CORS ouvert : le hub les appelle directement.
 *
 * Pas un proxy générique : cible reconstruite ici, paramètres filtrés,
 * origines de la liste blanche, client annoncé honnêtement.
 */

import { corsHeaders, originAllowed } from './auth.js';

export const API = 'https://remotive.com/api/remote-jobs';
export const HIMALAYAS = 'https://himalayas.app/jobs/api/search';
const UA = 'souanpt-hub (job search; +https://souanptjub.pages.dev)';
export const CATEGORIES = ['design', 'software-dev', 'marketing', 'writing', 'all-others', 'product', 'customer-support', 'sales-business', 'data', 'devops', 'finance', 'hr', 'qa', 'project-management'];

/** Paramètres du client → URL de la source, ou null si refusés. */
export function target(params) {
  const src = String(params.get('src') || 'remotive');
  const search = String(params.get('search') || '').trim();
  const category = String(params.get('category') || '').trim();
  if (search.length > 80 || !/^[\p{L}\p{N} +#.&'-]*$/u.test(search)) return null;
  if (src === 'himalayas') return search ? HIMALAYAS + '?q=' + encodeURIComponent(search) : null;
  if (src !== 'remotive') return null;
  if (category && !CATEGORIES.includes(category)) return null;
  const q = new URLSearchParams();
  if (category) q.set('category', category);
  if (search) q.set('search', search);
  q.set('limit', '60');
  return API + '?' + q.toString();
}
const txt = (v, n) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, n);
/** Offre Remotive → forme commune (adresse Remotive conservée pour l'attribution). */
export function mapJob(j) {
  const url = String(j && j.url || '');
  if (!/^https:\/\/remotive\.com\//.test(url)) return null;
  return {
    title: txt(j.title, 140), company: txt(j.company_name, 80), url,
    location: txt(j.candidate_required_location, 80) || 'Monde', type: txt(j.job_type, 30).replace(/_/g, ' '),
    date: Date.parse(j.publication_date || '') || 0, tags: (Array.isArray(j.tags) ? j.tags : []).map(t => txt(t, 30)).filter(Boolean).slice(0, 8),
    salary: txt(j.salary, 60), excerpt: txt(j.description, 400), remote: true, source: 'remotive',
  };
}

/** Offre Himalayas : champs utiles seulement (le hub les met en forme). */
export function pickHimalayas(j) {
  const url = String(j && (j.applicationLink || j.guid) || '');
  if (!/^https:\/\/himalayas\.app\//.test(url)) return null;
  const keep = ['title', 'companyName', 'applicationLink', 'guid', 'locationRestrictions', 'employmentType', 'pubDate', 'categories', 'parentCategories', 'minSalary', 'maxSalary', 'currency', 'salaryPeriod'];
  const o = Object.fromEntries(keep.filter(k => j[k] != null).map(k => [k, j[k]]));
  o.excerpt = txt(j.excerpt || j.description, 400);
  return o;
}
function reply(request, env, data, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(data), { status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': cache }, corsHeaders(request, env)) });
}

export async function onRequest(context) {
  const { request } = context;
  const env = context.env || {};
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== 'GET') return reply(request, env, { error: 'méthode refusée' }, 405);
  if (!originAllowed(request, env)) return reply(request, env, { error: 'origine refusée', code: 'ORIGIN' }, 403);
  const params = new URL(request.url).searchParams, him = params.get('src') === 'himalayas';
  const url = target(params);
  if (!url) return reply(request, env, { error: 'recherche refusée', code: 'PARAMS' }, 400);
  const name = him ? 'Himalayas' : 'Remotive', ttl = him ? 3600 : 21600;
  let r;
  try { r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(12000), cf: { cacheTtl: ttl, cacheEverything: true } }); }
  catch { return reply(request, env, { error: name + ' ne répond pas', code: 'UPSTREAM' }, 504); }
  if (!r.ok) return reply(request, env, { error: name + ' a répondu ' + r.status, code: 'UPSTREAM' }, 502);
  let d; try { d = await r.json(); } catch { return reply(request, env, { error: 'réponse illisible', code: 'UPSTREAM' }, 502); }
  const jobs = (Array.isArray(d.jobs) ? d.jobs : []).map(him ? pickHimalayas : mapJob).filter(Boolean);
  return reply(request, env, { source: name, sourceUrl: him ? 'https://himalayas.app' : 'https://remotive.com', jobs }, 200, 'public, max-age=' + ttl);
}
