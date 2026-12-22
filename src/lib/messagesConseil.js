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

/* La date de dernière lecture vit maintenant sur le profil, donc sur
 * tous les appareils. Le stockage local n'en garde qu'un double, lu
 * avant que le profil n'arrive : la pastille est juste dès la première
 * image affichée, sans attendre une requête. */
export const CLE_DERNIERE_VISITE = 'harmonie_discussion_conseil_vu'
const EVENEMENT_LECTURE = 'harmonie:discussion-conseil-lue'
const NOM_CANAL = 'pastille-conseil'

/* Les rôles qui ont accès au salon. Même liste que est_moderateur()
 * côté base : l'écran ne fait que l'anticiper. */
export const ROLES_CONSEIL = ['conseil', 'syndic', 'admin']

let compte = 0
let canal = null
let derniereLecture = null
const abonnes = new Set()

function diffuser() {
  for (const prevenir of abonnes) prevenir(compte)
}

function copieLocale() {
  try { return localStorage.getItem(CLE_DERNIERE_VISITE) } catch (_) { return null }
}

/* La plus récente des deux dates. Le profil fait foi, mais tant qu'il
 * n'est pas revenu de la base, la copie locale évite d'afficher une
 * pastille pour des messages déjà lus. */
function derniereVisite() {
  const locale = copieLocale()
  if (!derniereLecture) return locale
  if (!locale) return derniereLecture
  return locale > derniereLecture ? locale : derniereLecture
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
 * sans attendre un rechargement de page ni la réponse de la base.
 * L'écriture part derrière, pour que les autres appareils suivent. */
export function marquerDiscussionLue(idUtilisateur) {
  const maintenant = new Date().toISOString()
  derniereLecture = maintenant
  try { localStorage.setItem(CLE_DERNIERE_VISITE, maintenant) } catch (_) {}
  window.dispatchEvent(new Event(EVENEMENT_LECTURE))

  if (!idUtilisateur) return
  supabase
    .from('profiles')
    .update({ derniere_lecture_conseil: maintenant })
    .eq('id', idUtilisateur)
    .then(() => {})      // sans bloquer : la pastille est déjà éteinte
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

    // Le profil porte la date de référence ; on la reprend avant de
    // compter, sinon le premier calcul se ferait sur la seule copie
    // locale et ignorerait ce qui a été lu sur un autre appareil.
    if (profile?.derniere_lecture_conseil) {
      derniereLecture = profile.derniere_lecture_conseil
    }

    abonnes.add(setNonLus)
    setNonLus(compte)
    brancher(user.id)
    recompter(user.id)

    return () => {
      abonnes.delete(setNonLus)
      if (abonnes.size === 0) debrancher()
    }
  }, [admis, user?.id, profile?.derniere_lecture_conseil])

  return admis ? nonLus : 0
}
