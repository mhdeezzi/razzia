// Nouveau site d'accueil en construction (/nvsite) : photo plein écran, slogan en bas à gauche, logo Razzia en blanc,
// menu transparent qui passe du noir au blanc selon le fond, puis la photo prolongée en dégradé avec les écrans du site.
// Ne remplace rien pour l'instant : la page d'accueil actuelle reste sur / et /accueil.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ArrowRight, Basketball, Check, CheckCircle, List as MenuIcon, Plus, SoccerBall, TennisBall, X } from '@phosphor-icons/react';
// Inter Tight, la police du site.
import '@fontsource-variable/inter-tight';
import { Link } from './ui.tsx';
import { loadRecord } from './record.tsx';
import { WarpBg } from './shaders.tsx';
import { PLANS, Phone, QA_V2, SIGNUP } from './landinghome.tsx';
import './nvsite.css';
// Photo d'origine (Unsplash, 5400 px) en AVIF de haute qualité, couleurs non sous-échantillonnées ; JPEG pour les
// navigateurs sans AVIF. Le WebP précédent lissait le grain de la roche et faisait des marches dans le ciel.
import falaiseJpg from './assets/nv/falaise-2560.jpg';
import falaiseTelJpg from './assets/nv/falaise-tel.jpg';
import falaiseSuite from './assets/nv/falaise-suite.avif';
import markBlanc from './assets/nv/razzia-mark-blanc.webp';
import progFoot from './assets/lp/prog-foot.webp';
import vilTop from './assets/lp/foot-vil-top.webp';
import vilPick from './assets/lp/foot-vil-pick.webp';
import flip from './assets/lp/nba-flip-verdict.webp';
import suivi from './assets/lp/suivi-tk.webp';

const still = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Défilement doux vers une partie de la page (menu, boutons « Voir… »). */
function jump(e: MouseEvent, id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  e.preventDefault();
  el.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
  history.replaceState(history.state, '', `#${id}`);
}

/** Boutons repris de Wensity : blanc bombé à double contour, ou verre discret ; la flèche glisse au survol. */
function Btn({ href, children, kind = 'main', small }: { href: string; children: ReactNode; kind?: 'main' | 'glass' | 'dark' | 'gold'; small?: boolean }) {
  const cls = `nv-btn is-${kind}${small ? ' is-small' : ''}`;
  const inner = (
    <>
      <span>{children}</span>
      <ArrowRight className="nv-btn-ar" size={small ? 14 : 16} weight="bold" />
    </>
  );
  if (href.startsWith('#'))
    return (
      <a href={href} className={cls} onClick={(e) => jump(e, href.slice(1))}>
        {inner}
      </a>
    );
  return (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  );
}

// ——— Couleur du menu, élément par élément ———
// Chaque élément du menu (logo, liens, burger) regarde ce qui est juste sous lui : la photo ou son prolongement (on lit
// leurs pixels), un dégradé, une carte sombre… et passe en noir sur du clair, en blanc sur du foncé.
const DEEP = '#0b1b20';
const SAND = '#d6d3c7';
const DEEP_L = 0.1; // clarté du bleu nuit
type RGB = [number, number, number];
const lum = ([r, g, b]: RGB) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Pixels des images du haut (photo, prolongement), réduites à 200 px de large, pour lire leur couleur sous un point. */
const pix = new Map<string, { w: number; h: number; px: Uint8ClampedArray }>();
function imgColor(x: number, y: number): RGB | null {
  for (const img of document.querySelectorAll<HTMLImageElement>('.nv-photo img')) {
    const r = img.getBoundingClientRect();
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) continue;
    if (!img.complete || !img.naturalWidth) return null;
    let p = pix.get(img.currentSrc);
    if (!p) {
      const w = 200, h = Math.max(1, Math.round((200 * img.naturalHeight) / img.naturalWidth));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      p = { w, h, px: ctx.getImageData(0, 0, w, h).data };
      pix.set(img.currentSrc, p);
    }
    // Les images sont posées à leurs proportions exactes : un point de l'écran = la même fraction de l'image.
    const u = (x - r.left) / r.width, v = (y - r.top) / r.height;
    const c: RGB = [0, 0, 0];
    let n = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const cx = Math.min(p.w - 1, Math.max(0, Math.round(u * p.w) + dx));
        const cy = Math.min(p.h - 1, Math.max(0, Math.round(v * p.h) + dy));
        const k = (cy * p.w + cx) * 4;
        c[0] += p.px[k];
        c[1] += p.px[k + 1];
        c[2] += p.px[k + 2];
        n++;
      }
    return [c[0] / n, c[1] / n, c[2] / n];
  }
  return null;
}

/** La zone [data-tone] affichée sous un point (le menu mis à part). */
function zoneAt(x: number, y: number, nav: Element | null) {
  const hit = document.elementsFromPoint(x, y).find((e) => !nav?.contains(e));
  return hit?.closest<HTMLElement>('[data-tone]') ?? null;
}

/** Clarté (0 noir, 1 blanc) de ce qui est affiché sous un point. */
function lightAt(x: number, y: number, nav: Element): number {
  const zone = zoneAt(x, y, nav);
  if (!zone) return DEEP_L;
  const t = zone.dataset.tone;
  if (t === 'light') return 0.85;
  if (t === 'dark') return DEEP_L;
  if (t === 'photo' || t === 'flow') {
    const c = imgColor(x, y) ?? (t === 'photo' ? heroColor(y) : null);
    return c ? lum(c) : t === 'photo' ? 0.7 : DEEP_L;
  }
  if (t === 'split') {
    // Dégradé vertical : un ton au-dessus de la limite, l'autre en dessous.
    const r = zone.getBoundingClientRect();
    const top = zone.dataset.first === 'light' ? 0.85 : DEEP_L;
    return (y - r.top) / r.height < Number(zone.dataset.split ?? 0.5) ? top : 0.95 - top;
  }
  return DEEP_L;
}

function useAdaptiveTone(nav: React.RefObject<HTMLElement>) {
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      const el = nav.current;
      if (!el) return;
      el.querySelectorAll<HTMLElement>('[data-adapt]').forEach((it) => {
        const r = it.getBoundingClientRect();
        if (!r.width) return;
        // Trois points sur la largeur de l'élément : un logo à cheval sur deux fonds prend la moyenne.
        const l = [0.2, 0.5, 0.8].reduce((s, f) => s + lightAt(r.left + r.width * f, r.top + r.height / 2, el), 0) / 3;
        it.dataset.on = l > 0.55 ? 'light' : 'dark';
      });
    };
    const on = () => void (raf ||= requestAnimationFrame(read));
    read();
    // La photo arrive après le menu : on relit dès qu'une image finit de charger.
    document.addEventListener('load', on, true);
    addEventListener('scroll', on, { passive: true });
    addEventListener('resize', on);
    return () => {
      document.removeEventListener('load', on, true);
      removeEventListener('scroll', on);
      removeEventListener('resize', on);
      cancelAnimationFrame(raf);
    };
  }, [nav]);
}

/** Apparition au défilement, une seule fois. */
function useReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.nv [data-in]')];
    if (still()) return void els.forEach((e) => e.classList.add('is-in'));
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add('is-in'), io.unobserve(e.target))), { rootMargin: '0px 0px -12% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

const LINKS: Array<[string, string]> = [
  ['fonctionnalites', 'Fonctionnalités'],
  ['tarifs', 'Tarifs'],
  ['questions', 'Questions'],
];

function Nav() {
  const ref = useRef<HTMLElement>(null);
  useAdaptiveTone(ref);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [open]);
  return (
    <nav className="nv-nav" ref={ref}>
      <a href="#haut" className="nv-mark" data-adapt aria-label="Razzia, haut de page" onClick={(e) => jump(e, 'haut')}>
        <img src={markBlanc} alt="" width={48} height={31} />
      </a>
      <div className="nv-links">
        {LINKS.map(([id, label]) => (
          <a key={id} href={`#${id}`} data-adapt onClick={(e) => jump(e, id)}>
            {label}
          </a>
        ))}
      </div>
      <div className="nv-nav-r">
        <span className="nv-login-w" data-adapt>
          <Link href="/compte" className="nv-login">
            Se connecter
          </Link>
        </span>
        <Btn href={SIGNUP} small>
          Essayer<span className="nv-wide"> gratuitement</span>
        </Btn>
        <button type="button" className="nv-burger" data-adapt aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'} aria-expanded={open} aria-controls="nv-menu" onClick={() => setOpen((o) => !o)}>
          {open ? <X size={20} weight="bold" /> : <MenuIcon size={20} weight="bold" />}
        </button>
      </div>
      {open && (
        <div id="nv-menu" className="nv-menu" onClick={() => setOpen(false)}>
          {LINKS.map(([id, label]) => (
            <a key={id} href={`#${id}`} onClick={(e) => jump(e, id)}>
              {label}
            </a>
          ))}
          <Link href="/compte">Se connecter</Link>
        </div>
      )}
    </nav>
  );
}

// ——— La photo du haut, affichée pixel pour pixel ———
// Un navigateur adoucit une photo dès qu'il doit la réduire, même un peu (Chrome surtout). La photo existe donc en
// 18 largeurs (et en cadrage carré pour téléphone, en 9 tailles), tirées de l'original 5 400 px : on prend celle
// qui couvre l'écran à sa résolution réelle, avec un peu de marge pour l'entrée, et on la pose au pixel près.
// Une fois l'entrée finie, chaque pixel affiché est un pixel du fichier.
const HERO = import.meta.glob<string>('./assets/nv/hero/*.avif', { eager: true, query: '?url', import: 'default' });
type Cut = { w: number; h: number; url: string };
const cutsOf = (k: 'd' | 't'): Cut[] =>
  Object.entries(HERO)
    .flatMap(([p, url]) => {
      const m = p.match(/\/([dt])-(\d+)x(\d+)\.avif$/);
      return m && m[1] === k ? [{ w: Number(m[2]), h: Number(m[3]), url }] : [];
    })
    .sort((a, b) => a.w - b.w);
const DESK = cutsOf('d'), TEL = cutsOf('t');
// Le prolongement (falaise-suite.avif) : les 1 800 dernières lignes de l'original, retournées comme un reflet, de plus
// en plus floues et fondues dans le bleu nuit. C'est un bloc à part, juste sous le haut de page, à la même échelle.
const EXT_ROWS = 1800;
// Couleur moyenne de chaque bande horizontale de la photo (48 bandes, de haut en bas, milieu de l'image), relevée sur
// l'original : la couleur à mettre sous l'heure est connue dès le premier affichage, sans attendre la photo.
const BANDS = {
  t: 'c3c7be c4c7be c5c7bd c5c7bc c5c6ba c5c5b9 c5c4b7 c5c2b6 c4c0b4 c5c0b3 c5bfb1 c3bcaf beb8ab b8b3a7 adaba1 a8a79d a1a199 989a94 939792 8d928e 858c8a 7f8886 7c8584 7b8584 788281 768181 758080 717d7e 6a797b 647578 5d7175 586e72 536a6e 495859 394343 374040 454642 484641 3e403c 3b3c38 3d3d3a 313735 2a3333 303533 383835 3c3934 3a3732 36332e'.split(' '),
  d: 'aec0bf b1c3c1 b5c5c2 b8c6c3 bac8c4 bdc9c4 bfcac5 c2ccc6 c4cdc6 c6cec7 c8cfc8 cacfc8 cbcfc7 cccfc7 cdcfc6 cdcfc4 cdcec3 cecdc1 cecbbf cdcabd cdc8bb ccc6b8 c8c2b4 c3beb0 bcb7ab b0aea4 a5a59c 929791 868e8a 7c8785 768282 707e7e 68787a 5f7376 576e72 50696e 4b6569 435a5d 3d5356 3e5253 394d4e 334749 304446 283f42 253b3e 25393b 233638 1f3335'.split(' '),
};
// Téléphone : la photo en 40 × 40 px, floue, affichée tout de suite pendant que la vraie charge.
const PH_TEL = 'data:image/webp;base64,UklGRr4AAABXRUJQVlA4ILIAAAAwBwCdASooACgAPqE+mkmmIyKhONksAMAUCWMAwB/DCPPzgjM6yTVcLVMhap2a7gVbsTftoDwyn2p2kZQSSespniwA/vEH1TTwvPO4vYituoIzwDlzqHk+nIw941Ffbu8ZKFBo+HsaMcRv0xn9xUWvTYWlnRm/aiIMuoVNl3MoVUJ2ty35+uXAbB9LTaoQITdqFHFqv7nUc9+703xHLy8btfyj41q5/nGkphNAMRX+t9AA';
/** Couleur de la photo à une hauteur donnée (0 = haut, 1 = bas). */
function bandColor(tel: boolean, v: number): RGB {
  const b = BANDS[tel ? 't' : 'd'];
  const at = Math.min(b.length - 1, Math.max(0, v * b.length - 0.5));
  const i = Math.floor(at), k = at - i;
  const rgb = (h: string) => [0, 2, 4].map((o) => parseInt(h.slice(o, o + 2), 16));
  const a = rgb(b[i]), z = rgb(b[Math.min(b.length - 1, i + 1)]);
  return [0, 1, 2].map((n) => a[n] + (z[n] - a[n]) * k) as RGB;
}
/** Cadrage actuel de la photo du haut (posé par Top), pour lire sa couleur sans attendre qu'elle charge. */
let heroFrame: Frame | null = null;
/** Couleur de la photo du haut sous un point de l'écran, d'après son cadrage. */
function heroColor(y: number): RGB | null {
  const el = document.getElementById('haut');
  if (!heroFrame || !el) return null;
  const top = el.getBoundingClientRect().top + heroFrame.y;
  return bandColor(heroFrame.tel, (y - top) / heroFrame.h);
}

type Frame = { tel: boolean; url: string; jpg: string; w: number; h: number; x: number; y: number; ox: number; s0: number; ov: number; ext: { x: number; w: number; h: number } };
/** Taille et place de la photo (px CSS, alignés sur les pixels réels) pour un haut de page de hw × hh. */
function frameFor(hw: number, hh: number): Frame {
  const dpr = devicePixelRatio || 1;
  const tel = hw <= 700;
  const cuts = tel ? TEL : DESK;
  const W = Math.round(hw * dpr), H = Math.round(hh * dpr);
  const need = Math.max(W, (H * cuts[0].w) / cuts[0].h); // largeur en pixels réels pour couvrir l'écran
  const c = cuts.find((x) => x.w >= need * 1.04) ?? cuts[cuts.length - 1];
  const k = Math.max(1, need / c.w); // agrandie seulement si l'écran dépasse la plus grande (au-delà de 5K)
  const bw = Math.round(c.w * k), bh = Math.round(c.h * k);
  // Cadrage : la photo est calée en bas (le bas de la vallée, la falaise et le personnage), pour que le prolongement
  // reprenne exactement là où elle s'arrête. Plus à droite sur un écran en hauteur, pour garder l'homme.
  // Téléphone : la photo est la moitié droite de l'original, sans le haut du ciel.
  const ox = tel ? 0.5 : hw / hh < 1.2 ? 0.74 : 0.5;
  // Le prolongement couvre toute la largeur de l'original ; la photo téléphone n'en est que la moitié droite.
  const ew = Math.round(tel ? bw * 2 : bw), ex = tel ? -Math.round(bw) : 0;
  return {
    tel,
    url: c.url,
    jpg: tel ? falaiseTelJpg : falaiseJpg,
    w: bw / dpr,
    h: bh / dpr,
    x: Math.round((W - bw) * ox) / dpr,
    // Arrondi vers le haut : la photo descend toujours jusqu'au bas du haut de page, jamais un demi-pixel avant.
    y: (Math.ceil(hh * dpr - 0.01) - bh) / dpr,
    ox,
    // Entrée : la photo part un peu en retrait (jamais au point de laisser voir un bord) et avance jusqu'à sa taille.
    s0: Math.min(1, Math.max(need / bw, 1 / 1.06)),
    // Le prolongement remonte de 2 pixels réels sur la photo : aucune ligne de fond ne peut passer entre les deux.
    ov: 2 / dpr,
    ext: { x: ex / dpr, w: ew / dpr, h: Math.round((ew * EXT_ROWS) / 5400) / dpr },
  };
}

/** Le haut de page (photo + slogan) et, juste dessous, le prolongement de la photo. Deux blocs côte à côte dans la
 *  page, chacun découpé à ses propres bords : rien ne déborde (Safari coupait parfois ce qui dépassait du haut de page). */
function Top() {
  const hero = useRef<HTMLElement>(null);
  const [f, setF] = useState<Frame | null>(null);
  const [st, setSt] = useState<'wait' | 'in' | 'done'>('wait');
  useLayoutEffect(() => {
    const el = hero.current;
    if (!el) return;
    let t = 0;
    let mq: MediaQueryList | null = null;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const n = frameFor(r.width, r.height);
      heroFrame = n;
      setF((o) => (o && o.url === n.url && o.w === n.w && o.h === n.h && o.x === n.x && o.y === n.y && o.ov === n.ov ? o : n));
      // Écran déplacé vers un autre moniteur (autre densité de pixels) : on recalcule aussi.
      mq?.removeEventListener('change', fit);
      mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mq.addEventListener('change', fit);
    };
    const later = () => {
      clearTimeout(t);
      t = window.setTimeout(fit, 120);
    };
    fit();
    addEventListener('resize', later);
    return () => {
      removeEventListener('resize', later);
      mq?.removeEventListener('change', fit);
      clearTimeout(t);
    };
  }, []);
  // Filet de sécurité : si la fin de l'entrée n'est pas signalée (onglet en arrière-plan…), on la termine quand même.
  useEffect(() => {
    if (st !== 'in') return;
    const t = window.setTimeout(() => setSt('done'), 3400);
    return () => clearTimeout(t);
  }, [st]);
  return (
    <>
      <header id="haut" ref={hero} className="nv-hero" data-tone="photo">
        {f?.tel && <div className="nv-ph" style={{ left: f.x, top: f.y, width: f.w, height: f.h, backgroundImage: `url(${PH_TEL})` }} />}
        {f && (
          <div
            className={`nv-photo ${st}`}
            style={{ left: f.x, top: f.y, width: f.w, height: f.h, transformOrigin: `${f.ox * f.w}px ${f.h}px`, '--s0': f.s0 } as CSSProperties}
            onAnimationEnd={(e) => e.target === e.currentTarget && e.animationName === 'nv-push' && setSt('done')}
          >
            <picture>
              <source type="image/avif" srcSet={f.url} />
              <img
                src={f.jpg}
                alt="Un homme au bord d’une falaise, face à une vallée de montagnes dans la brume."
                onLoad={() => setSt((s) => (s === 'wait' ? 'in' : s))}
                {...{ fetchpriority: 'high' }}
              />
            </picture>
          </div>
        )}
        {/* iPhone : le haut de la page se fond dans la couleur que Safari met sous l'heure (fixe, dès l'arrivée). */}
        <i className="nv-cap" />
        <div className="nv-hero-copy">
          <h1>
            <span className="nv-line" style={{ '--d': 0 } as CSSProperties}>Le match, 25 000 fois</span>
            <span className="nv-line" style={{ '--d': 1 } as CSSProperties}>avant le vrai.</span>
          </h1>
          <p className="nv-line" style={{ '--d': 2 } as CSSProperties}>
            Razzia rejoue chaque match avant le coup d’envoi : qui gagne, de combien, et quel pari passe le plus souvent.
          </p>
          <div className="nv-cta nv-line" style={{ '--d': 3 } as CSSProperties}>
            <Btn href={SIGNUP} small>Essayer 3 jours gratuits</Btn>
            <Btn href="#fonctionnalites" kind="glass" small>
              Voir comment
            </Btn>
          </div>
        </div>
      </header>
      {/* Le prolongement : même échelle et même entrée que la photo (même point d'appui), donc aucun décalage. */}
      <div className="nv-suite" aria-hidden="true">
        {f && (
          <div className="nv-suite-in" style={{ height: f.ext.h + f.ov, '--ov': `${f.ov}px` } as CSSProperties}>
            <div
              className={`nv-photo ${st}`}
              style={{ left: f.x + f.ext.x, top: 0, width: f.ext.w, height: f.ext.h, transformOrigin: `${f.ox * f.w - f.ext.x}px ${f.ov}px`, '--s0': f.s0 } as CSSProperties}
            >
              <img src={falaiseSuite} alt="" {...{ fetchpriority: 'high' }} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

type Feat = { id: string; n: string; kicker: string; t: ReactNode; d: ReactNode; pts: string[]; src: string; color?: 'noir' | 'bleu' | 'graphite'; chip: ReactNode };

const FEATS: Feat[] = [
  {
    id: 'programme', n: '01', kicker: 'Le programme', src: progFoot,
    t: <>Tous les matchs du soir,<br />au même endroit.</>,
    d: 'Foot, NBA et tennis ATP : chaque match avec ses cotes, les compos et le favori de Razzia, sur une seule page.',
    pts: ['Ligue 1, Premier League, LaLiga, Serie A, Bundesliga, Ligue des Champions, Ligue Europa', 'NBA et tennis ATP', 'Toute la journée simulée en un clic'],
    chip: (
      <div className="nv-chip nv-chip-sports">
        <span className="nv-chip-k">Ce soir</span>
        <b>20 matchs simulés</b>
        <span className="nv-chip-ic">
          <SoccerBall size={16} weight="fill" /> <Basketball size={16} weight="fill" /> <TennisBall size={16} weight="fill" />
        </span>
      </div>
    ),
  },
  {
    id: 'simulation', n: '02', kicker: 'La simulation', src: vilTop, color: 'bleu',
    t: <>Le match joué 25 000 fois<br />avant le coup d’envoi.</>,
    d: 'Forme, fatigue, absents, compos officielles : Razzia rejoue la rencontre et en tire le score le plus probable, les buteurs et le déroulé du match.',
    pts: ['Score le plus probable et déroulé du match', 'Compos officielles : relance 30 minutes avant', 'Absents de dernière minute pris en compte'],
    chip: (
      <div className="nv-chip nv-chip-count">
        <span className="nv-chip-k">Villarreal ou nul</span>
        <b className="nv-num">21 690</b>
        <span className="nv-chip-sub">matchs gagnés sur 25 000 simulés</span>
        <i className="nv-chip-bar"><i style={{ width: '87%' }} /></i>
      </div>
    ),
  },
  {
    id: 'pari', n: '03', kicker: 'Le pari', src: vilPick,
    t: <>Le pari qui passe le plus souvent,<br />et sa vraie cote.</>,
    d: 'Vainqueur, double chance, handicap, sets, buteurs : chaque pari avec sa vraie chance. La Cote Razzia se lit à côté de la cote du bookmaker, et tu vois l’écart d’un coup d’œil.',
    pts: ['Pronostics par catégorie', 'Combinés testés en foot et en tennis', 'Razzia assuré et Value signalés'],
    chip: (
      <div className="nv-chip nv-chip-odds">
        <span className="nv-chip-k">Villarreal ou nul</span>
        <p>
          <span>Cote Razzia</span>
          <b className="mono">1,15</b>
        </p>
        <p>
          <span>Cote</span>
          <b className="mono">1,07</b>
        </p>
      </div>
    ),
  },
  {
    id: 'serre', n: '04', kicker: 'Pile ou face', src: flip, color: 'graphite',
    t: <>Quand c’est trop serré,<br />Razzia te le dit.</>,
    d: 'Un match à pile ou face est marqué « Déconseillé », avec le pari plus sûr à la place. Le meilleur pari, c’est parfois de ne pas parier.',
    pts: ['Matchs imprévisibles signalés', 'Le handicap qui passe plus souvent', 'Aucun pronostic forcé'],
    chip: (
      <div className="nv-chip nv-chip-warn">
        <span className="nv-tag-red">Déconseillé</span>
        <p>
          Plus sûr : <b>Clippers +10,5</b>
        </p>
        <span className="nv-chip-sub">passe dans 80,1 % des simulations</span>
      </div>
    ),
  },
  {
    id: 'suivi', n: '05', kicker: 'Ton suivi', src: suivi,
    t: <>Ton ticket se coche tout seul,<br />en direct.</>,
    d: 'Ajoute tes paris d’un geste. Simples ou combinés, chaque sélection est validée dès qu’elle passe, et le gain se met à jour.',
    pts: ['Simples et combinés', 'Cotes en direct', 'Chaque sélection validée toute seule'],
    chip: (
      <div className="nv-stack">
        {[
          ['Alcaraz gagne', 'Shelton – Alcaraz · 1,29'],
          ['Ruud gagne', 'Tirante – Ruud · 1,62'],
          ['Mensik gagne', 'Ymer – Mensik · 1,38'],
        ].map(([t, s], i) => (
          <div key={t} className="nv-note" style={{ '--k': i } as CSSProperties}>
            <span className="nv-note-ic">
              <CheckCircle size={18} weight="fill" />
            </span>
            <div>
              <b>{t}</b>
              <span>{s}</span>
            </div>
            <span className="nv-note-t">{i === 0 ? 'à l’instant' : `${i * 2} min`}</span>
          </div>
        ))}
      </div>
    ),
  },
];

/** Une fonctionnalité : texte à gauche, l'écran du site à droite dans l'iPhone, une carte en verre posée dessus. */
function Feature({ f }: { f: Feat }) {
  return (
    <section className="nv-feat" aria-labelledby={`nv-${f.id}`}>
      <div className="nv-feat-copy" data-in>
        <span className="nv-kicker">
          <i>{f.n}</i> {f.kicker}
        </span>
        <h2 id={`nv-${f.id}`}>{f.t}</h2>
        <p>{f.d}</p>
        <ul>
          {f.pts.map((p) => (
            <li key={p}>
              <Check size={15} weight="bold" /> {p}
            </li>
          ))}
        </ul>
      </div>
      <div className="nv-feat-shot" data-in>
        <span className="nv-halo" aria-hidden="true" />
        <div className="nv-tilt">
          <Phone src={f.src} color={f.color} lazy />
        </div>
        <div className="nv-float" aria-hidden="true">{f.chip}</div>
      </div>
    </section>
  );
}

/** Bilan public, le même que sur le site ; derniers chiffres relevés à la main si le bilan ne répond pas. */
const PROOF: Array<{ sport: 'foot' | 'nba' | 'atp'; name: string; won: number; n: number }> = [
  { sport: 'foot', name: 'Football', won: 37, n: 40 },
  { sport: 'nba', name: 'NBA', won: 124, n: 143 },
  { sport: 'atp', name: 'Tennis ATP', won: 85, n: 102 },
];

function Proof() {
  const [rows, setRows] = useState(PROOF);
  useEffect(() => {
    let on = true;
    void Promise.all(PROOF.map((p) => loadRecord(p.sport).then((r) => ({ ...p, won: r.rows.filter((x) => x.won).length, n: r.rows.length }))))
      .then((list) => on && list.every((x) => x.n >= 5) && setRows(list))
      .catch(() => undefined);
    return () => void (on = false);
  }, []);
  return (
    <section className="nv-proof" data-in aria-label="Bilan public">
      <p className="nv-proof-t">Bilan public depuis le début de la saison. Tout est compté, même les ratés.</p>
      <div className="nv-proof-row">
        {rows.map((r) => (
          <div key={r.sport}>
            <b>{Math.round((r.won / r.n) * 100)} %</b>
            <span>
              {r.name} · {r.won} sur {r.n}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

const MARBRE_VALLEE = ['#06151a', '#1b454b', '#0a1e23', '#5f8f90', '#10292e', '#b9cfca', '#0c2227'];
const MARBRE_FALAISE = ['#150d08', '#6e4426', '#24160d', '#c89558', '#3a2414', '#f1d9a6', '#1d120b'];

// Lignes de Premium retirées sur cette page : « En feu ce soir… » partout ; deux autres seulement quand les cartes sont
// l'une sous l'autre (téléphone), pour que Premium ne soit pas beaucoup plus longue que Lifetime.
const PLAN_DROP = ['En feu ce soir, chat noir, où va l’argent'];
const PLAN_TEL_HIDE = ['Razzia assuré, pile ou face et Value', 'Compos officielles et relance automatique avant le match'];

function Plans() {
  return (
    <section id="tarifs" className="nv-plans" data-tone="light">
      <div className="nv-head" data-in>
        <span className="nv-kicker">Tarifs</span>
        <h2>Deux formules, tout Razzia dans les deux.</h2>
        <p>Premium commence par 3 jours d’essai gratuit. Lifetime se paie une seule fois.</p>
      </div>
      <div className="nv-plan-grid">
        {PLANS.map((p) => {
          const life = p.id === 'life';
          return (
            <article key={p.id} className={`nv-plan ${life ? 'is-life' : 'is-premium'}`} data-tone="dark" data-in>
              {/* Marbre aux couleurs de la photo : vallée bleu nuit pour Premium, falaise dorée pour Lifetime. */}
              <WarpBg c1="#000000" palette={life ? MARBRE_FALAISE : MARBRE_VALLEE} />
              <i className="nv-plan-veil" aria-hidden="true" />
              {p.tag && <span className="nv-plan-tag">{p.tag}</span>}
              <h3>{p.name}</h3>
              <p className="nv-price">
                <span>{p.price}</span>
                <small>{p.unit}</small>
              </p>
              <p className="nv-plan-sub">{p.sub}</p>
              <Btn href={`/paiement?formule=${life ? 'vie' : 'premium'}`} kind={life ? 'gold' : 'main'}>
                {p.cta}
              </Btn>
              <ul>
                {p.items
                  .filter(([, t]) => !(typeof t === 'string' && PLAN_DROP.includes(t)))
                  .map(([, t], k) => (
                    <li key={k} className={typeof t === 'string' && PLAN_TEL_HIDE.includes(t) ? 'nv-hide-tel' : undefined}>
                      <Check size={15} weight="bold" /> <span>{t}</span>
                    </li>
                  ))}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="nv-small">Sans engagement · Résiliable en un clic · Réservé aux plus de 18 ans</p>
    </section>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="questions" className="nv-faq" data-tone="light">
      <div className="nv-head nv-head-left" data-in>
        <span className="nv-kicker">Questions</span>
        <h2>Tout ce qu’on nous demande.</h2>
        <p>
          Une autre question ? <a href="mailto:contact@razzia.me">contact@razzia.me</a>
        </p>
      </div>
      <div className="nv-qa">
        {QA_V2.map(([q, a], i) => (
          <div key={q} className={`nv-q${open === i ? ' is-open' : ''}`}>
            <h3>
              <button type="button" aria-expanded={open === i} aria-controls={`nv-a${i}`} onClick={() => setOpen(open === i ? null : i)}>
                <span>{q}</span>
                <Plus size={18} weight="bold" />
              </button>
            </h3>
            <div id={`nv-a${i}`} className="nv-a" role="region" aria-hidden={open !== i}>
              <div>
                <p>{a}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Final() {
  return (
    <section className="nv-final" data-tone="split" data-first="light" data-split="0.5">
      <div className="nv-final-copy" data-in>
        <h2>
          Ce soir,
          <br />
          parie en sachant.
        </h2>
        <div className="nv-cta">
          <Btn href={SIGNUP}>Essayer 3 jours gratuits</Btn>
          <Btn href="#tarifs" kind="glass">
            Voir les formules
          </Btn>
        </div>
      </div>
    </section>
  );
}

function Foot() {
  return (
    <footer className="nv-foot" data-tone="dark">
      <div className="nv-foot-top">
        <img className="nv-mark-lg" src={markBlanc} alt="Razzia" width={80} height={52} loading="lazy" />
        <nav aria-label="Pied de page">
          {LINKS.map(([id, label]) => (
            <a key={id} href={`#${id}`} onClick={(e) => jump(e, id)}>
              {label}
            </a>
          ))}
          <Link href="/compte">Se connecter</Link>
        </nav>
      </div>
      <div className="nv-foot-low">
        <p>
          <b>Razzia</b> analyse les matchs, il ne prend pas de paris. Réservé aux plus de 18 ans. Jouer comporte des risques : endettement, dépendance. Appelez le 09 74 75 13 13 (appel non
          surtaxé).
        </p>
        <nav aria-label="Informations légales">
          <Link href="/mentions-legales">Mentions légales</Link>
          <Link href="/cgu">CGU</Link>
          <Link href="/cgv">CGV</Link>
          <Link href="/confidentialite">Confidentialité</Link>
          <span>© {new Date().getFullYear()} Razzia</span>
        </nav>
      </div>
    </footer>
  );
}

/**
 * Couleur des barres du navigateur sur téléphone (Safari la prend dans le fond de la page, Chrome dans theme-color) :
 * celle de ce qui est en haut de l'écran — le ciel de la photo, puis chaque partie de la page.
 */
function useBarColor() {
  // Avant le premier affichage : la barre a sa bonne couleur tout de suite.
  useLayoutEffect(() => {
    const root = document.documentElement, body = document.body;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const was = [root.style.backgroundColor, body.style.backgroundColor, meta?.content ?? ''];
    const nav = document.querySelector('.nv-nav');
    const hex = (c: RGB) => '#' + c.map((v) => Math.min(252, Math.round(v / 4) * 4).toString(16).padStart(2, '0')).join('');
    let raf = 0, cur = '';
    const read = () => {
      raf = 0;
      // Page tirée vers le bas tout en haut (scrollY négatif sur iPhone) : on lit quand même le haut de la photo.
      const y = Math.max(1, 1 - scrollY);
      const zone = zoneAt(innerWidth / 2, y, nav);
      const t = zone?.dataset.tone;
      let c = DEEP;
      const hc = t === 'photo' ? heroColor(y) : null;
      if (hc) c = hex(hc);
      else if (t === 'photo' || t === 'flow') {
        const cs = [0.15, 0.35, 0.5, 0.65, 0.85].map((f) => imgColor(innerWidth * f, y)).filter((v): v is RGB => !!v);
        if (cs.length) c = hex([0, 1, 2].map((i) => cs.reduce((s, v) => s + v[i], 0) / cs.length) as RGB);
        else if (t === 'photo') c = '#abbebe';
      } else if (t === 'light') c = SAND;
      else if (t === 'split' && zone) {
        const r = zone.getBoundingClientRect();
        const first = zone.dataset.first === 'light';
        c = (1 - r.top) / r.height < Number(zone.dataset.split ?? 0.5) === first ? SAND : DEEP;
      }
      if (c === cur) return;
      cur = c;
      root.style.backgroundColor = c;
      root.style.setProperty('--nv-bar', c);
      body.style.backgroundColor = c;
      meta?.setAttribute('content', c);
    };
    const on = () => void (raf ||= requestAnimationFrame(read));
    read();
    // Relue aussi quand une image finit de charger et quand l'entrée de la photo se termine (elle a bougé).
    document.addEventListener('load', on, true);
    document.addEventListener('animationend', on, true);
    addEventListener('scroll', on, { passive: true });
    addEventListener('resize', on);
    return () => {
      document.removeEventListener('load', on, true);
      document.removeEventListener('animationend', on, true);
      removeEventListener('scroll', on);
      removeEventListener('resize', on);
      cancelAnimationFrame(raf);
      root.style.backgroundColor = was[0];
      root.style.removeProperty('--nv-bar');
      body.style.backgroundColor = was[1];
      if (meta && was[2]) meta.content = was[2];
    };
  }, []);
}

export function NvSite() {
  useReveal();
  useBarColor();
  const top = useRef(false);
  useEffect(() => {
    // Arrivée avec une ancre (#tarifs…) : on y va une fois la page posée.
    if (top.current) return;
    top.current = true;
    const id = location.hash.slice(1);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, []);
  return (
    <div className="nv">
      <Nav />
      <main>
        <Top />
        {/* Sans fond : sous son haut se voit le prolongement de la photo, qui se fond dans le bleu nuit de la page. */}
        <div className="nv-flow" data-tone="flow">
          <div id="fonctionnalites" className="nv-feats">
            {FEATS.map((f) => (
              <Feature key={f.id} f={f} />
            ))}
          </div>
          <Proof />
        </div>
        {/* La remontée : du fond de la vallée vers le ciel de la photo, avant les formules sur fond clair. */}
        <div className="nv-rise" aria-hidden="true" data-tone="split" data-first="dark" data-split="0.62" />
        <Plans />
        <Faq />
        <Final />
      </main>
      <Foot />
    </div>
  );
}
