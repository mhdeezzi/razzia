// Logo « RAZZIA RUDE WAYS » écrit à la main (nom de marque), sur une ligne. Sur téléphone, la barre du haut garde le
// symbole vert d'origine.
import full from './assets/rrw-logo.webp';
import mark from './assets/razzia-mark.webp';

export function Logo({ size = 30, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`logo ${className}`} style={{ '--lh': `${size}px` } as React.CSSProperties}>
      <img className="logo-full" src={full} alt="Razzia Rude Ways" width={2120} height={295} />
      <img className="logo-mark" src={mark} alt="Razzia" width={1164} height={762} />
    </span>
  );
}
