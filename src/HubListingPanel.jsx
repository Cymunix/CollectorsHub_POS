import React, { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabaseClient'
import { listingPhoto, uploadListingPhoto } from './lib/hubListing'

export default function HubListingPanel({ storeId, item, onPublish, onEbay }) {
  const [price, setPrice] = useState(String(item.onlinePrice || item.inStorePrice || ''))
  const [photo, setPhoto] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const lock = useRef(false)
  const listed = item.listedForSale
  useEffect(() => {
    let current = true
    listingPhoto(supabase, storeId, item).then(url => {
      if (current) setPhoto(url)
    }).catch(err => { if (current) setError(err.message) })
    return () => { current = false }
  }, [storeId, item.id])

  if (!storeId) return <p>Connect a live store to manage online listings.</p>

  async function run(label, action) {
    if (lock.current) return
    lock.current = true
    setBusy(label)
    setError('')
    try { await action() }
    catch (err) { setError(err.message || 'Could not save. Check your connection and sync inventory.') }
    finally { lock.current = false; setBusy('') }
  }

  return (
    <div className="inventory-workflow-stack" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <strong>CollectorsHub.ca · {listed ? 'Listed' : 'Not listed'}</strong>
      <p>{item.name || item.sku} · {item.condition}</p>
      {photo ? <img src={photo} alt="Store listing" style={{ maxWidth: '100%', maxHeight: 150 }} />
        : photo === '' ? <label>Add a store photo to publish
          <input style={{ display: 'block', maxWidth: '100%' }} type="file" accept="image/jpeg,image/png,image/webp" disabled={!!busy} onChange={event => {
            const file = event.target.files[0]
            event.target.value = ''
            if (file) run('Uploading photo…', async () => setPhoto(await uploadListingPhoto(supabase, storeId, item, file)))
          }} />
          <small>Choosing a file uploads it to the inventory record immediately.</small>
        </label> : !error && <p>Checking store photo…</p>}
      <form className="inventory-workflow-form" onSubmit={event => {
        event.preventDefault()
        if (photo) run('Saving listing…', () => onPublish(item, true, Number(price)))
      }}>
        <label><span>Online price (CAD)</span>
          <input type="number" required min="0.01" step="0.01" value={price} disabled={!!busy} onChange={event => setPrice(event.target.value)} />
        </label>
        <div className="inventory-workflow-actions">
          {item.cost > 0 && <button type="button" disabled={!!busy} onClick={() => setPrice((Math.round(item.cost * 115) / 100).toFixed(2))}>Use 15% markup</button>}
          <button className="gold-button" type="submit" disabled={!!busy || !photo}>{listed ? 'Update online price' : 'Publish to CollectorsHub.ca'}</button>
          {listed && <button type="button" disabled={!!busy} onClick={() => run('Unlisting…', () => onPublish(item, false))}>Unlist from CollectorsHub.ca</button>}
        </div>
      </form>
      <p>Only listed items with available stock can appear on a public storefront.</p>
      {busy && <p role="status">{busy}</p>}
      {error && <div role="alert" style={{ color: '#a52a20' }}>{error}</div>}
      <details>
        <summary>Separate eBay listing</summary>
        <p>Uses the saved inventory price. Changes on CollectorsHub.ca do not update eBay.</p>
        <button type="button" disabled={!!busy} onClick={() => run('Publishing to eBay…', () => onEbay(item))}>Publish to eBay</button>
      </details>
    </div>
  )
}
