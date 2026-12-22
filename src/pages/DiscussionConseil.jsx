import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/AuthContext'
import { useBandeau } from '../lib/Bandeau'
import { ArrowLeft, Send, Trash2, Lock } from 'lucide-react'

/* Espace de discussion du conseil syndical.
 *
 * Volontairement à part du fil d'actualité : ici ce sont des messages
 * courts qui se suivent, pas des publications qu'on commente. La table
 * et ses règles d'accès vivent dans supabase/discussion-conseil.sql ;
 * l'écran ne fait que refléter ce que la base autorise déjà.
 */

const SALON = 'conseil'
const CLE_DERNIERE_VISITE = 'harmonie_discussion_conseil_vu'
const MAX_CARACTERES = 2000

/* Les rôles qui ouvrent la porte. La base applique la même liste,
 * par la fonction est_moderateur() : l'écran ne fait que l'anticiper
 * pour éviter d'afficher une page vide à qui n'y a pas droit. */
const ROLES_ADMIS = ['conseil', 'syndic', 'admin']

function memeJour(a, b) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate()
}

function etiquetteJour(date) {
  const now = new Date()
  const hier = new Date(now); hier.setDate(hier.getDate() - 1)
  if (memeJour(date, now)) return "Aujourd'hui"
  if (memeJour(date, hier)) return 'Hier'
  return date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
}

function heure(date) {
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

export default function DiscussionConseil() {
  const navigate = useNavigate()
  const { user, profile } = useAuth()
  const { erreur } = useBandeau()

  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [texte, setTexte] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const basDeListe = useRef(null)
  const zoneTexte = useRef(null)
  const premierRendu = useRef(true)

  const admis = ROLES_ADMIS.includes(profile?.role)

  // Marquer la visite : c'est ce qui éteint la pastille dans Mon compte.
  useEffect(() => {
    if (!admis) return
    try { localStorage.setItem(CLE_DERNIERE_VISITE, new Date().toISOString()) } catch (_) {}
  }, [admis, messages.length])

  useEffect(() => {
    if (!admis) { setLoading(false); return }
    charger()

    const salon = supabase
      .channel('discussion-conseil')
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages_discussion' },
        async (charge) => {
          // La charge utile est la ligne brute : pas d'auteur dedans.
          // On va chercher le message complet, une requête minuscule.
          const { data } = await supabase
            .from('messages_discussion')
            .select('id, content, created_at, user_id, auteur:profiles!user_id(first_name, last_initial, role)')
            .eq('id', charge.new.id)
            .maybeSingle()
          if (!data) return
          setMessages((liste) =>
            liste.some((m) => m.id === data.id) ? liste : [...liste, data])
        })
      .on('postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'messages_discussion' },
        (charge) => {
          setMessages((liste) => liste.filter((m) => m.id !== charge.old.id))
        })
      .subscribe()

    return () => { supabase.removeChannel(salon) }
  }, [admis])

  // Descendre en bas : d'un coup au chargement, en douceur ensuite.
  useEffect(() => {
    if (loading) return
    basDeListe.current?.scrollIntoView({
      behavior: premierRendu.current ? 'auto' : 'smooth'
    })
    premierRendu.current = false
  }, [messages, loading])

  async function charger() {
    const { data, error } = await supabase
      .from('messages_discussion')
      .select('id, content, created_at, user_id, auteur:profiles!user_id(first_name, last_initial, role)')
      .eq('salon', SALON)
      .order('created_at', { ascending: true })
      .limit(500)

    if (error) erreur("La discussion n'a pas pu être chargée : " + error.message)
    setMessages(data || [])
    setLoading(false)
  }

  async function envoyer(e) {
    e?.preventDefault()
    const contenu = texte.trim()
    if (!contenu || envoi) return

    setEnvoi(true)
    const { data, error } = await supabase
      .from('messages_discussion')
      .insert({ salon: SALON, user_id: user.id, content: contenu })
      .select('id, content, created_at, user_id, auteur:profiles!user_id(first_name, last_initial, role)')
      .maybeSingle()
    setEnvoi(false)

    if (error) {
      erreur("Votre message n'est pas parti : " + error.message)
      return
    }

    setTexte('')
    if (zoneTexte.current) zoneTexte.current.style.height = 'auto'
    // On l'ajoute nous-mêmes : la diffusion en direct ne nous renvoie
    // pas nos propres messages assez vite pour que ça paraisse naturel.
    if (data) {
      setMessages((liste) =>
        liste.some((m) => m.id === data.id) ? liste : [...liste, data])
    }
  }

  async function supprimer(message) {
    const sur = window.confirm('Retirer ce message de la discussion ?')
    if (!sur) return

    const { error } = await supabase
      .from('messages_discussion')
      .delete()
      .eq('id', message.id)

    if (error) {
      erreur("Le message n'a pas pu être retiré : " + error.message)
      return
    }
    setMessages((liste) => liste.filter((m) => m.id !== message.id))
  }

  function auClavier(e) {
    // Entrée envoie, Maj+Entrée va à la ligne : l'habitude de tout le monde.
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); envoyer() }
  }

  function ajusterHauteur(e) {
    setTexte(e.target.value)
    e.target.style.height = 'auto'
    e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px'
  }

  if (!admis) {
    return (
      <div className="app-shell">
        <div className="page-content" style={{ padding: 16 }}>
          <button onClick={() => navigate('/profile')} style={boutonRetour}>
            <ArrowLeft size={18} color="var(--green-dark)" />
          </button>
          <div style={{
            marginTop: 40, textAlign: 'center', color: 'var(--text-muted)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10
          }}>
            <Lock size={28} color="var(--text-muted)" />
            <div style={{ fontSize: 14 }}>
              Cet espace est réservé aux membres du conseil syndical.
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell" style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>

      {/* En-tête */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '14px 16px', background: 'var(--white)',
        borderBottom: '1px solid var(--border-light)', flexShrink: 0
      }}>
        <button onClick={() => navigate('/profile')} style={boutonRetour}>
          <ArrowLeft size={18} color="var(--green-dark)" />
        </button>
        <div style={{ flex: 1 }}>
          <div style={{
            fontSize: 16, fontWeight: 600, fontFamily: "'Cinzel', serif",
            color: 'var(--green-dark)'
          }}>
            Conseil syndical
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 1 }}>
            Visible du conseil, du syndic et de l'administrateur
          </div>
        </div>
      </div>

      {/* Fil des messages */}
      <div style={{
        flex: 1, overflowY: 'auto', padding: '14px 12px',
        display: 'flex', flexDirection: 'column', gap: 2
      }}>
        {loading && (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, marginTop: 30 }}>
            Chargement…
          </div>
        )}

        {!loading && messages.length === 0 && (
          <div style={{
            textAlign: 'center', color: 'var(--text-muted)', fontSize: 13,
            marginTop: 40, lineHeight: 1.6, padding: '0 20px'
          }}>
            Aucun message pour l'instant.<br />
            Cet espace ne sort pas du conseil : les résidents n'y ont pas accès.
          </div>
        )}

        {messages.map((m, i) => {
          const date = new Date(m.created_at)
          const precedent = messages[i - 1]
          const nouveauJour = !precedent || !memeJour(new Date(precedent.created_at), date)
          const demoi = m.user_id === user?.id
          // On regroupe les messages qui se suivent du même auteur :
          // le nom ne se répète pas à chaque ligne.
          const suite = precedent
            && precedent.user_id === m.user_id
            && !nouveauJour
            && (date - new Date(precedent.created_at)) < 5 * 60 * 1000

          return (
            <div key={m.id}>
              {nouveauJour && (
                <div style={{
                  textAlign: 'center', fontSize: 11, color: 'var(--text-muted)',
                  margin: '16px 0 10px', textTransform: 'capitalize'
                }}>
                  {etiquetteJour(date)}
                </div>
              )}

              <div style={{
                display: 'flex', flexDirection: 'column',
                alignItems: demoi ? 'flex-end' : 'flex-start',
                marginTop: suite ? 2 : 8
              }}>
                {!demoi && !suite && (
                  <div style={{
                    fontSize: 11, color: 'var(--text-muted)',
                    margin: '0 0 3px 10px', fontWeight: 500
                  }}>
                    {m.auteur?.first_name} {m.auteur?.last_initial}
                    {m.auteur?.last_initial ? '.' : ''}
                  </div>
                )}

                <div
                  onDoubleClick={() => demoi && supprimer(m)}
                  style={{
                    maxWidth: '78%',
                    padding: '9px 13px',
                    borderRadius: 16,
                    borderBottomRightRadius: demoi ? 5 : 16,
                    borderBottomLeftRadius: demoi ? 16 : 5,
                    background: demoi ? 'var(--green-dark)' : 'var(--white)',
                    color: demoi ? '#fff' : 'var(--text-dark)',
                    border: demoi ? 'none' : '1px solid var(--border-light)',
                    fontSize: 14, lineHeight: 1.45,
                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    boxShadow: 'var(--shadow)'
                  }}
                >
                  {m.content}
                  <div style={{
                    fontSize: 10, marginTop: 4, textAlign: 'right',
                    color: demoi ? 'rgba(255,255,255,0.55)' : 'var(--text-muted)'
                  }}>
                    {heure(date)}
                  </div>
                </div>

                {demoi && (
                  <button
                    onClick={() => supprimer(m)}
                    aria-label="Retirer ce message"
                    style={{
                      background: 'none', border: 'none', cursor: 'pointer',
                      padding: '3px 4px', marginTop: 1
                    }}
                  >
                    <Trash2 size={12} color="var(--text-muted)" />
                  </button>
                )}
              </div>
            </div>
          )
        })}

        <div ref={basDeListe} />
      </div>

      {/* Zone d'écriture */}
      <form
        onSubmit={envoyer}
        style={{
          display: 'flex', alignItems: 'flex-end', gap: 8,
          padding: '10px 12px',
          paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))',
          background: 'var(--white)',
          borderTop: '1px solid var(--border-light)',
          flexShrink: 0
        }}
      >
        <textarea
          ref={zoneTexte}
          value={texte}
          onChange={ajusterHauteur}
          onKeyDown={auClavier}
          maxLength={MAX_CARACTERES}
          rows={1}
          placeholder="Votre message…"
          style={{
            flex: 1, resize: 'none', border: '1px solid var(--border-light)',
            borderRadius: 18, padding: '10px 14px', fontSize: 14,
            fontFamily: 'inherit', lineHeight: 1.4, maxHeight: 120,
            background: 'var(--cream)', color: 'var(--text-dark)',
            outline: 'none'
          }}
        />
        <button
          type="submit"
          disabled={!texte.trim() || envoi}
          aria-label="Envoyer"
          style={{
            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
            border: 'none',
            background: texte.trim() ? 'var(--green-dark)' : 'var(--border-light)',
            color: '#fff', cursor: texte.trim() ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'background 0.15s'
          }}
        >
          <Send size={17} />
        </button>
      </form>
    </div>
  )
}

const boutonRetour = {
  width: 34, height: 34, borderRadius: '50%',
  border: '1px solid var(--border-light)', background: 'var(--white)',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', flexShrink: 0
}
