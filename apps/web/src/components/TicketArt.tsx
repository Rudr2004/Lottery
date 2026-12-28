import { ballTone } from '../lib/numbers';
import { Logo } from './Logo';

/**
 * A decorative lottery ticket: a gold stub with the logo (and an optional serial) behind a dashed tear line, numbers stamped
 * on as small balls and a barcode. Sized in em (set font-size on a parent to
 * scale it). Drawing only: callers hide it from assistive technology.
 */
export function TicketArt({ numbers, serial }: { numbers: readonly number[]; serial?: string }) {
  return (
    <span className="tk-card">
      <span className="tk-stub">
        <Logo />
        {serial && <span className="tk-serial">{serial}</span>}
      </span>
      <span className="tk-body">
        <span className="tk-nums">
          {numbers.map((n) => (
            <span key={n} className="tk-num" data-tone={ballTone(n)}>
              {String(n).padStart(2, '0')}
            </span>
          ))}
        </span>
        <span className="tk-code" />
      </span>
    </span>
  );
}
