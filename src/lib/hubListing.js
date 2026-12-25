const bucket = 'store-inventory-images'
const types = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

function identity(storeId, item) {
  const id = item.inventoryId || item.id
  if (!storeId || !id || item.storeId !== storeId) throw new Error('Sync this item with the active store first.')
  return id
}

export async function listingPhoto(db, storeId, item) {
  const id = identity(storeId, item)
  const { data, error } = await db.from('store_inventory_images').select('storage_path')
    .eq('store_id', storeId).eq('inventory_id', id).order('position').order('created_at').limit(1)
  if (error) throw error
  const path = data?.[0]?.storage_path
  if (!path) return ''
  return /^https?:\/\//.test(path) ? path : db.storage.from(bucket).getPublicUrl(path).data.publicUrl
}

export async function uploadListingPhoto(db, storeId, item, file) {
  const id = identity(storeId, item)
  const ext = types[file.type]
  if (!ext) throw new Error('Choose a JPEG, PNG or WebP photo.')
  const path = [storeId, id, crypto.randomUUID() + '.' + ext].join('/')
  const storage = db.storage.from(bucket)
  const { error } = await storage.upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw error
  const result = await db.from('store_inventory_images').insert({
    store_id: storeId, inventory_id: id, storage_path: path, position: 0,
  })
  if (result.error) {
    await storage.remove([path])
    throw result.error
  }
  return storage.getPublicUrl(path).data.publicUrl
}

// Use the same stock row and price/photo enforcement as the website.
// Never change the counter price, quantity or external marketplace state.
export async function saveHubListing(db, storeId, item, listed, price) {
  const id = identity(storeId, item)
  const change = { listed_for_sale: listed }
  if (listed) {
    if (!Number.isFinite(price) || price <= 0 || Number(price.toFixed(2)) !== price) {
      throw new Error('Enter a positive online price in dollars and cents.')
    }
    change.sell_price = price
  }
  let query = db.from('store_inventory').update(change).eq('store_id', storeId).eq('id', id)
  if (listed) query = query.eq('status', 'active')
  const { data, error } = await query.select('id, listed_for_sale, sell_price').single()
  if (error) throw error
  if (data?.id !== id || data.listed_for_sale !== listed || (listed && Number(data.sell_price) !== price)) {
    throw new Error('Listing change could not be verified. Sync inventory before retrying.')
  }
  return { listedForSale: listed, onlinePrice: data.sell_price == null ? null : Number(data.sell_price) }
}
