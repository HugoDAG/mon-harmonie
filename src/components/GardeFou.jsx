import { Component } from 'react'

/* Dernier rempart avant la page blanche.
 *
 * Sans lui, la moindre erreur dans un composant démonte toute
 * l'application : le résident voit un écran vide, sans message ni
 * bouton, et n'a aucun moyen de comprendre ni de s'en sortir.
 *
 * C'est devenu plus gênant depuis l'arrivée du service worker : une
 * version qui plante peut être servie depuis le cache plusieurs
 * ouvertures de suite. D'où le bouton qui vide le cache avant de
 * recharger.
 *
 * Doit rester une classe : React n'offre pas d'équivalent en
 * composant de fonction.
 */
export default class GardeFou extends Component {
  constructor(props) {
    super(props)
    this.state = { erreur: null, pile: null, copie: false }
  }

  static getDerivedStateFromError(erreur) {
    return { erreur }
  }

  componentDidCatch(erreur, infos) {
    // Visible dans la console du navigateur, pour pouvoir diagnostiquer
    // si un résident nous signale le problème.
    console.error('Plantage de Mon Harmonie :', erreur, infos?.componentStack)
    this.setState({ pile: infos?.componentStack })
  }

  /* Le détail de l'erreur, sous une forme qu'on puisse recopier.
   * Sur un téléphone, la console du navigateur est hors de portée :
   * sans ça, un plantage signalé est un plantage indiagnosticable. */
  texteErreur() {
    const e = this.state.erreur
    return [
      (e?.name ? e.name + ' : ' : '') + (e?.message || String(e)),
      '',
      'Page : ' + window.location.pathname,
      '',
      (this.state.pile || e?.stack || '').trim().split('\n').slice(0, 12).join('\n')
    ].join('\n')
  }

  async copier() {
    try {
      await navigator.clipboard.writeText(this.texteErreur())
      this.setState({ copie: true })
    } catch {
      this.setState({ copie: false })
    }
  }

  async rechargerPropre() {
    try {
      if ('caches' in window) {
        const noms = await caches.keys()
        await Promise.all(noms.map(n => caches.delete(n)))
      }
    } catch {
      // Tant pis, on recharge quand même.
    }
    window.location.reload()
  }

  render() {
    if (!this.state.erreur) return this.props.children

    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        minHeight: '100vh', padding: 32, textAlign: 'center', background: 'var(--cream)'
      }}>
        <div style={{ fontSize: 42, marginBottom: 14 }} aria-hidden="true">🌿</div>
        <h1 style={{
          fontSize: 19, fontWeight: 600, fontFamily: "'Cinzel', serif",
          color: 'var(--green-dark)', marginBottom: 10
        }}>
          Quelque chose s'est mal passé
        </h1>
        <p style={{
          fontSize: 14, color: 'var(--text-light)', lineHeight: 1.6,
          marginBottom: 22, maxWidth: 330
        }}>
          Mon Harmonie a rencontré une erreur inattendue. Vos données ne sont pas
          touchées. Rechargez la page&nbsp;; si le problème revient, prévenez le
          conseil syndical.
        </p>
        <button onClick={() => this.rechargerPropre()} style={{
          background: 'var(--green-dark)', color: 'var(--cream)', border: 'none',
          borderRadius: 'var(--radius)', padding: '11px 26px',
          cursor: 'pointer', fontSize: 14, fontFamily: 'inherit'
        }}>
          Recharger
        </button>
        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 16, maxWidth: 330 }}>
          Le rechargement vide aussi la version gardée en mémoire par votre téléphone.
        </p>

        <details style={{ marginTop: 26, maxWidth: 340, width: '100%', textAlign: 'left' }}>
          <summary style={{
            fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer',
            textAlign: 'center', listStyle: 'none'
          }}>
            Détails techniques
          </summary>
          <pre style={{
            marginTop: 10, padding: 12, borderRadius: 'var(--radius)',
            background: 'var(--white)', border: '1px solid var(--border-light)',
            fontSize: 10.5, lineHeight: 1.5, color: 'var(--text-medium)',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            maxHeight: 220, overflowY: 'auto'
          }}>
            {this.texteErreur()}
          </pre>
          <button onClick={() => this.copier()} style={{
            marginTop: 8, width: '100%', background: 'none',
            border: '1px solid var(--border-light)', borderRadius: 'var(--radius)',
            padding: '8px 0', cursor: 'pointer', fontSize: 12,
            fontFamily: 'inherit', color: 'var(--green-dark)'
          }}>
            {this.state.copie ? 'Copié' : 'Copier le détail'}
          </button>
        </details>
      </div>
    )
  }
}
