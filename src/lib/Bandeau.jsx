import { createContext, useContext, useState, useCallback, useRef } from 'react'
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react'

/* Bandeaux de message, à la place des boîtes de dialogue du navigateur.
 *
 * alert() bloque tout l'écran, ne se ferme qu'après un appui, et ressemble
 * à une erreur du navigateur — y compris pour annoncer une bonne nouvelle.
 * Sur un téléphone c'est brutal.
 *
 * Ici, un bandeau apparaît sous la barre du haut, s'efface tout seul, et
 * se range par couleur selon ce qu'il annonce. Les messages d'erreur ne
 * disparaissent pas d'eux-mêmes : ils demandent une action, donc ils
 * attendent qu'on les ferme.
 */

const ContexteBandeau = createContext(null)

const DUREES = { succes: 3200, info: 3800, erreur: null }

const STYLES = {
  succes: { fond: '#ECFDF5', bord: 'var(--green-500)', texte: '#065F46', Icone: CheckCircle2 },
  info:   { fond: 'var(--cream)', bord: 'var(--green-sage)', texte: 'var(--text-dark)', Icone: Info },
  erreur: { fond: '#FEF2F2', bord: 'var(--red-500)', texte: '#7F1D1D', Icone: AlertTriangle }
}

export function FournisseurBandeau({ children }) {
  const [messages, setMessages] = useState([])
  const compteur = useRef(0)

  const retirer = useCallback((id) => {
    setMessages(liste => liste.filter(m => m.id !== id))
  }, [])

  const afficher = useCallback((texte, ton = 'info') => {
    if (!texte) return
    const id = ++compteur.current
    setMessages(liste => [...liste, { id, texte: String(texte), ton }])
    const duree = DUREES[ton]
    if (duree) setTimeout(() => retirer(id), duree)
    return id
  }, [retirer])

  // Raccourcis par ton : le remplacement des anciens alert() se fait ainsi
  // sans avoir à toucher à la parenthèse fermante, parfois à vingt lignes
  // de là dans les messages sur plusieurs lignes.
  const erreur = useCallback((texte) => afficher(texte, 'erreur'), [afficher])
  const succes = useCallback((texte) => afficher(texte, 'succes'), [afficher])
  const info = useCallback((texte) => afficher(texte, 'info'), [afficher])

  return (
    <ContexteBandeau.Provider value={{ afficher, erreur, succes, info }}>
      {children}

      <div style={{
        position: 'fixed', top: 0, left: '50%', transform: 'translateX(-50%)',
        width: '100%', maxWidth: 480, zIndex: 400,
        padding: `calc(10px + env(safe-area-inset-top, 0px)) 12px 0`,
        display: 'flex', flexDirection: 'column', gap: 8,
        pointerEvents: 'none'
      }}>
        {messages.map(m => {
          const style = STYLES[m.ton] || STYLES.info
          const Icone = style.Icone
          return (
            <div key={m.id} style={{
              display: 'flex', alignItems: 'flex-start', gap: 10,
              background: style.fond,
              borderLeft: `3px solid ${style.bord}`,
              borderRadius: 'var(--radius)',
              boxShadow: 'var(--shadow)',
              padding: '11px 12px',
              pointerEvents: 'auto'
            }}>
              <Icone size={16} color={style.bord} style={{ flexShrink: 0, marginTop: 1 }} />
              <span style={{
                flex: 1, fontSize: 13, lineHeight: 1.45, color: style.texte,
                whiteSpace: 'pre-wrap', wordBreak: 'break-word'
              }}>
                {m.texte}
              </span>
              <button onClick={() => retirer(m.id)} aria-label="Fermer" style={{
                background: 'none', border: 'none', padding: 2, cursor: 'pointer',
                display: 'flex', flexShrink: 0
              }}>
                <X size={14} color={style.texte} />
              </button>
            </div>
          )
        })}
      </div>
    </ContexteBandeau.Provider>
  )
}

/** À utiliser dans un composant : const { erreur, succes } = useBandeau() */
export function useBandeau() {
  const contexte = useContext(ContexteBandeau)
  // Hors du fournisseur (tests, montage partiel), on ne casse rien.
  const vide = () => {}
  return contexte || { afficher: vide, erreur: vide, succes: vide, info: vide }
}
