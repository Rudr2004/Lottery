import { Balls, PageHeader, Progress, Status } from '../components/common';
import { formatMoney } from '../lib/money';

const SWATCHES: [string, string][] = [
  ['--bg', '#070B1A'],
  ['--surface', '#0F1631'],
  ['--surface-2', '#151E40'],
  ['--field', '#0A1027'],
  ['--border', '#243058'],
  ['--muted', '#9AA3C7'],
  ['--text', '#EEF1FF'],
  ['--brand', '#F5C451'],
  ['--accent', '#8B7BFF'],
  ['--success', '#34D399'],
  ['--warning', '#FBBF24'],
  ['--danger', '#F87171'],
];

/**
 * #/dev/components (development builds only): every core component on one page, to check the
 * design tokens at a glance. Sample values only; nothing here talks to the API.
 */
export function DevComponents() {
  return (
    <main>
      <PageHeader title="Componentes" subtitle="Tokens y componentes base (solo en desarrollo)" actions={<button className="primary">Acción principal</button>} />
      <div className="dev-grid">
        <section className="card">
          <h2 className="section-title">Colores</h2>
          <div className="dev-row">
            {SWATCHES.map(([name, hex]) => (
              <span key={name} className="dev-swatch">
                <span style={{ background: `var(${name})` }} />
                <span>{name}</span>
                <span>{hex}</span>
              </span>
            ))}
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Texto · 13 / 14 / 16 / 20 / 28 / 40</h2>
          <p style={{ fontSize: 'var(--fs-40)', fontWeight: 600, margin: 0 }} className="tabular">
            {formatMoney('12000')}
          </p>
          <p style={{ fontSize: 'var(--fs-28)', fontWeight: 600, margin: 0 }}>Título de página</p>
          <p style={{ fontSize: 'var(--fs-20)', fontWeight: 600, margin: 0 }}>Sección</p>
          <p style={{ fontSize: 'var(--fs-16)', margin: 0 }}>Texto normal de la aplicación.</p>
          <p style={{ fontSize: 'var(--fs-14)', margin: 0 }}>Texto de tablas y controles.</p>
          <p className="muted small" style={{ margin: 0 }}>
            Texto secundario, 13 px.
          </p>
        </section>

        <section className="card">
          <h2 className="section-title">Botones · 40 px, 56 px para vender y pagar</h2>
          <div className="dev-row">
            <button className="primary">Primario</button>
            <button>Secundario</button>
            <button className="danger-outline">Cerrar ventas</button>
            <button disabled>Desactivado</button>
          </div>
          <div className="dev-row" style={{ marginTop: 'var(--s3)' }}>
            <button className="primary big">
              Vender ticket <kbd>F9</kbd>
            </button>
            <span className="confirm">
              <span>¿Confirmar?</span>
              <button className="danger">Sí</button>
              <button>No</button>
            </span>
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Campos</h2>
          <div className="dev-row" style={{ alignItems: 'flex-end' }}>
            <label>
              Usuario
              <input placeholder="vendedor.a" />
            </label>
            <label>
              Monto (RD$)
              <input inputMode="numeric" placeholder="RD$" />
            </label>
            <label>
              Lotería
              <select>
                <option>Lotería Aurora</option>
              </select>
            </label>
            <label>
              Desactivado
              <input disabled value="—" readOnly />
            </label>
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Etiquetas</h2>
          <div className="dev-row">
            <Status status="DRAFT" />
            <Status status="OPEN" />
            <Status status="CLOSED" />
            <Status status="RESULTS_ENTERED" />
            <span className="bet-tag">Quiniela</span>
            <span className="label label-danger">Límite alcanzado</span>
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Bolas</h2>
          <div className="dev-row">
            <Balls numbers={[7]} />
            <Balls numbers={[12, 34]} />
            <Balls numbers={[1, 2, 99]} />
            <span className="balls balls-lg">
              <span className="ball complete">27</span>
              <span className="ball complete">45</span>
              <span className="ball pending">1</span>
            </span>
          </div>
        </section>

        <section>
          <h2 className="section-title">Tabla</h2>
          <table>
            <thead>
              <tr>
                <th>Lotería</th>
                <th>Cierre</th>
                <th>Estado</th>
                <th className="num">Vendido</th>
              </tr>
            </thead>
            <tbody>
              <tr className="clickable">
                <td>
                  <a href="#/dev/components">Lotería Aurora</a>
                </td>
                <td className="time">12:50 p. m.</td>
                <td>
                  <Status status="OPEN" />
                </td>
                <td className="num">
                  <span className="sold-cell">
                    <span>
                      {formatMoney('54000')} <span className="muted">/ {formatMoney('100000')}</span>
                    </span>
                    <Progress consumed="54000" limit="100000" />
                  </span>
                </td>
              </tr>
              <tr className="clickable">
                <td>
                  <a href="#/dev/components">Lotería Brisa</a>
                </td>
                <td className="time">2:48 p. m.</td>
                <td>
                  <Status status="CLOSED" />
                </td>
                <td className="num">
                  <span className="sold-cell">
                    <span>
                      {formatMoney('90000')} <span className="muted">/ {formatMoney('100000')}</span>
                    </span>
                    <Progress consumed="90000" limit="100000" />
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="card">
          <h2 className="section-title">Mensajes</h2>
          <p className="notice">Límite guardado.</p>
          <p className="warning-box">Este ticket ya fue pagado.</p>
          <p className="error">Límite alcanzado · Disponible RD$2</p>
        </section>
      </div>
    </main>
  );
}
