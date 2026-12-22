import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/AuthContext'
import { useBandeau } from '../lib/Bandeau'
import { ArrowLeft, Send, Trash2, Lock, Camera, X } from 'lucide-react'
import { compressImage, TYPES_IMAGES } from '../lib/image'
import { marquerDiscussionLue, ROLES_CONSEIL } from '../lib/messagesConseil'

/* Espace de discussion du conseil syndical.
 *
 * Volontairement à part du fil d'actualité : ici ce sont des messages
 * courts qui se suivent, pas des publications qu'on commente. La table
 * et ses règles d'accès vivent dans supabase/discussion-conseil.sql ;
 * l'écran ne fait que refléter ce que la base autorise déjà.
 */

const SALON = 'conseil'
const MAX_CARACTERES = 2000
const SEAU_PHOTOS = 'conseil'

/* Les photos vivent dans un seau privé : elles ne s'affichent que par
 * une adresse signée, qu'il faut redemander quand elle expire. Une
 * heure couvre largement une session de lecture. */
const DUREE_ADRESSE = 3600

/* Plafond aligné sur celui du seau. La compression rend le fichier
 * d'origine quand elle échoue : sans ce contrôle, une photo de 12 Mo
 * partait telle quelle et c'est l'application qui ramait ensuite. */
const TAILLE_MAX = 5 * 1024 * 1024

const CHAMPS = 'id, content, image_chemin, created_at, user_id, retire_le, retire_motif, auteur:profiles!user_id(first_name, last_initial, role)'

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

/* Les liens d'un message deviennent cliquables.
 *
 * Découpage à la main plutôt qu'une bibliothèque : une dépendance de
 * plus alourdit le chargement de toute l'application pour une poignée
 * de messages. On n'interprète rien d'autre — pas de gras, pas
 * d'images distantes, donc rien qui puisse être détourné.
 */
const MOTIF_LIEN = /(https?:\/\/[^\s<]+)/g

function TexteMessage({ texte, demoi }) {
  // split avec un groupe capturant place les liens aux indices
  // impairs. On ne rappelle surtout pas test() ici : un motif global
  // garde un curseur interne et alternerait entre vrai et faux.
  const morceaux = String(texte).split(MOTIF_LIEN)
  return morceaux.map((morceau, i) => (
    i % 2 === 1 ? (
      <a
        key={i}
        href={morceau}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        style={{
          color: demoi ? '#fff' : 'var(--green-dark)',
          textDecoration: 'underline', wordBreak: 'break-all'
        }}
      >
        {morceau}
      </a>
    ) : morceau
  ))
}

function heure(date) {
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

export default function DiscussionConseil() {
  const navigate = useNavigate()
  const { user, profile } = useAuth()
  const { erreur, succes } = useBandeau()

  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [texte, setTexte] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const [photo, setPhoto] = useState(null)
  const [apercu, setApercu] = useState(null)
  const [preparation, setPreparation] = useState(false)
  // chemin dans le seau → adresse signée, le temps de l'affichage
  const [adresses, setAdresses] = useState({})
  const [membres, setMembres] = useState([])

  const basDeListe = useRef(null)
  const zoneTexte = useRef(null)
  const premierRendu = useRef(true)

  const admis = ROLES_CONSEIL.includes(profile?.role)
  const pret = (!!texte.trim() || !!photo) && !envoi && !preparation
  const estAdmin = profile?.role === 'admin'

  // Marquer la visite : c'est ce qui éteint la pastille, dans la barre
  // de navigation comme dans Mon compte. On le refait à chaque message
  // reçu, sinon un message lu sous les yeux resterait compté.
  useEffect(() => {
    if (!admis) return
    marquerDiscussionLue(user?.id)
  }, [admis, messages.length, user?.id])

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
            .select(CHAMPS)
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

  // Signer les photos des messages affichés, y compris celles qui
  // arrivent en direct.
  useEffect(() => {
    if (messages.length) signer(messages)
  }, [messages])

  async function charger() {
    // Les deux requêtes partent ensemble : la liste des membres ne
    // doit pas retarder l'affichage de la discussion.
    const [fil, conseil] = await Promise.all([
      supabase
        .from('messages_discussion')
        .select(CHAMPS)
        .eq('salon', SALON)
        .order('created_at', { ascending: true })
        .limit(500),
      supabase
        .from('profiles')
        .select('id, first_name, role')
        .in('role', ROLES_CONSEIL)
        .eq('account_status', 'approved')
    ])

    if (fil.error) erreur("La discussion n'a pas pu être chargée : " + fil.error.message)
    setMessages(fil.data || [])
    setMembres(conseil.data || [])
    setLoading(false)
  }

  /* Le seau est privé : chaque photo a besoin d'une adresse signée.
   * On les demande par lots, pour ne pas faire un aller-retour par
   * image au chargement. */
  async function signer(liste) {
    const chemins = liste
      .map((m) => m.image_chemin)
      .filter((c) => c && !adresses[c])
    if (chemins.length === 0) return

    const { data, error } = await supabase.storage
      .from(SEAU_PHOTOS)
      .createSignedUrls(chemins, DUREE_ADRESSE)
    if (error || !data) return

    const nouvelles = {}
    for (const entree of data) {
      if (entree.signedUrl) nouvelles[entree.path] = entree.signedUrl
    }
    setAdresses((a) => ({ ...a, ...nouvelles }))
  }

  async function choisirPhoto(e) {
    const fichier = e.target.files?.[0]
    e.target.value = ''            // pouvoir reprendre la même photo
    if (!fichier) return

    setPreparation(true)
    const prete = await compressImage(fichier)
    setPreparation(false)

    if (prete.size > TAILLE_MAX) {
      erreur(
        "Cette photo est trop lourde (" + Math.round(prete.size / 1024 / 1024) +
        " Mo). La limite est de 5 Mo."
      )
      return
    }

    setPhoto(prete)
    setApercu(URL.createObjectURL(prete))
  }

  function retirerPhoto() {
    if (apercu) URL.revokeObjectURL(apercu)
    setPhoto(null)
    setApercu(null)
  }

  async function envoyer(e) {
    e?.preventDefault()
    const contenu = texte.trim()
    if ((!contenu && !photo) || envoi) return

    setEnvoi(true)

    // La photo part d'abord : un message qui renverrait vers une photo
    // absente vaut moins qu'un envoi qui échoue franchement.
    let chemin = null
    if (photo) {
      const extension = (photo.name.split('.').pop() || 'jpg').toLowerCase()
      // Le chemin commence par l'identifiant de l'auteur : c'est ce qui
      // permet à la règle de suppression de reconnaître ses photos.
      chemin = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`

      const { error: erreurEnvoi } = await supabase.storage
        .from(SEAU_PHOTOS)
        .upload(chemin, photo, { contentType: photo.type })

      if (erreurEnvoi) {
        setEnvoi(false)
        erreur("La photo n'a pas pu être envoyée : " + erreurEnvoi.message)
        return
      }
    }

    const { data, error } = await supabase
      .from('messages_discussion')
      .insert({ salon: SALON, user_id: user.id, content: contenu, image_chemin: chemin })
      .select(CHAMPS)
      .maybeSingle()
    setEnvoi(false)

    if (error) {
      // Le message n'est pas passé : ne pas laisser la photo orpheline
      // dans le seau.
      if (chemin) await supabase.storage.from(SEAU_PHOTOS).remove([chemin])
      erreur("Votre message n'est pas parti : " + error.message)
      return
    }

    setTexte('')
    retirerPhoto()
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
    // La photo ne survit pas à son message.
    if (message.image_chemin) {
      await supabase.storage.from(SEAU_PHOTOS).remove([message.image_chemin])
    }
    setMessages((liste) => liste.filter((m) => m.id !== message.id))
  }

  /* Retrait par l'administrateur.
   *
   * Le contenu part, la trace reste. Un conseil parle de personnes :
   * si l'une d'elles demande l'effacement de ce qui la concerne, il
   * faut pouvoir le faire — mais un effacement discret serait pire
   * que le message. */
  async function retirer(message) {
    const motif = window.prompt(
      'Retirer ce message ?\n\n' +
      'Son texte et sa photo seront effacés. La discussion gardera la ' +
      'trace du retrait, de son auteur et du motif.\n\nMotif :'
    )
    if (motif === null) return
    if (!motif.trim()) {
      erreur('Un motif est nécessaire : le retrait doit rester explicable.')
      return
    }

    const { data: cheminPhoto, error } = await supabase
      .rpc('retirer_message_conseil', { p_message: message.id, p_motif: motif })

    if (error) {
      erreur("Le message n'a pas pu être retiré : " + error.message)
      return
    }

    if (cheminPhoto) {
      await supabase.storage.from(SEAU_PHOTOS).remove([cheminPhoto])
    }

    setMessages((liste) => liste.map((m) => m.id === message.id
      ? { ...m, content: '', image_chemin: null, retire_le: new Date().toISOString(), retire_motif: motif.trim() }
      : m))
    succes('Message retiré.')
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
            {membres.length > 0
              ? membres.map((m) => m.first_name).join(', ')
              : 'Visible du conseil, du syndic et de l\'administrateur'}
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
          const retire = !!m.retire_le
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

                {retire ? (
                  <div style={{
                    maxWidth: '78%', padding: '9px 13px', borderRadius: 16,
                    background: 'var(--cream)',
                    border: '1px dashed var(--border-light)',
                    fontSize: 12.5, lineHeight: 1.45, fontStyle: 'italic',
                    color: 'var(--text-muted)'
                  }}>
                    Message retiré par l'administrateur
                    {m.retire_motif ? ' — ' + m.retire_motif : ''}
                  </div>
                ) : (
                <div
                  onDoubleClick={() => demoi && supprimer(m)}
                  style={{
                    maxWidth: '78%',
                    borderRadius: 16,
                    borderBottomRightRadius: demoi ? 5 : 16,
                    borderBottomLeftRadius: demoi ? 16 : 5,
                    background: demoi ? 'var(--green-dark)' : 'var(--white)',
                    color: demoi ? '#fff' : 'var(--text-dark)',
                    border: demoi ? 'none' : '1px solid var(--border-light)',
                    fontSize: 14, lineHeight: 1.45,
                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    boxShadow: 'var(--shadow)',
                    padding: m.image_chemin ? '5px 5px 9px' : '9px 13px'
                  }}
                >
                  {m.image_chemin && (
                    adresses[m.image_chemin] ? (
                      <img
                        src={adresses[m.image_chemin]}
                        alt="Photo partagée dans la discussion"
                        onClick={() => window.open(adresses[m.image_chemin], '_blank', 'noopener')}
                        style={{
                          display: 'block', width: '100%', maxWidth: 260,
                          maxHeight: 300, objectFit: 'cover',
                          borderRadius: 12, cursor: 'zoom-in',
                          marginBottom: m.content ? 7 : 0
                        }}
                      />
                    ) : (
                      <div style={{
                        width: 220, height: 150, borderRadius: 12,
                        background: demoi ? 'rgba(255,255,255,0.12)' : 'var(--cream)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11,
                        color: demoi ? 'rgba(255,255,255,0.6)' : 'var(--text-muted)',
                        marginBottom: m.content ? 7 : 0
                      }}>
                        Chargement de la photo…
                      </div>
                    )
                  )}
                  {m.content && (
                    <div style={{ padding: m.image_chemin ? '0 8px' : 0 }}>
                      <TexteMessage texte={m.content} demoi={demoi} />
                    </div>
                  )}
                  <div style={{
                    fontSize: 10, marginTop: 4, textAlign: 'right',
                    padding: m.image_chemin ? '0 8px' : 0,
                    color: demoi ? 'rgba(255,255,255,0.55)' : 'var(--text-muted)'
                  }}>
                    {heure(date)}
                  </div>
                </div>
                )}

                {!retire && (demoi || estAdmin) && (
                  <button
                    onClick={() => demoi ? supprimer(m) : retirer(m)}
                    aria-label={demoi ? 'Retirer ce message' : "Retirer ce message en tant qu'administrateur"}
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
          padding: '10px 12px',
          paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))',
          background: 'var(--white)',
          borderTop: '1px solid var(--border-light)',
          flexShrink: 0
        }}
      >
        {/* Aperçu : on voit ce qu'on s'apprête à envoyer, et on peut
            encore faire marche arrière. */}
        {apercu && (
          <div style={{ position: 'relative', display: 'inline-block', marginBottom: 8 }}>
            <img src={apercu} alt="Photo à envoyer" style={{
              height: 72, borderRadius: 10, display: 'block',
              border: '1px solid var(--border-light)'
            }} />
            <button
              type="button"
              onClick={retirerPhoto}
              aria-label="Retirer la photo"
              style={{
                position: 'absolute', top: -7, right: -7,
                width: 22, height: 22, borderRadius: '50%',
                background: 'var(--green-dark)', color: '#fff',
                border: '2px solid var(--white)', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: 0
              }}
            >
              <X size={11} />
            </button>
          </div>
        )}

        {preparation && (
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
            Préparation de la photo…
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
        <label
          aria-label="Ajouter une photo"
          style={{
            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
            border: '1px solid var(--border-light)', background: 'var(--cream)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer'
          }}
        >
          <Camera size={17} color="var(--green-dark)" />
          <input type="file" accept={TYPES_IMAGES} onChange={choisirPhoto} style={{ display: 'none' }} />
        </label>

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
          disabled={(!texte.trim() && !photo) || envoi || preparation}
          aria-label="Envoyer"
          style={{
            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
            border: 'none',
            background: pret ? 'var(--green-dark)' : 'var(--border-light)',
            color: '#fff', cursor: pret ? 'pointer' : 'default',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'background 0.15s'
          }}
        >
          <Send size={17} />
        </button>
        </div>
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
