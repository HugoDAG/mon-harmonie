import { useState, useEffect } from 'react'
import { supabase } from './supabase'
import { useAuth } from './AuthContext'

/* Compteur des messages non lus de la discussion du conseil.
 *
 * Deux affichages s'en servent en même temps — la pastille de la barre
 * de navigation et celle de Mon compte — et ils doivent montrer le même
 * nombre, et retomber à zéro au même instant.
 *
 * D'où un état unique, au niveau du module, et un seul abonnement en
 * direct partagé. Chaque composant qui monte s'y branche, le dernier à
 * se démonter le coupe.
 *
 * Ce n'est pas qu'une économie de connexions : supabase.channel(nom)
 * rend le canal déjà existant quand on redemande le même nom, et lui
 * ajouter un écouteur après subscribe() lève une exception. Deux
 * composants qui ouvraient « leur » canal faisaient donc planter
 * l'application entière.
 */

export const CLE_DERNIERE_VISITE = 'harmonie_discussion_conseil_vu'
const EVENEMENT_LECTURE = 'harmonie:discussion-conseil-lue'
const NOM_CANAL = 'pastille-conseil'

/* Les rôles qui ont accès au salon. Même liste que est_moderateur()
 * côté base : l'écran ne fait que l'anticiper. */
export const ROLES_CONSEIL = ['conseil', 'syndic', 'admin']

let compte = 0
let canal = null
const abonnes = new Set()

function diffuser() {
  for (const prevenir of abonnes) prevenir(compte)
}

function derniereVisite() {
  try { return localStorage.getItem(CLE_DERNIERE_VISITE) } catch (_) { return null }
}

async function recompter(idUtilisateur) {
  let requete = supabase
    .from('messages_discussion')
    .select('id', { count: 'exact', head: true })
    .eq('salon', 'conseil')
    .neq('user_id', idUtilisateur)

  const vu = derniereVisite()
  if (vu) requete = requete.gt('created_at', vu)

  const { count, error } = await requete
  if (error) return          // pastille absente plutôt que plantage
  compte = count || 0
  diffuser()
}

function surLecture() {
  compte = 0
  diffuser()
}

function brancher(idUtilisateur) {
  if (canal) return
  // La pastille doit apparaître pendant qu'on utilise l'application,
  // pas au prochain rechargement : c'est tout son intérêt.
  canal = supabase
    .channel(NOM_CANAL)
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages_discussion' },
      (charge) => {
        if (charge.new?.user_id === idUtilisateur) return
        if (window.location.pathname === '/discussion/conseil') return
        compte += 1
        diffuser()
      })
    .subscribe()

  window.addEventListener(EVENEMENT_LECTURE, surLecture)
}

function debrancher() {
  if (!canal) return
  supabase.removeChannel(canal)
  canal = null
  window.removeEventListener(EVENEMENT_LECTURE, surLecture)
}

/* Appelé quand on ouvre la discussion : éteint la pastille partout,
 * sans attendre un rechargement de page. */
export function marquerDiscussionLue() {
  try { localStorage.setItem(CLE_DERNIERE_VISITE, new Date().toISOString()) } catch (_) {}
  window.dispatchEvent(new Event(EVENEMENT_LECTURE))
}

export function useMessagesConseilNonLus() {
  const { user, profile } = useAuth()
  const admis = ROLES_CONSEIL.includes(profile?.role)
  const [nonLus, setNonLus] = useState(admis ? compte : 0)

  useEffect(() => {
    if (!admis || !user) {
      setNonLus(0)
      return
    }

    abonnes.add(setNonLus)
    setNonLus(compte)
    brancher(user.id)
    recompter(user.id)

    return () => {
      abonnes.delete(setNonLus)
      if (abonnes.size === 0) debrancher()
    }
  }, [admis, user?.id])

  return admis ? nonLus : 0
}
