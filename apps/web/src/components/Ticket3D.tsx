import { Logo } from './Logo';
import { TicketArt } from './TicketArt';

/** Paper slices between the two faces: they give the ticket a visible edge when it turns. */
const SLICES = [-2, -1, 0, 1, 2] as const;

/**
 * A solid lottery ticket in CSS 3D: the printed front (TicketArt), a back with the logo on a star
 * pattern, and a paper edge between them, each face shaded as it turns away from the light. Sized in
 * em like TicketArt. The caller animates it (`variant` picks the motion in the stylesheet). Drawing
 * only, hidden from assistive technology.
 */
export function Ticket3D({ numbers, serial, variant }: { numbers: readonly number[]; serial?: string; variant: 'showcase' | 'print' }) {
  return (
    <span className={`t3d t3d-${variant}`} aria-hidden="true">
      <span className="t3d-body">
        {SLICES.map((z) => (
          <span key={z} className="t3d-slice" style={{ transform: `translateZ(${z * 0.06}em)` }} />
        ))}
        <span className="t3d-face t3d-front">
          <TicketArt numbers={numbers} serial={serial} />
        </span>
        <span className="t3d-face t3d-back">
          <Logo />
          <span className="tk-code" />
        </span>
      </span>
    </span>
  );
}
