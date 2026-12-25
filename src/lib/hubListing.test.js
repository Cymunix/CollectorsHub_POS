import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listingPhoto, saveHubListing, uploadListingPhoto } from './hubListing.js'

const item = { id: 'copy', storeId: 'shop', inStorePrice: 16, ebayListingId: 'external' }
function mock(result) {
  const calls = []
  const db = { calls, storage: { from(bucket) {
    assert.equal(bucket, 'store-inventory-images')
    return {
      async upload(path) { calls.push(['upload', path]); return {} },
      async remove(paths) { calls.push(['remove', ...paths]) },
      getPublicUrl(path) { return { data: { publicUrl: 'photo/' + path } } },
    }
  } } }
  for (const op of ['from', 'update', 'eq', 'select', 'order', 'insert', 'limit', 'single']) {
    db[op] = (...args) => {
      calls.push([op, ...args])
      return ['insert', 'limit', 'single'].includes(op) ? result : db
    }
  }
  return db
}

test('publishes only the selected active store copy and online price', async () => {
  const db = mock({ data: { id: 'copy', listed_for_sale: true, sell_price: '12.50' } })
  assert.deepEqual(await saveHubListing(db, 'shop', item, true, 12.50), { listedForSale: true, onlinePrice: 12.5 })
  assert.deepEqual(db.calls, [
    ['from', 'store_inventory'], ['update', { listed_for_sale: true, sell_price: 12.5 }],
    ['eq', 'store_id', 'shop'], ['eq', 'id', 'copy'], ['eq', 'status', 'active'],
    ['select', 'id, listed_for_sale, sell_price'], ['single'],
  ])
})
test('unlisting leaves the saved price and unrelated fields untouched', async () => {
  const db = mock({ data: { id: 'copy', listed_for_sale: false, sell_price: 12.5 } })
  assert.deepEqual(await saveHubListing(db, 'shop', item, false), { listedForSale: false, onlinePrice: 12.5 })
  assert.deepEqual(db.calls[1], ['update', { listed_for_sale: false }])
})
test('blocks wrong stores and invalid prices before writing', async () => {
  const db = mock()
  await assert.rejects(saveHubListing(db, 'other', item, true, 10))
  for (const value of [0, -1, 0.001, NaN, Infinity]) await assert.rejects(saveHubListing(db, 'shop', item, true, value))
  assert.deepEqual(db.calls, [])
})
test('does not report success on denied, empty or inconsistent writes', async () => {
  for (const result of [{ error: new Error('Missing store photo') }, { data: null },
    { data: { id: 'copy', listed_for_sale: false, sell_price: 5 } },
    { data: { id: 'copy', listed_for_sale: true, sell_price: 7 } }]) {
    await assert.rejects(saveHubListing(mock(result), 'shop', item, true, 5))
  }
})
test('catalogue art alone never qualifies as a store photo', async () => {
  assert.equal(await listingPhoto(mock({ data: [] }), 'shop', { ...item, image: 'catalog.jpg' }), '')
  assert.equal(await listingPhoto(mock({ data: [{ storage_path: 'a.jpg' }] }), 'shop', item), 'photo/a.jpg')
})
test('photo upload uses store and copy path and removes orphan if linking fails', async () => {
  const db = mock({ error: new Error('Denied') })
  await assert.rejects(uploadListingPhoto(db, 'shop', item, { type: 'image/jpeg' }), /Denied/)
  const path = db.calls[0][1]
  assert.match(path, /^shop\/copy\/.+\.jpg$/)
  assert.deepEqual(db.calls[2], ['insert', { store_id: 'shop', inventory_id: 'copy', storage_path: path, position: 0 }])
  assert.deepEqual(db.calls.at(-1), ['remove', path])
})
