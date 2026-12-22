import { useState, useEffect } from 'react'
import { supabase } from './supabase'
import { useAuth } from './AuthContext'

/* Compteur des messages non lus de la discussion du conseil.
 *
 * Partagé entre la barre de navigation et Mon compte : les deux
 * doivent afficher le même nombre, et il doit tomber à zéro au même
 * moment. D'où un seul endroit pour le calculer.
 */

export const CLE_DERNIERE_VISITE = 'harmonie_discussion_conseil_vu'
const EVENEMENT_LECTURE = 'harmonie:discussion-conseil-lue'

/* Les rôles qui ont accès au salon. Même liste que est_moderateur()
 * côté base : l'écran ne fait que l'anticiper. */
export const ROLES_CONSEIL = ['conseil', 'syndic', 'admin']

/* Appelé quand on ouvre la discussion : éteint la pastille partout,
 * sans attendre un rechargement de page. */
export function marquerDiscussionLue() {
  try { localStorage.setItem(CLE_DERNIERE_VISITE, new Date().toISOString()) } catch (_) {}
  window.dispatchEvent(new Event(EVENEMENT_LECTURE))
}

export function useMessagesConseilNonLus() {
  const { user, profile } = useAuth()
  const [nonLus, setNonLus] = useState(0)

  const admis = ROLES_CONSEIL.includes(profile?.role)

  useEffect(() => {
    if (!admis || !user) { setNonLus(0); return }

    let vivant = true

    async function compter() {
      let vu
      try { vu = localStorage.getItem(CLE_DERNIERE_VISITE) } catch (_) {}

      let requete = supabase
        .from('messages_discussion')
        .select('id', { count: 'exact', head: true })
        .eq('salon', 'conseil')
        .neq('user_id', user.id)
      if (vu) requete = requete.gt('created_at', vu)

      const { count } = await requete
      if (vivant) setNonLus(count || 0)
    }

    compter()

    // La pastille doit apparaître pendant qu'on utilise l'application,
    // pas au prochain rechargement : c'est tout l'intérêt.
    const salon = supabase
      .channel('pastille-conseil')
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages_discussion' },
        (charge) => {
          if (charge.new?.user_id === user.id) return
          if (window.location.pathname === '/discussion/conseil') return
          setNonLus((n) => n + 1)
        })
      .subscribe()

    function remiseAZero() { setNonLus(0) }
    window.addEventListener(EVENEMENT_LECTURE, remiseAZero)

    return () => {
      vivant = false
      supabase.removeChannel(salon)
      window.removeEventListener(EVENEMENT_LECTURE, remiseAZero)
    }
  }, [admis, user?.id])

  return nonLus
}
