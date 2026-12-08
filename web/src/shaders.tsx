// Fond des bandeaux dessiné en WebGL (shader Paper) : marbre vert et bleu sur les programmes, aux couleurs des deux
// camps sur les fiches. Chargés à part pour ne pas alourdir la première page ; le marbre reste figé si le système
// demande moins d'animations. Sans WebGL, le bandeau reste noir.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

const Warp = lazy(() => import('@paper-design/shaders-react').then((m) => ({ default: m.Warp })));

const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%', zIndex: -1 } as const;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Marbre lent entre deux couleurs : bandeau des programmes, en-tête d'une fiche (couleurs des équipes). */
// Le module est chargé dès le premier passage, pour ne plus attendre au changement de page.
const preload = () => void import('@paper-design/shaders-react');
if (typeof window !== 'undefined') (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300)))(preload);

/**
 * Page affichée ou non. Sur iPhone, Safari coupe les dessins WebGL d'une page passée en arrière-plan (autre appli) et
 * pouvait la laisser toute noire au retour : les marbres sont libérés quand la page est cachée et recréés au retour.
 */
let pageShown = typeof document === 'undefined' || document.visibilityState === 'visible';
const shownSubs = new Set<(v: boolean) => void>();
if (typeof document !== 'undefined') {
  const update = () => {
    pageShown = document.visibilityState === 'visible';
    shownSubs.forEach((f) => f(pageShown));
  };
  document.addEventListener('visibilitychange', update);
  // Retour arrière depuis le cache de Safari : la page revient telle quelle, ses dessins WebGL peuvent avoir disparu.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      shownSubs.forEach((f) => f(false));
      update();
    }
  });
}
function usePageShown() {
  const [v, setV] = useState(pageShown);
  useEffect(() => {
    shownSubs.add(setV);
    setV(pageShown);
    return () => void shownSubs.delete(setV);
  }, []);
  return v;
}

/**
 * `ring` : version des ronds de probabilité. Un seul quart de noir, en taches plus petites et plus mobiles, pour que la
 * couleur domine dès l'ouverture (sinon tout un côté du cercle reste noir quelques secondes).
 */
/** `palette` : marbre libre, plus lent et à grandes veines (cartes de formules de la nouvelle page d'accueil). */
export function WarpBg({ c1, c2, ring, mono, palette }: { c1: string; c2?: string; ring?: boolean; mono?: boolean; palette?: string[] }) {
  // Le marbre (WebGL, coûteux à démarrer) arrive juste après l'affichage de la page, en fondu : le clic qui change de
  // page ne fige plus l'écran le temps de préparer le shader.
  const [on, setOn] = useState(false);
  const [seen, setSeen] = useState(true);
  // Rond : réglages tirés au hasard à chaque ouverture, pour qu'aucun marbre ne ressemble au précédent.
  const [v] = useState(() => ({
    frame: Math.random() * 60_000, rotation: Math.random() * 360, swirl: 0.5 + Math.random() * 0.35, distortion: 0.2 + Math.random() * 0.2,
    shapeScale: 0.17 + Math.random() * 0.14, proportion: 0.4 + Math.random() * 0.2, light: 0.25 + Math.random() * 0.2,
  }));
  const box = useRef<HTMLSpanElement>(null);
  const shown = usePageShown();
  // Dessin recréé (nouvelle clé) si Safari le coupe en cours de route.
  const [gen, setGen] = useState(0);
  useEffect(() => {
    if (!shown) return setOn(false);
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => setOn(true))));
    return () => cancelAnimationFrame(id);
  }, [shown]);
  useEffect(() => {
    const el = box.current?.parentElement;
    if (!el) return;
    const lost = (e: Event) => {
      e.preventDefault(); // autorise la restauration
      setGen((g) => g + 1);
    };
    // L'événement ne remonte pas : écouté en phase de capture sur le bandeau qui contient le dessin.
    el.addEventListener('webglcontextlost', lost, true);
    return () => el.removeEventListener('webglcontextlost', lost, true);
  }, []);
  // Hors de l'écran (page descendue), le marbre s'arrête : la carte graphique reste libre pour le défilement et les clics.
  useEffect(() => {
    const el = box.current?.parentElement;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <span ref={box} style={{ display: 'contents' }}>
      {on && (
        <Suspense fallback={null}>
          {/* Marbre très doux : calculé à faible résolution (le flou ne se voit pas), ce qui le rend bien moins coûteux. */}
          {palette ? (
            <Warp key={gen} className="warp-in" style={fill} minPixelRatio={1} maxPixelCount={260_000} colors={palette} proportion={0.42} softness={1} distortion={0.16} swirl={0.5} swirlIterations={10} shape="stripes" shapeScale={0.14} rotation={v.rotation} frame={v.frame} speed={still() || !seen ? 0 : 0.22} />
          ) : ring ? (
            <Warp key={gen} className="warp-in" style={fill} minPixelRatio={1} maxPixelCount={120_000} colors={[toHex(c1), '#000000', mix(toHex(c1), '#ffffff', v.light), toHex(c2 ?? c1)]} proportion={v.proportion} softness={1} distortion={v.distortion} swirl={v.swirl} swirlIterations={8} shape="checks" shapeScale={v.shapeScale} rotation={v.rotation} frame={v.frame} speed={still() || !seen ? 0 : 0.7} />
          ) : mono ? (
            // En-tête d'une fiche : traînées de flamme à la couleur de l'équipe à domicile sur beaucoup de noir. La couleur
            // n'occupe que les crêtes du motif ; motif tiré au hasard à chaque ouverture.
            <Warp key={gen} className="warp-in" style={fill} minPixelRatio={1} maxPixelCount={320_000} colors={flame(toHex(c1))} proportion={0.5} softness={1} distortion={0.28} swirl={0.7} swirlIterations={8} shape="checks" shapeScale={0.14} rotation={v.rotation} frame={v.frame} speed={still() || !seen ? 0 : 0.4} />
          ) : (
            <Warp key={gen} className="warp-in" style={fill} minPixelRatio={1} maxPixelCount={320_000} colors={['#000000', toHex(c1), '#000000', toHex(c2 ?? c1)]} proportion={0.45} softness={1} distortion={0.25} swirl={0.6} swirlIterations={8} shape="checks" shapeScale={0.08} speed={still() || !seen ? 0 : 0.4} />
          )}
        </Suspense>
      )}
    </span>
  );
}

/** Dégradé d'une traînée de flamme : noir partout, la couleur (et son cœur clair) seulement aux deux bouts du motif. */
function flame(c: string) {
  const k = '#000000', d = mix(c, k, 0.45);
  return [k, c, d, k, k, k, k, d, c, mix(c, '#ffffff', 0.3)];
}

/** Mélange de deux couleurs #rrggbb (t : part de la seconde). */
function mix(a: string, b: string, t: number) {
  const p = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Les shaders veulent du #rrggbb : conversion depuis hsl(h s% l%) (couleurs d'équipe éclaircies par glow()). */
function toHex(c: string) {
  const m = c.match(/hsl\((\d+)\s+(\d+)%\s+(\d+)%\)/);
  if (!m) return c;
  const h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
