import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/AuthContext'
import { useBandeau } from '../lib/Bandeau'
import BottomNav from '../components/BottomNav'
import { ArrowLeft, ShieldCheck } from 'lucide-react'

/* Attribution des rôles, réservée à l'administrateur.
 *
 * Le conseil syndical se renouvelle tous les deux ans : sans cet écran,
 * il fallait passer par le tableau de bord Supabase à chaque élection.
 */

const ROLES = [
  { cle: 'resident', label: 'Résident',
    aide: "Publier, commenter, réserver, voter." },
  { cle: 'conseil', label: 'Conseil syndical',
    aide: "En plus : documents, évènements, statut des signalements, annuaire, modération." },
  { cle: 'syndic', label: 'Syndic',
    aide: "Mêmes droits que le conseil, plus la validation des inscriptions." },
  { cle: 'gardien', label: 'Gardien',
    aide: "Résident, avec une mention particulière dans l'annuaire." },
  { cle: 'admin', label: 'Administrateur',
    aide: "Tous les droits, dont l'attribution des rôles. À réserver." }
]

const COULEUR_ROLE = {
  admin: 'var(--terracotta)',
  syndic: 'var(--green-dark)',
  conseil: 'var(--green-sage)',
  gardien: 'var(--gold)',
  resident: 'var(--text-muted)'
}

export default function GestionRoles() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const { erreur, succes } = useBandeau()

  const [residents, setResidents] = useState([])
  const [loading, setLoading] = useState(true)
  const [ouvert, setOuvert] = useState(null)
  const [occupe, setOccupe] = useState(false)

  useEffect(() => { charger() }, [])

  async function charger() {
    const { data, error } = await supabase.rpc('liste_roles')
    if (error) erreur('La liste des résidents n\'a pas pu être chargée : ' + error.message)
    setResidents(data || [])
    setLoading(false)
  }

  async function changerRole(resident, nouveauRole) {
    if (nouveauRole === resident.role) { setOuvert(null); return }

    // Un rôle d'administrateur se donne, se reprend difficilement :
    // autant demander confirmation.
    if (nouveauRole === 'admin') {
      const sur = window.confirm(
        `Nommer ${resident.first_name} administrateur ?\n\n` +
        `Cette personne pourra attribuer les rôles, y compris retirer le vôtre. ` +
        `Ne le faites que si vous lui confiez la résidence entière.`
      )
      if (!sur) return
    }

    setOccupe(true)
    const { error } = await supabase.rpc('definir_role', {
      p_resident: resident.id,
      p_role: nouveauRole
    })
    setOccupe(false)
    setOuvert(null)

    if (error) {
      erreur('Le rôle n\'a pas pu être modifié : ' + error.message)
      return
    }
    const libelle = ROLES.find(r => r.cle === nouveauRole)?.label || nouveauRole
    succes(`${resident.first_name} est maintenant : ${libelle}.`)
    charger()
  }

  if (profile && profile.role !== 'admin') {
    return (
      <div className="app-shell">
        <div className="page-content">
          <p style={{ fontSize: 14, color: 'var(--text-light)', padding: '40px 0', textAlign: 'center' }}>
            Cette page est réservée à l'administrateur de la résidence.
          </p>
        </div>
        <BottomNav />
      </div>
    )
  }

  return (
    <div className="app-shell">
      <div className="page-content">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <button onClick={() => navigate(-1)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}>
            <ArrowLeft size={20} color="var(--green-dark)" />
          </button>
          <h1 style={{ fontSize: 19 }}>Rôles et permissions</h1>
        </div>

        <p style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 18 }}>
          Vous êtes seul à pouvoir attribuer un rôle. Au renouvellement du conseil
          syndical, repassez les sortants en « Résident » et nommez les nouveaux élus.
        </p>

        {loading ? (
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>Chargement...</p>
        ) : (
          residents.map(r => {
            const roleActuel = ROLES.find(x => x.cle === r.role)
            const estOuvert = ouvert === r.id
            return (
              <div key={r.id} className="card" style={{ padding: '12px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div className="avatar" style={{ background: 'var(--cream)', color: 'var(--green-dark)' }}>
                    {r.first_name?.[0]}{r.last_initial}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-dark)' }}>
                      {r.first_name} {r.last_initial}.
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Bâtiment {r.building || '—'}
                    </div>
                  </div>
                  <button
                    onClick={() => setOuvert(estOuvert ? null : r.id)}
                    disabled={occupe}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 5,
                      fontSize: 11, fontWeight: 600, padding: '5px 11px', borderRadius: 999,
                      border: `1px solid ${COULEUR_ROLE[r.role] || 'var(--border)'}`,
                      background: 'transparent', color: COULEUR_ROLE[r.role] || 'var(--text-medium)',
                      cursor: occupe ? 'default' : 'pointer', fontFamily: 'inherit', flexShrink: 0
                    }}>
                    {r.role === 'admin' && <ShieldCheck size={12} />}
                    {roleActuel?.label || r.role}
                  </button>
                </div>

                {estOuvert && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-light)' }}>
                    {ROLES.map(role => (
                      <button key={role.cle}
                        onClick={() => changerRole(r, role.cle)}
                        disabled={occupe}
                        style={{
                          display: 'block', width: '100%', textAlign: 'left',
                          padding: '9px 10px', marginBottom: 4, borderRadius: 'var(--radius)',
                          border: role.cle === r.role ? '1px solid var(--green-sage)' : '1px solid transparent',
                          background: role.cle === r.role ? 'var(--green-sage-10)' : 'transparent',
                          cursor: occupe ? 'default' : 'pointer', fontFamily: 'inherit'
                        }}>
                        <div style={{ fontSize: 13, color: 'var(--text-dark)' }}>
                          {role.label}{role.cle === r.role ? ' · actuel' : ''}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                          {role.aide}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
      <BottomNav />
    </div>
  )
}
