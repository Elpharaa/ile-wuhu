// =====================================================================
//  Piège Mario : les membres envoient des ennemis dans le New Super Mario
//  Bros. Wii de Raphaël. Le script sur son PC récupère les envois.
// =====================================================================
import { CONFIG } from './config.js';

const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
});

const app = document.getElementById('app');
const visuel = (e, taille) => e.image_url
  ? `<img class="img-ennemi" src="${esc(e.image_url)}" alt="${esc(e.name)}" style="width:${taille}px;height:${taille}px;object-fit:contain">`
  : esc(e.icon);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let ennemis = [];
let parCle = {};
let statut = { online: false, small_delay: 15, big_delay: 60, wait_small: 0, wait_big: 0 };
let finAttente = { petit: 0, gros: 0 };   // heure (ms) de fin du délai, par taille
let dernierFlux = '';

// ---------- petites aides ----------
function toast(texte, type = '') {
  const t = document.getElementById('toast');
  t.textContent = texte;
  t.className = 'on ' + type;
  clearTimeout(toast.minuteur);
  toast.minuteur = setTimeout(() => { t.className = type; }, 2600);
}

function ilYa(date) {
  const s = Math.max(0, Math.round((Date.now() - new Date(date)) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  return `il y a ${Math.floor(s / 3600)} h`;
}

// ---------- page « pas connecté » ----------
function pasConnecte(message) {
  app.innerHTML = `
    <div class="card boite-connexion">
      <div class="ic">🍄</div>
      <h2>${esc(message)}</h2>
      <p class="muted">Connecte-toi d'abord sur le site de l'île Wuhu avec Discord, puis reviens ici.</p>
      <a class="btn primary big" href="./">Aller sur le site</a>
    </div>`;
}

// ---------- affichage ----------
function carte(e) {
  return `<button class="ennemi ${e.big ? 'gros' : ''}" data-cle="${esc(e.key)}" title="Envoyer ${esc(e.name)}">
      <span class="ic">${visuel(e, 56)}</span><span class="nom">${esc(e.name)}</span>
      <span class="attente"></span>
    </button>`;
}

function page() {
  const petits = ennemis.filter(e => !e.big);
  const gros = ennemis.filter(e => e.big);
  app.innerHTML = `
    <div class="card mario-hero">
      <div class="gros-icone">😈</div>
      <div>
        <h1>Piège Mario !</h1>
        <p>Clique sur un ennemi : il apparaît direct dans le New Super Mario Bros. Wii de Raphaël, avec ton pseudo à l'écran.</p>
        <div class="statut" id="statut"><span class="point"></span><span id="statut-txt">…</span></div>
      </div>
    </div>

    <section>
      <div class="rangee"><h2>🐢 Petits ennemis</h2><span class="small">1 envoi toutes les <b id="d-petit">${statut.small_delay}</b> s</span></div>
      <div class="grille" id="g-petit">${petits.map(carte).join('')}</div>
    </section>

    <section>
      <div class="rangee"><h2>💪 Gros ennemis</h2><span class="small">1 envoi toutes les <b id="d-gros">${statut.big_delay}</b> s</span></div>
      <div class="grille" id="g-gros">${gros.map(carte).join('')}</div>
    </section>

    <section>
      <h2>📜 Derniers envois</h2>
      <div class="flux" id="flux"><div class="empty">Personne n'a encore rien envoyé.</div></div>
    </section>`;

  app.querySelectorAll('.ennemi').forEach(b => b.addEventListener('click', () => envoyer(b)));
  majStatut();
  majAttentes();
}

function majStatut() {
  const el = document.getElementById('statut');
  if (!el) return;
  el.classList.toggle('on', statut.online);
  document.getElementById('statut-txt').textContent = statut.online
    ? 'Raphaël joue en ce moment : vas-y !'
    : 'Le jeu est éteint pour le moment';
  document.getElementById('d-petit').textContent = statut.small_delay;
  document.getElementById('d-gros').textContent = statut.big_delay;
  app.querySelectorAll('.ennemi').forEach(b => { b.disabled = !statut.online; });
}

function majAttentes() {
  for (const taille of ['petit', 'gros']) {
    const grille = document.getElementById('g-' + taille);
    if (!grille) continue;
    const reste = Math.ceil((finAttente[taille] - Date.now()) / 1000);
    grille.classList.toggle('en-attente', reste > 0);
    if (reste > 0) grille.querySelectorAll('.attente').forEach(a => { a.textContent = `⏳ ${reste} s`; });
  }
}

function majFlux(liste) {
  const cle = JSON.stringify(liste.map(x => [x.id, x.status]));
  const zone = document.getElementById('flux');
  if (!zone) return;
  if (cle === dernierFlux) {           // seuls les « il y a … » changent
    zone.querySelectorAll('[data-date]').forEach(s => { s.textContent = ilYa(s.dataset.date); });
    return;
  }
  dernierFlux = cle;
  if (!liste.length) { zone.innerHTML = '<div class="empty">Personne n\'a encore rien envoyé.</div>'; return; }
  zone.innerHTML = liste.map(x => {
    const e = parCle[x.enemy] || { icon: '❓', name: x.enemy };
    const p = x.profil || {};
    return `<div class="envoi">
        ${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="" onerror="this.style.visibility='hidden'">`
                       : `<span class="initiale">${esc((p.username || '?').slice(0, 1).toUpperCase())}</span>`}
        <div class="txt"><b>${esc(p.username || 'Quelqu’un')}</b> a envoyé <b>${esc(e.name)}</b>
          <div class="small" data-date="${esc(x.created_at)}">${ilYa(x.created_at)}</div></div>
        <span class="ic">${visuel(e, 32)}</span>
        <span class="etat ${x.status === 'sent' ? 'arrive' : 'attente'}">${x.status === 'sent' ? 'Dans le jeu' : 'En route'}</span>
      </div>`;
  }).join('');
}

// ---------- données ----------
async function chargerStatut() {
  const { data, error } = await sb.rpc('wuhu_mario_status');
  if (error) { console.warn(error); return; }
  statut = data;
  const maintenant = Date.now();
  finAttente.petit = Math.max(finAttente.petit, maintenant + data.wait_small * 1000);
  finAttente.gros = Math.max(finAttente.gros, maintenant + data.wait_big * 1000);
  majStatut();
}

async function chargerFlux() {
  const { data, error } = await sb.from('wuhu_mario_sends')
    .select('id, enemy, status, created_at, profil:wuhu_profiles(username, avatar_url)')
    .order('id', { ascending: false }).limit(12);
  if (error) { console.warn(error); return; }
  majFlux(data);
}

const ERREURS = {
  hors_ligne: 'Le jeu est éteint pour le moment 😴',
  delai: 'Patience…',
  file_pleine: 'Trop d\'ennemis en route, réessaie dans quelques secondes !',
  membre: 'Il faut être membre du serveur Discord.',
  connexion: 'Connecte-toi d\'abord sur le site.',
  ennemi: 'Cet ennemi n\'est pas disponible.',
};

async function envoyer(bouton) {
  const e = parCle[bouton.dataset.cle];
  if (!e || bouton.disabled) return;
  const taille = e.big ? 'gros' : 'petit';
  if (finAttente[taille] > Date.now()) return;
  bouton.disabled = true;
  const { data, error } = await sb.rpc('wuhu_mario_send', { p_enemy: e.key });
  bouton.disabled = !statut.online;
  if (error) { toast('Oups, ça n\'a pas marché. Réessaie !', 'err'); console.warn(error); return; }
  if (!data.ok) {
    if (data.error === 'delai') finAttente[taille] = Date.now() + data.wait * 1000;
    if (data.error === 'hors_ligne') { statut.online = false; majStatut(); }
    toast(ERREURS[data.error] || 'Impossible pour le moment.', 'err');
    majAttentes();
    return;
  }
  finAttente[taille] = Date.now() + data.wait * 1000;
  bouton.classList.remove('parti'); void bouton.offsetWidth; bouton.classList.add('parti');
  toast(`${e.image_url ? '🍄' : e.icon} ${e.name} envoyé à Mario !`, 'ok');
  majAttentes();
  chargerFlux();
}

// ---------- démarrage ----------
const { data: { session } } = await sb.auth.getSession();
if (!session) {
  pasConnecte('Tu n\'es pas connecté');
} else {
  const { data: moi } = await sb.from('wuhu_profiles')
    .select('username, avatar_url, in_guild').eq('id', session.user.id).maybeSingle();
  if (!moi || !moi.in_guild) {
    pasConnecte(moi ? 'Réservé aux membres du serveur' : 'Profil introuvable');
  } else {
    document.getElementById('user').innerHTML = `<span class="me">${moi.avatar_url
        ? `<img src="${esc(moi.avatar_url)}" alt="" style="width:34px;height:34px;border-radius:50%;object-fit:cover" onerror="this.style.display='none'">`
        : ''}${esc(moi.username)}</span>`;
    const { data: liste, error } = await sb.from('wuhu_mario_enemies')
      .select('key, name, icon, big, sort, image_url').eq('enabled', true).order('sort');
    if (error) {
      app.innerHTML = '<div class="card empty">Impossible de charger les ennemis.</div>';
    } else {
      ennemis = liste;
      parCle = Object.fromEntries(liste.map(e => [e.key, e]));
      await chargerStatut();
      page();
      await chargerFlux();
      setInterval(majAttentes, 250);
      setInterval(() => { chargerStatut(); chargerFlux(); }, 3000);
    }
  }
}
