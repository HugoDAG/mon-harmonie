import { useState, useEffect } from 'react'
import { POST_TYPE_LABELS } from '../lib/constants'
import { AlertTriangle, Megaphone, Users, BarChart3, Car, Pencil, Check, X, Trash2, ThumbsUp, MessageCircle, Send, Clock, Eye, EyeOff, Flag } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/AuthContext'
import { useBandeau } from '../lib/Bandeau'

const TYPE_ICONS = {
  annonce: Megaphone,
  signalement: AlertTriangle,
  voisinage: Users,
  covoiturage: Car,
  sondage: BarChart3
}

// Au-dela de ce delai sans mouvement, un signalement ouvert est signale
const STALE_DAYS = 14

const STATUS_OPTIONS = [
  { value: 'open', label: '🆕 Nouveau', color: 'var(--blue-500)', bg: 'var(--blue-50)' },
  { value: 'in_progress', label: '⏳ En cours', color: 'var(--amber-500)', bg: 'var(--amber-50)' },
  { value: 'resolved', label: '✅ Résolu', color: 'var(--green-500)', bg: 'var(--green-50)' },
  { value: 'rejected', label: '❌ Rejeté', color: 'var(--red-500)', bg: 'var(--red-50)' }
]

const DIRECTION_LABELS = {
  'aller': 'Aller',
  'retour': 'Retour',
  'aller-retour': 'Aller-retour'
}

function getInitials(profile, coName) {
  if (profile.co_resident_id && coName) {
    return `${profile.first_name?.[0] || ''}&${coName?.[0] || ''}`
  }
  return `${profile.first_name?.[0] || ''}${profile.last_initial || ''}`
}

function getDisplayName(profile, coName) {
  const lastName = profile.last_initial ? `${profile.last_initial}.` : ''
  if (profile.co_resident_id && coName) {
    return `${profile.first_name} & ${coName}`
  }
  return `${profile.first_name} ${lastName}`
}

const AVATAR_COLORS = {
  annonce: { bg: 'var(--blue-50)', color: 'var(--blue-600)' },
  signalement: { bg: 'var(--amber-50)', color: 'var(--amber-600)' },
  voisinage: { bg: 'var(--green-50)', color: 'var(--green-600)' },
  covoiturage: { bg: 'rgba(196,121,78,0.1)', color: 'var(--terracotta)' },
  sondage: { bg: 'var(--purple-50)', color: 'var(--purple-500)' }
}

function RideDetails({ ride }) {
  if (!ride) return null
  const isOffer = ride.role === 'propose'
  const whenText = ride.frequency === 'regulier'
    ? (ride.days || 'Trajet régulier')
    : ride.date
      ? new Date(ride.date + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
      : ''

  return (
    <div style={{
      marginTop: 10, padding: '10px 12px', borderRadius: 'var(--radius)',
      background: 'rgba(196,121,78,0.08)', border: '1px solid rgba(196,121,78,0.25)'
    }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--terracotta)', marginBottom: 6 }}>
        {isOffer ? '🚗 Propose un trajet' : '🙋 Cherche un trajet'}
      </div>
      <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-dark)', marginBottom: 4 }}>
        Harmonie → {ride.destination}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12, color: 'var(--text-medium)' }}>
        <span style={{ background: 'var(--white)', padding: '2px 8px', borderRadius: 99 }}>{DIRECTION_LABELS[ride.direction] || ride.direction}</span>
        {whenText && <span style={{ background: 'var(--white)', padding: '2px 8px', borderRadius: 99 }}>📅 {whenText}</span>}
        {ride.time && <span style={{ background: 'var(--white)', padding: '2px 8px', borderRadius: 99 }}>🕐 {ride.time.slice(0, 5)}</span>}
        {isOffer && ride.seats && <span style={{ background: 'var(--white)', padding: '2px 8px', borderRadius: 99 }}>💺 {ride.seats} place{ride.seats > 1 ? 's' : ''}</span>}
      </div>
    </div>
  )
}

export default function PostCard({ post, onUpdated, isNew = false }) {
  const { user, profile: myProfile } = useAuth()
  const { erreur, succes } = useBandeau()
  const { profile, type, content, image_url, status, created_at } = post
  const typeInfo = POST_TYPE_LABELS[type] || POST_TYPE_LABELS.annonce
  const Icon = TYPE_ICONS[type] || Megaphone
  const avatarStyle = AVATAR_COLORS[type] || AVATAR_COLORS.annonce
  const isSyndic = profile?.role === 'syndic'
  const isOwner = user?.id === post.user_id
  const estModerateur = ['conseil', 'syndic', 'admin'].includes(myProfile?.role)
  const [signale, setSignale] = useState(false)

  async function basculerMasquage() {
    const masquer = !post.masque_le
    let motif = null
    if (masquer) {
      motif = window.prompt(
        'Masquer cette publication.\n\nMotif (visible par son auteur et par le conseil) :',
        ''
      )
      if (motif === null) return   // annulé
    }

    const { error } = await supabase.from('posts')
      .update({
        masque_le: masquer ? new Date().toISOString() : null,
        masque_motif: masquer ? (motif || null) : null
      })
      .eq('id', post.id)

    if (error) {
      erreur("La publication n'a pas pu être " + (masquer ? 'masquée' : 'rétablie') + ' : ' + error.message)
      return
    }
    onUpdated?.()
  }

  async function signaler() {
    if (signale) return
    const motif = window.prompt(
      'Signaler cette publication au conseil syndical.\n\nQue lui reprochez-vous ?',
      ''
    )
    if (motif === null) return

    const { error } = await supabase.from('content_reports')
      .insert({ post_id: post.id, reporter_id: user.id, motif: motif || null })

    // 23505 : déjà signalée par cette personne
    if (error && error.code !== '23505') {
      erreur("Le signalement n'a pas pu être envoyé : " + error.message)
      return
    }
    setSignale(true)
    succes('Signalement transmis au conseil syndical.')
  }
  const canChangeStatus = myProfile?.role === 'syndic' || myProfile?.role === 'admin' || myProfile?.role === 'conseil'

  const [editing, setEditing] = useState(false)
  const [editContent, setEditContent] = useState(content)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [showStatusMenu, setShowStatusMenu] = useState(false)
  const [coResidentName, setCoResidentName] = useState(null)
  const [likes, setLikes] = useState([])
  const [liked, setLiked] = useState(false)
  const [comments, setComments] = useState([])
  const [showComments, setShowComments] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [sendingComment, setSendingComment] = useState(false)
  const [pollOptions, setPollOptions] = useState([])
  const [pollVotes, setPollVotes] = useState([])
  const [userVote, setUserVote] = useState(null)
  // Vote emis par le co-resident : il verrouille le sondage pour le logement
  const [coResidentVote, setCoResidentVote] = useState(null)

  const timeAgo = formatTimeAgo(created_at)
  const currentStatus = STATUS_OPTIONS.find(s => s.value === (status || 'open')) || STATUS_OPTIONS[0]

  // Signalement qui dort : on compte depuis le dernier changement de statut,
  // ou depuis la publication si rien n'a jamais bouge.
  const isOpenSignalement = type === 'signalement' && (!status || status === 'open' || status === 'in_progress')
  const lastMove = post.status_updated_at || created_at
  const staleDays = isOpenSignalement && lastMove
    ? Math.floor((Date.now() - new Date(lastMove).getTime()) / 86400000)
    : 0
  const isStale = staleDays >= STALE_DAYS

  useEffect(() => {
    fetchLikes()
    fetchComments()
    if (type === 'sondage') fetchPoll()
    if (profile?.co_resident_id) {
      supabase.from('profiles').select('first_name').eq('id', profile.co_resident_id).single()
        .then(({ data }) => { if (data) setCoResidentName(data.first_name) })
    }
  }, [post.id])

  async function fetchLikes() {
    const { data } = await supabase.from('post_likes').select('*').eq('post_id', post.id)
    setLikes(data || [])
    setLiked((data || []).some(l => l.user_id === user?.id))
  }

  async function toggleLike() {
    if (liked) {
      await supabase.from('post_likes').delete().eq('post_id', post.id).eq('user_id', user.id)
    } else {
      await supabase.from('post_likes').insert({ post_id: post.id, user_id: user.id })
    }
    fetchLikes()
  }

  async function fetchComments() {
    const { data } = await supabase
      .from('comments')
      .select('*, profile:profiles!user_id(first_name, last_initial, building)')
      .eq('post_id', post.id)
      .order('created_at', { ascending: true })
    setComments(data || [])
  }

  async function handleComment(e) {
    e.preventDefault()
    if (!newComment.trim()) return
    setSendingComment(true)
    const { error } = await supabase.from('comments')
      .insert({ post_id: post.id, user_id: user.id, content: newComment.trim() })
    setSendingComment(false)
    if (error) {
      // Le commentaire reste dans le champ : la personne ne perd pas son texte
      erreur("Votre commentaire n'a pas pu être publié : " + error.message)
      return
    }
    setNewComment('')
    fetchComments()
  }

  async function deleteComment(commentId) {
    const { error } = await supabase.from('comments').delete().eq('id', commentId)
    if (error) {
      erreur("Le commentaire n'a pas pu être supprimé : " + error.message)
      return
    }
    fetchComments()
  }

  async function fetchPoll() {
    const { data: options } = await supabase.from('poll_options').select('*').eq('post_id', post.id).order('position')
    setPollOptions(options || [])
    const optionIds = (options || []).map(o => o.id)
    if (optionIds.length > 0) {
      const { data: votes } = await supabase.from('poll_votes').select('*').in('option_id', optionIds)
      setPollVotes(votes || [])
      // Un seul vote par logement : le vote du co-resident compte comme le mien.
      const mine = (votes || []).find(v => v.user_id === user?.id)
      const co = myProfile?.co_resident_id
        ? (votes || []).find(v => v.user_id === myProfile.co_resident_id)
        : null
      setUserVote(mine?.option_id || null)
      setCoResidentVote(mine ? null : (co?.option_id || null))
    }
  }

  async function handleVote(optionId) {
    // Le logement a deja vote via le co-resident : on ne touche pas a son vote.
    if (coResidentVote) return

    if (userVote) {
      await supabase.from('poll_votes').delete().eq('option_id', userVote).eq('user_id', user.id)
    }
    if (userVote !== optionId) {
      const { error } = await supabase.from('poll_votes').insert({ option_id: optionId, user_id: user.id })
      if (error) {
        erreur(error.code === '23505'
          ? 'Un vote a déjà été enregistré pour votre logement.'
          : "Le vote n'a pas pu être enregistré : " + error.message)
      }
    }
    fetchPoll()
  }

  async function handleSave() {
    if (!editContent.trim()) return
    setSaving(true)
    const { error } = await supabase.from('posts')
      .update({ content: editContent.trim() }).eq('id', post.id)
    setSaving(false)
    if (error) {
      erreur("Votre modification n'a pas pu être enregistrée : " + error.message)
      return
    }
    setEditing(false)
    onUpdated?.()
  }

  async function handleDelete() {
    const { error } = await supabase.from('posts').delete().eq('id', post.id)
    if (error) {
      erreur("La publication n'a pas pu être supprimée : " + error.message)
      return
    }
    onUpdated?.()
  }

  async function handleStatusChange(newStatus) {
    // On horodate le changement : c'est ce qui permet de remonter
    // les signalements résolus récemment sur l'accueil.
    const { error } = await supabase.from('posts')
      .update({ status: newStatus, status_updated_at: new Date().toISOString() })
      .eq('id', post.id)
    if (error) {
      erreur("Le statut n'a pas pu être modifié : " + error.message)
      return
    }
    setShowStatusMenu(false)
    onUpdated?.()
  }

  const totalVotes = pollVotes.length

  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <div className="avatar" style={{ background: avatarStyle.bg, color: avatarStyle.color }}>
          {isSyndic ? 'SY' : getInitials(profile, coResidentName)}
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>
              {isSyndic ? 'Syndic' : getDisplayName(profile, coResidentName)}
            </span>
            {!isSyndic && profile?.building && (
              <span className="building-tag">{profile.building}</span>
            )}
            {isNew && (
              <span style={{
                marginLeft: 6, fontSize: 10, fontWeight: 600, letterSpacing: 0.3,
                color: '#fff', background: 'var(--terracotta)',
                padding: '2px 7px', borderRadius: 999
              }}>Nouveau</span>
            )}
          </div>
          <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>{timeAgo}</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {isOwner && !editing && (
            <>
              <button onClick={() => { setEditing(true); setEditContent(content) }} style={{ background: 'none', border: 'none', color: 'var(--gray-400)', cursor: 'pointer' }}>
                <Pencil size={16} />
              </button>
              <button onClick={() => setConfirmDelete(true)} style={{ background: 'none', border: 'none', color: 'var(--gray-400)', cursor: 'pointer' }}>
                <Trash2 size={16} />
              </button>
            </>
          )}
          {/* Modération : masquer plutôt que supprimer, pour pouvoir
              revenir en arrière et discuter d'une décision sur pièces. */}
          {estModerateur && !editing && (
            <button onClick={basculerMasquage} title={post.masque_le ? 'Rétablir' : 'Masquer'}
              style={{ background: 'none', border: 'none', color: post.masque_le ? 'var(--terracotta)' : 'var(--gray-400)', cursor: 'pointer', display: 'flex' }}>
              {post.masque_le ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
          )}
          {/* Signalement : seulement sur les publications des autres */}
          {!isOwner && !estModerateur && !post.masque_le && (
            <button onClick={signaler} title="Signaler au conseil"
              style={{ background: 'none', border: 'none', color: signale ? 'var(--terracotta)' : 'var(--gray-400)', cursor: signale ? 'default' : 'pointer', display: 'flex' }}>
              <Flag size={15} />
            </button>
          )}
        </div>
      </div>

      {post.masque_le && (
        <div style={{
          background: 'var(--amber-50)', border: '1px solid var(--border-light)',
          borderRadius: 'var(--radius)', padding: '10px 12px', marginBottom: 10,
          fontSize: 12, color: 'var(--text-medium)', lineHeight: 1.5
        }}>
          <strong>Publication masquée par le conseil syndical.</strong>
          {post.masque_motif ? ` Motif : ${post.masque_motif}` : ''}
          <br />
          {isOwner
            ? "Les autres résidents ne la voient plus. Contactez le conseil si vous contestez."
            : 'Visible uniquement par son auteur et par le conseil.'}
        </div>
      )}

      {confirmDelete ? (
        <div style={{ background: 'var(--red-50)', padding: 12, borderRadius: 'var(--radius)', textAlign: 'center' }}>
          <p style={{ fontSize: 13, color: 'var(--red-500)', marginBottom: 10 }}>Supprimer cette publication ?</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button onClick={() => setConfirmDelete(false)} className="btn btn-secondary" style={{ padding: '6px 16px', fontSize: 13 }}>Annuler</button>
            <button onClick={handleDelete} className="btn" style={{ padding: '6px 16px', fontSize: 13, background: 'var(--red-500)', color: '#fff', border: 'none', borderRadius: 'var(--radius)' }}>Supprimer</button>
          </div>
        </div>
      ) : editing ? (
        <div>
          <textarea value={editContent} onChange={e => setEditContent(e.target.value)}
            style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--gray-300)', borderRadius: 'var(--radius)', fontSize: 14, fontFamily: 'inherit', resize: 'vertical', minHeight: 60 }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setEditing(false)} className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: 13 }}><X size={14} /> Annuler</button>
            <button onClick={handleSave} className="btn btn-primary" disabled={saving} style={{ padding: '6px 12px', fontSize: 13, width: 'auto' }}><Check size={14} /> {saving ? '...' : 'Enregistrer'}</button>
          </div>
        </div>
      ) : (
        <div>
          <p style={{ fontSize: 14, color: 'var(--gray-600)', lineHeight: 1.6 }}>{content}</p>
          {type === 'covoiturage' && <RideDetails ride={post.ride} />}
          {image_url && (
            <img src={image_url} alt="" style={{ width: '100%', borderRadius: 'var(--radius)', marginTop: 10, maxHeight: 300, objectFit: 'cover' }} />
          )}
        </div>
      )}

      {type === 'signalement' && (
        <div style={{ marginTop: 10, position: 'relative' }}>
          {canChangeStatus ? (
            <button onClick={() => setShowStatusMenu(s => !s)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 99, border: '1px solid ' + currentStatus.color, background: currentStatus.bg, color: currentStatus.color, fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
              {currentStatus.label}
            </button>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 99, background: currentStatus.bg, color: currentStatus.color, fontSize: 12, fontWeight: 500 }}>
              {currentStatus.label}
            </span>
          )}
          {isStale && (
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8,
              padding: '4px 10px', borderRadius: 99,
              background: 'var(--amber-50)', color: 'var(--amber-600)',
              fontSize: 11, fontWeight: 600
            }}>
              <Clock size={11} />
              {status === 'in_progress' ? 'Sans mise à jour' : 'Sans réponse'} depuis {staleDays} jours
            </span>
          )}
          {showStatusMenu && (
            <div style={{ position: 'absolute', left: 0, top: 32, background: '#fff', border: '1px solid var(--gray-200)', borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)', zIndex: 10, overflow: 'hidden', minWidth: 160 }}>
              {STATUS_OPTIONS.map(opt => (
                <button key={opt.value} onClick={() => handleStatusChange(opt.value)}
                  style={{ display: 'block', width: '100%', padding: '10px 14px', border: 'none', background: (status || 'open') === opt.value ? opt.bg : '#fff', color: (status || 'open') === opt.value ? opt.color : 'var(--gray-700)', fontSize: 13, textAlign: 'left', cursor: 'pointer', fontWeight: (status || 'open') === opt.value ? 600 : 400 }}>
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {type === 'sondage' && pollOptions.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {pollOptions.map(opt => {
            const voteCount = pollVotes.filter(v => v.option_id === opt.id).length
            const pct = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0
            const isMyVote = userVote === opt.id
            const isCoVote = coResidentVote === opt.id
            const locked = !!coResidentVote
            const chosen = isMyVote || isCoVote
            return (
              <button key={opt.id} onClick={locked ? undefined : () => handleVote(opt.id)} disabled={locked}
                style={{
                  display: 'flex', alignItems: 'center', width: '100%', padding: '10px 12px',
                  border: chosen ? '2px solid var(--blue-500)' : '1px solid var(--gray-200)',
                  borderRadius: 'var(--radius)', marginBottom: 6, background: 'var(--gray-50)',
                  cursor: locked ? 'default' : 'pointer', position: 'relative', overflow: 'hidden', textAlign: 'left'
                }}>
                <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pct + '%', background: chosen ? 'rgba(59,130,246,0.1)' : 'rgba(0,0,0,0.03)', transition: 'width 0.3s' }} />
                <span style={{ flex: 1, fontSize: 13, fontWeight: chosen ? 600 : 400, position: 'relative', zIndex: 1 }}>{opt.label}</span>
                <span style={{ fontSize: 12, color: 'var(--gray-400)', position: 'relative', zIndex: 1 }}>{pct}% ({voteCount})</span>
              </button>
            )
          })}
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
            {totalVotes} logement{totalVotes !== 1 ? 's' : ''}
          </div>
          {coResidentVote && (
            <div style={{ fontSize: 11, color: 'var(--terracotta)', marginTop: 4, lineHeight: 1.5 }}>
              Votre co-résident a déjà voté pour votre logement. Un seul vote par logement.
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
        <span className="tag" style={{ background: typeInfo.bg, color: typeInfo.color }}>
          <Icon size={12} />
          {typeInfo.label}
        </span>
        <div style={{ display: 'flex', gap: 12 }}>
          <button onClick={toggleLike} style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: liked ? 'var(--blue-500)' : 'var(--gray-400)', fontSize: 13, cursor: 'pointer' }}>
            <ThumbsUp size={16} fill={liked ? 'var(--blue-500)' : 'none'} /> {likes.length > 0 && likes.length}
          </button>
          <button onClick={() => setShowComments(s => !s)} style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: showComments ? 'var(--blue-500)' : 'var(--gray-400)', fontSize: 13, cursor: 'pointer' }}>
            <MessageCircle size={16} /> {comments.length > 0 && comments.length}
          </button>
        </div>
      </div>

      {showComments && (
        <div style={{ marginTop: 12, borderTop: '1px solid var(--gray-100)', paddingTop: 10 }}>
          {comments.map(c => (
            <div key={c.id} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <div className="avatar" style={{ width: 28, height: 28, fontSize: 10, background: 'var(--gray-100)', color: 'var(--gray-500)' }}>
                {c.profile?.first_name?.[0]}{c.profile?.last_initial}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 500 }}>{c.profile?.first_name} {c.profile?.last_initial}.</span>
                  <span className="building-tag" style={{ fontSize: 10, padding: '1px 5px' }}>{c.profile?.building}</span>
                  <span style={{ fontSize: 10, color: 'var(--gray-400)' }}>{formatTimeAgo(c.created_at)}</span>
                </div>
                <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 2 }}>{c.content}</p>
              </div>
              {c.user_id === user?.id && (
                <button onClick={() => deleteComment(c.id)} style={{ background: 'none', border: 'none', color: 'var(--gray-300)', cursor: 'pointer' }}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          <form onSubmit={handleComment} style={{ display: 'flex', gap: 8 }}>
            <input
              value={newComment} onChange={e => setNewComment(e.target.value)}
              placeholder={type === 'covoiturage' ? "Ça m'intéresse, je vous écris..." : 'Ecrire un commentaire...'}
              style={{ flex: 1, padding: '8px 10px', border: '1px solid var(--gray-200)', borderRadius: 'var(--radius)', fontSize: 13 }}
            />
            <button type="submit" disabled={sendingComment} style={{ background: 'var(--blue-500)', color: '#fff', border: 'none', borderRadius: 'var(--radius)', padding: '8px 10px', cursor: 'pointer' }}>
              <Send size={16} />
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

function formatTimeAgo(dateStr) {
  if (!dateStr) return ''
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now - date
  const diffMins = Math.round(diffMs / 60000)
  const diffHours = Math.round(diffMs / 3600000)
  const diffDays = Math.round(diffMs / 86400000)
  if (diffMins < 1) return "A l'instant"
  if (diffMins < 60) return 'Il y a ' + diffMins + ' min'
  if (diffHours < 24) return 'Il y a ' + diffHours + 'h'
  if (diffDays === 1) return 'Hier'
  if (diffDays < 7) return 'Il y a ' + diffDays + ' jours'
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}
