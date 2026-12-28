import { useEffect, useRef } from 'react';
import { Ticket3D } from './Ticket3D';
import { TicketArt } from './TicketArt';

/** The flat tickets behind, back to front: numbers on each and a serial (decoration, not real tickets). */
const BACK_TICKETS = [
  { place: 'back-left', numbers: [12, 34], serial: '004817' },
  { place: 'back-right', numbers: [3, 51, 92], serial: '004818' },
] as const;

/** How far the fan turns toward the pointer, in degrees at the window's edge. */
const MAX_TILT = 10;

/**
 * The login's showpiece: a fan of lottery tickets in CSS 3D over a gold glow. The front one is a
 * solid ticket that sways and flips over to show its back; the fan turns toward the pointer;
 * sparkles twinkle. Decoration only, hidden from assistive technology; it stands still for reduced
 * motion.
 */
export function TicketShow() {
  const stage = useRef<HTMLDivElement>(null);

  // Pointer tilt: one style write per frame at most, and none at all for reduced motion.
  useEffect(() => {
    const el = stage.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const x = event.clientX / window.innerWidth - 0.5;
        const y = event.clientY / window.innerHeight - 0.5;
        el.style.setProperty('--tilt-x', `${(-y * MAX_TILT * 2).toFixed(2)}deg`);
        el.style.setProperty('--tilt-y', `${(x * MAX_TILT * 2).toFixed(2)}deg`);
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="ticket-show" aria-hidden="true">
      <span className="ts-glow" />
      <div className="ts-stage" ref={stage}>
        {BACK_TICKETS.map((ticket) => (
          <span key={ticket.serial} className={`ts-ticket ts-${ticket.place}`}>
            <TicketArt numbers={ticket.numbers} serial={ticket.serial} />
          </span>
        ))}
        <span className="ts-ticket ts-front">
          <Ticket3D numbers={[7, 27, 45]} serial="004819" variant="showcase" />
        </span>
      </div>
      <span className="ts-floor" />
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className="ts-spark" />
      ))}
    </div>
  );
}
