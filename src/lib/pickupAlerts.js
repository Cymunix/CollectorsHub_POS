export const needsShelfCheck = order => order.status==='cancelled' && !!order.shelf_needed_at && !order.shelf_checked_at

export function pickupAlerts(ring) {
  let previous
  return orders => {
    const ids = new Set(orders.map(order => order.id))
    const incoming = previous && orders.some(order => order.status === 'requested' && !previous.has(order.id))
    let cancellation = false
    let request = false
    for (const order of orders) {
      if (needsShelfCheck(order)) {
        const shelfKey = order.id + ':shelf'
        if (previous && !previous.has(shelfKey)) cancellation = true
        ids.add(shelfKey)
      }
      if (order.extension_request?.state !== 'pending') continue
      const key = order.id + ':extension:' + order.extension_count
      if (previous && !previous.has(key)) request = true
      ids.add(key)
    }
    previous = ids
    if (cancellation) ring('shelf')
    else if (incoming || request) ring()
  }
}

let audio
export async function ringPickup(kind) {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') await audio.resume()
    const start = audio.currentTime
    const notes = kind==='shelf' ? [[0,988],[0.18,659]] : [[0,659],[0.18,988]]
    for (const [offset, hz] of notes) {
      const tone = audio.createOscillator()
      const volume = audio.createGain()
      const at = start + offset
      tone.frequency.value = hz
      volume.gain.setValueAtTime(0,at)
      volume.gain.linearRampToValueAtTime(0.14,at+0.014)
      volume.gain.exponentialRampToValueAtTime(0.0001,at+0.55)
      tone.connect(volume).connect(audio.destination)
      tone.start(at)
      tone.stop(at+0.56)
    }
  } catch {
    // Unavailable audio devices must never block the queue.
  }
}
