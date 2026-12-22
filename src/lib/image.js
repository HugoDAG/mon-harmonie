/* Préparation des photos avant envoi.
 *
 * Partagé entre les publications du fil et la discussion du conseil :
 * c'est ici que les métadonnées sont effacées, donc il ne doit pas en
 * exister deux versions susceptibles de diverger.
 */

/* Types acceptés par les champs « choisir une photo ».
 *
 * Volontairement une liste explicite plutôt que « image/* » : ce
 * raccourci oblige le navigateur à demander au système tous les types
 * d'image qu'il connaît, et sur un ordinateur où beaucoup de logiciels
 * en déclarent, la fenêtre de choix de fichier met plusieurs secondes
 * à s'ouvrir. Cette liste couvre ce que produisent les téléphones et
 * les appareils photo ; tout est de toute façon reconverti en JPEG
 * juste après.
 */
export const TYPES_IMAGES = [
  'image/jpeg', 'image/png', 'image/webp',
  'image/heic', 'image/heif', 'image/gif', 'image/avif',
  '.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif', '.avif'
].join(',')

// Les photos prises au téléphone pèsent 3 à 8 Mo. On les redimensionne
// avant l'envoi : le stockage reste raisonnable et le fil se charge vite,
// sans perte visible sur un écran de téléphone.
export const MAX_SIDE = 1600
export const JPEG_QUALITY = 0.8

async function loadBitmap(file) {
  // createImageBitmap applique l'orientation EXIF quand le navigateur le
  // permet ; sinon on retombe sur une balise <img>, qui l'applique aussi.
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return await new Promise((resolve, reject) => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')) }
      img.src = url
    })
  }
}

export async function compressImage(file) {
  if (!file.type?.startsWith('image/')) return file
  try {
    const src = await loadBitmap(file)
    const w0 = src.width || src.naturalWidth
    const h0 = src.height || src.naturalHeight
    if (!w0 || !h0) return file

    // Toute image passe par le canvas, même une petite et légère. Ce
    // passage efface les métadonnées du fichier — dont les coordonnées
    // GPS inscrites par le téléphone, c'est-à-dire l'adresse exacte du
    // logement. Le raccourci qui épargnait les petites images laissait
    // donc filtrer précisément celles qu'il fallait nettoyer.
    const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0))

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w0 * scale)
    canvas.height = Math.round(h0 * scale)
    const ctx = canvas.getContext('2d')
    // Fond blanc : le JPEG ne gère pas la transparence, et sans ça une
    // image transparente ressortirait sur fond noir.
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', JPEG_QUALITY))
    if (!blob) return file

    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg' })
  } catch {
    // En cas de souci on envoie la photo telle quelle : mieux vaut une
    // photo lourde que pas de photo du tout.
    return file
  }
}
