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
let evenements = [];                       // segments de la roue
let parEvt = {};
let finRoue = 0;                           // fin du délai de la roue (ms)
let raisonRoue = '';
let angleRoue = 0;
let roueEnCours = false;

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
      <p class="muted">Pour envoyer des ennemis dans le jeu et tourner la roue, il faut un compte Discord : connecte-toi sur le site de l'île Wuhu, puis reviens ici.</p>
      <a class="btn primary big" href="./">Aller sur le site</a>
    </div>`;
}

// ---------- affichage ----------
function carte(e) {
  return `<button class="ennemi ${e.big ? 'gros' : ''} ${e.kind === 'bonus' ? 'bonus' : ''}" data-cle="${esc(e.key)}" title="Envoyer ${esc(e.name)}">
      <span class="ic">${visuel(e, 56)}</span><span class="nom">${esc(e.name)}</span>
      <span class="attente"></span>
    </button>`;
}

let estAdmin = false;

function page() {
  const bonus = ennemis.filter(e => e.kind === 'bonus');
  const petits = ennemis.filter(e => !e.big && e.kind !== 'bonus');
  const gros = ennemis.filter(e => e.big && e.kind !== 'bonus');
  app.innerHTML = `
    <div class="card mario-hero">
      <div class="gros-icone">😈</div>
      <div>
        <h1>Piège Mario !</h1>
        <p>Clique sur un ennemi : il apparaît direct dans le New Super Mario Bros. Wii de Raphaël, avec ton pseudo à l'écran.</p>
        <div class="statut" id="statut"><span class="point"></span><span id="statut-txt">…</span></div>
      </div>
    </div>

    <div class="card mort-subite" id="mort-subite" hidden>
      <div class="ms-ic">💀</div>
      <div><h2>MORT SUBITE !</h2><p>Plus aucun délai : envoie des ennemis et tourne la roue autant que tu veux !</p></div>
    </div>
    ${estAdmin ? `<div class="ms-admin"><button class="btn" id="ms-btn">💀 Mort subite</button><span class="small muted">Visible seulement par les admins</span></div>` : ''}

    <section>
      <div class="rangee"><h2>🎡 Roue des événements</h2><span class="small">1 tour toutes les <b id="d-roue">${statutRoue.spin_delay}</b> s par membre</span></div>
      <div class="card roue-zone">
        <div class="roue-cadre">
          <div class="roue-fleche"></div>
          <svg class="roue" id="roue" viewBox="-110 -110 220 220">${dessinRoue()}</svg>
          <button class="roue-centre" id="roue-btn" title="Tourner la roue">TOURNE&nbsp;!</button>
        </div>
        <div class="roue-texte">
          <h3>Déclenche un énorme événement !</h3>
          <p class="muted">Tourne la roue : ce qui sort arrive direct dans le jeu de Raphaël.</p>
          <ul class="roue-liste">${evenements.map(e => `<li><span>${visuel(e, 26)}</span>${esc(e.name)}</li>`).join('')}</ul>
          <div class="roue-etat" id="roue-etat"></div>
        </div>
      </div>
    </section>

    <section>
      <div class="rangee"><h2>🎁 Bonus pour Raphaël</h2><span class="small">Sois sympa : offre-lui un pouvoir !</span></div>
      <div class="grille" id="g-bonus">${bonus.map(carte).join('')}</div>
    </section>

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
  document.getElementById('roue-btn').addEventListener('click', tournerRoue);
  document.getElementById('ms-btn')?.addEventListener('click', basculerMortSubite);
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
  const ms = !!statut.sudden_death;
  document.getElementById('mort-subite').hidden = !ms;
  document.body.classList.toggle('mode-ms', ms);
  const d = document.getElementById('d-roue'); if (d) d.textContent = ms ? 0 : statutRoue.spin_delay;
  const b = document.getElementById('ms-btn');
  if (b) { b.textContent = ms ? '🛑 Arrêter la mort subite' : '💀 Activer la mort subite'; b.classList.toggle('on', ms); }
  app.querySelectorAll('.ennemi').forEach(b => { b.disabled = !statut.online; });
  majRoue();
}

async function basculerMortSubite() {
  const b = document.getElementById('ms-btn');
  b.disabled = true;
  const { data, error } = await sb.rpc('wuhu_mario_set_sudden_death', { p_on: !statut.sudden_death });
  b.disabled = false;
  if (error || !data?.ok) { alert('Impossible : réservé aux admins.'); return; }
  statut.sudden_death = data.sudden_death;
  majStatut();
}

// ---------- roue ----------
let statutRoue = { spin_delay: 120, spin_global: 45, wait_mine: 0, wait_all: 0 };

function dessinRoue() {
  const n = evenements.length || 1;
  const pas = 360 / n;
  const point = (a, r) => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r];
  return evenements.map((e, i) => {
    const [x1, y1] = point(i * pas, 100), [x2, y2] = point((i + 1) * pas, 100);
    const [tx, ty] = point((i + .5) * pas, 62);
    const grand = pas > 180 ? 1 : 0;
    const icone = e.image_url
      ? `<image href="${esc(e.image_url)}" x="${tx - 18}" y="${ty - 26}" width="36" height="36" transform="rotate(${(i + .5) * pas} ${tx} ${ty})"/>`
      : `<text x="${tx}" y="${ty - 4}" font-size="30" text-anchor="middle" dominant-baseline="middle" transform="rotate(${(i + .5) * pas} ${tx} ${ty})">${esc(e.icon)}</text>`;
    return `<path d="M0 0 L${x1} ${y1} A100 100 0 ${grand} 1 ${x2} ${y2} Z" fill="${esc(e.color)}" stroke="#fff" stroke-width="3"/>
      ${icone}
      <text x="${tx}" y="${ty + 22}" font-size="10.5" font-weight="800" fill="#fff" text-anchor="middle" transform="rotate(${(i + .5) * pas} ${tx} ${ty})">${esc(e.name)}</text>`;
  }).join('') + '<circle r="100" fill="none" stroke="#fff" stroke-width="6"/>';
}

function majRoue() {
  const btn = document.getElementById('roue-btn');
  const etat = document.getElementById('roue-etat');
  if (!btn) return;
  const reste = Math.ceil((finRoue - Date.now()) / 1000);
  btn.disabled = roueEnCours || !statut.online || reste > 0;
  if (!statut.online) etat.textContent = '😴 Le jeu est éteint pour le moment';
  else if (roueEnCours) etat.textContent = '🎡 La roue tourne…';
  else if (reste > 0) etat.textContent = raisonRoue === 'global'
    ? `⏳ Un événement vient d'avoir lieu : la roue revient dans ${reste} s`
    : `⏳ Tu pourras retourner la roue dans ${reste} s`;
  else etat.textContent = '✨ La roue est prête !';
}

async function chargerRoue() {
  const { data, error } = await sb.rpc('wuhu_mario_spin_status');
  if (error) { console.warn(error); return; }
  statutRoue = data;
  if (roueEnCours) return;
  const mine = Date.now() + data.wait_mine * 1000, all = Date.now() + data.wait_all * 1000;
  if (Math.max(mine, all) > finRoue) { finRoue = Math.max(mine, all); raisonRoue = mine >= all ? 'moi' : 'global'; }
}

async function tournerRoue() {
  if (roueEnCours) return;
  roueEnCours = true; majRoue();
  const { data, error } = await sb.rpc('wuhu_mario_spin');
  if (error || !data.ok) {
    roueEnCours = false;
    if (data?.wait) { finRoue = Date.now() + data.wait * 1000; raisonRoue = data.error === 'delai_global' ? 'global' : 'moi'; }
    if (data?.error === 'hors_ligne') { statut.online = false; majStatut(); }
    toast(error ? 'Oups, la roue est bloquée. Réessaie !' : (ERREURS[data.error] || 'Impossible pour le moment.'), 'err');
    majRoue();
    return;
  }
  // on fait atterrir la roue sur l'événement tiré par la base
  const i = evenements.findIndex(e => e.key === data.event);
  const pas = 360 / evenements.length;
  const cible = 360 - (i + .5) * pas + (Math.random() - .5) * pas * .6;
  angleRoue = angleRoue - (angleRoue % 360) + 360 * 6 + cible;
  const roue = document.getElementById('roue');
  roue.style.transform = `rotate(${angleRoue}deg)`;
  setTimeout(() => {
    roueEnCours = false;
    finRoue = Date.now() + data.wait * 1000; raisonRoue = 'moi';
    const e = parEvt[data.event] || { icon: data.icon, name: data.name };
    toast(`${e.icon} ${e.name} chez Raphaël !`, 'ok');
    document.querySelector('.roue-cadre').classList.add('gagne');
    setTimeout(() => document.querySelector('.roue-cadre')?.classList.remove('gagne'), 1600);
    majRoue();
    chargerFlux();
  }, 4600);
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
  const cle = JSON.stringify(liste.map(x => [x.type, x.id, x.status]));
  const zone = document.getElementById('flux');
  if (!zone) return;
  if (cle === dernierFlux) {           // seuls les « il y a … » changent
    zone.querySelectorAll('[data-date]').forEach(s => { s.textContent = ilYa(s.dataset.date); });
    return;
  }
  dernierFlux = cle;
  if (!liste.length) { zone.innerHTML = '<div class="empty">Personne n\'a encore rien envoyé.</div>'; return; }
  zone.innerHTML = liste.map(x => {
    const roue = x.type === 'roue';
    const e = roue ? (parEvt[x.event] || { icon: '🎡', name: x.event }) : (parCle[x.enemy] || { icon: '❓', name: x.enemy });
    const p = x.profil || {};
    return `<div class="envoi ${roue ? 'envoi-roue' : ''}">
        ${p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="" onerror="this.style.visibility='hidden'">`
                       : `<span class="initiale">${esc((p.username || '?').slice(0, 1).toUpperCase())}</span>`}
        <div class="txt"><b>${esc(p.username || 'Quelqu’un')}</b> ${roue ? 'a fait tourner la roue : ' : 'a envoyé '}<b>${esc(e.name)}</b>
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
  const [envois, tours] = await Promise.all([
    sb.from('wuhu_mario_sends').select('id, enemy, status, created_at, profil:wuhu_profiles(username, avatar_url)')
      .order('id', { ascending: false }).limit(12),
    sb.from('wuhu_mario_spins').select('id, event, status, created_at, profil:wuhu_profiles(username, avatar_url)')
      .order('id', { ascending: false }).limit(6),
  ]);
  if (envois.error) { console.warn(envois.error); return; }
  const liste = [...envois.data.map(x => ({ ...x, type: 'envoi' })), ...(tours.data || []).map(x => ({ ...x, type: 'roue' }))]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 14);
  majFlux(liste);
}

const ERREURS = {
  hors_ligne: 'Le jeu est éteint pour le moment 😴',
  delai: 'Patience…',
  file_pleine: 'Trop d\'ennemis en route, réessaie dans quelques secondes !',
  membre: 'Il faut être membre du serveur Discord.',
  connexion: 'Connecte-toi d\'abord sur le site.',
  ennemi: 'Cet ennemi n\'est pas disponible.',
  delai_global: 'Un événement vient d\'avoir lieu, patience !',
  vide: 'Aucun événement disponible pour le moment.',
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
  pasConnecte('Il faut un compte Discord');
} else {
  const { data: moi } = await sb.from('wuhu_profiles')
    .select('username, avatar_url, in_guild, is_admin').eq('id', session.user.id).maybeSingle();
  if (!moi || !moi.in_guild) {
    pasConnecte(moi ? 'Réservé aux membres du serveur' : 'Profil introuvable');
  } else {
    estAdmin = !!moi.is_admin;
    document.getElementById('user').innerHTML = `<span class="me">${moi.avatar_url
        ? `<img src="${esc(moi.avatar_url)}" alt="" style="width:34px;height:34px;border-radius:50%;object-fit:cover" onerror="this.style.display='none'">`
        : ''}${esc(moi.username)}</span>`;
    const { data: liste, error } = await sb.from('wuhu_mario_enemies')
      .select('key, name, icon, big, sort, image_url, kind').eq('enabled', true).order('sort');
    if (error) {
      app.innerHTML = '<div class="card empty">Impossible de charger les ennemis.</div>';
    } else {
      ennemis = liste;
      parCle = Object.fromEntries(liste.map(e => [e.key, e]));
      const { data: evts } = await sb.from('wuhu_mario_spin_events')
        .select('key, name, icon, color, image_url').eq('enabled', true).order('sort').order('key');
      evenements = evts || [];
      parEvt = Object.fromEntries(evenements.map(e => [e.key, e]));
      await Promise.all([chargerStatut(), chargerRoue()]);
      page();
      await chargerFlux();
      setInterval(() => { majAttentes(); majRoue(); }, 250);
      setInterval(() => { chargerStatut(); chargerFlux(); chargerRoue(); }, 3000);
    }
  }
}
