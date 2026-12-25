import React, { useEffect, useState } from 'react'
import { ExternalLink, Store } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { LocationWeek } from '../org/StoreHours'
import { summarizeHours } from '../lib/storeHours'
import { saveOrganizationBranding, uploadOrganizationBrandingImage } from '../org/orgApi'
import './storefront.css'

const services = { trade_ins: 'Trade-ins', pickup: 'Pickup', dropoff: 'Drop-off', shipping: 'Shipping', layaway: 'Layaway', preorders: 'Pre-orders' }
const fields = { store_name: 'Store name', phone: 'Public phone', website: 'Website', description: 'About the store' }

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

function details(info) {
  return {
    ...Object.fromEntries(Object.keys(fields).map(key => [key, info[key] || ''])),
    public_profile: info.public_profile, inventory_public: info.inventory_public, services: info.services,
  }
}

export default function Storefront({ stores, session }) {
  const [selected, select] = useState('')
  const choices = stores?.filter(s => !s.demo && (!s.status || s.status === 'active'))
  const id = choices ? (choices.find(s => s.storeId === selected) || choices[0])?.storeId : session.storeId
  const [locked, setLocked] = useState(false)
  return <section className="sf-page">
    <header><h1><Store size={24}/> Storefront</h1>
      {choices?.length > 0 && <select aria-label="Store" value={id} disabled={locked} onChange={e => select(e.target.value)}>
        {choices.map(s => <option key={s.storeId} value={s.storeId}>{s.storeName}</option>)}
      </select>}
    </header>
    {id ? <Editor key={id} storeId={id} initialLocation={session.locationId} lock={setLocked} /> : <p>No active store available.</p>}
  </section>
}

function Editor({ storeId, initialLocation, lock }) {
  const [info, setInfo] = useState(null)
  const [draft, setDraft] = useState(null)
  const [branchId, selectBranch] = useState(initialLocation)
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [hoursDirty, setHoursDirty] = useState(false)
  const [images, setImages] = useState({})
  const dirty = !!draft && (JSON.stringify(draft) !== JSON.stringify(details(info)) || Object.keys(images).length > 0)
  useEffect(() => { lock(busy || dirty || hoursDirty); return () => lock(false) }, [busy, dirty, hoursDirty, lock])
  useEffect(() => {
    let current = true
    rpc('storefront_editor', { p_store_id: storeId }).then(data => {
      if (!current) return
      if (!data) throw new Error('Store owner or manager access required.')
      setInfo(data)
      setDraft(details(data))
    }).catch(e => { if (current) setProblem(e.message) })
    return () => { current = false }
  }, [storeId, reload])

  if (!draft) return problem ? <div role="alert">{problem} <button onClick={() => {setProblem(''); setReload(n => n + 1)}}>Retry</button></div> : <p>Loading storefront…</p>
  const branch = info.locations.find(b => b.location_id === branchId) || info.locations[0]
  const url = 'https://collectorshub.ca/#/store/' + storeId + (branch ? '/branch/' + branch.location_id : '')
  const edit = patch => { setDraft(old => ({ ...old, ...patch })); setNotice(''); setProblem('') }
  const picture = kind => images[kind]?.preview ?? info[kind + '_url']
  const preview = {
    backgroundImage: picture('banner') ? 'linear-gradient(transparent, #0c1526),url("' + picture('banner') + '")' : undefined
  }

  async function pick(kind, file) {
    if (!file) return
    setProblem(''); setNotice('')
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) return setProblem('Choose a JPEG, PNG or WebP image.')
    const reader = new FileReader()
    reader.onload = () => setImages(old => ({ ...old, [kind]: { file, preview: reader.result } }))
    reader.onerror = () => setProblem('Unable to read this image.')
    reader.readAsDataURL(file)
  }

  async function save(e) {
    e.preventDefault()
    if (busy) return
    setProblem(''); setNotice('')
    if (!draft.store_name.trim()) return setProblem('Enter a store name.')
    if (draft.website && !/^https?:\/\/\S+$/i.test(draft.website.trim())) return setProblem('Enter a website starting with https:// or http://.')
    if (info.org_id && Object.keys(images).length && !window.confirm('Apply the branding changes to every store in this organization?')) return
    setBusy(true)
    let savedDetails = false
    try {
      if (JSON.stringify(draft) !== JSON.stringify(details(info))) {
        const fresh = await rpc('save_storefront_details', { p_store_id: storeId, p_details: draft })
        setInfo(fresh); setDraft(details(fresh)); savedDetails = true
      }
      if (Object.keys(images).length) {
        const urls = {}
        for (const [kind, image] of Object.entries(images)) {
          if (!image.file) urls[kind] = ''
          else if (info.org_id) urls[kind] = await uploadOrganizationBrandingImage(info.org_id, image.file, kind)
          else {
            const bucket = supabase.storage.from('store-branding')
            const path = storeId + '/' + kind + '-' + crypto.randomUUID() + '.' + image.file.type.split('/')[1]
            const { error } = await bucket.upload(path, image.file, { contentType: image.file.type })
            if (error) throw error
            urls[kind] = bucket.getPublicUrl(path).data.publicUrl
          }
        }
        if (info.org_id) await saveOrganizationBranding(info.org_id, { logoUrl: urls.logo, bannerUrl: urls.banner })
        else await rpc('save_store_branding', { p_store_id: storeId, p_logo_url: urls.logo ?? null, p_banner_url: urls.banner ?? null })
        const fresh = await rpc('storefront_editor', { p_store_id: storeId })
        setInfo(fresh); setImages({})
      }
      setNotice('Storefront saved.')
    } catch (err) { setProblem((savedDetails ? 'Store details saved. Check branding before retrying. ' : '') + err.message) }
    finally { setBusy(false) }
  }

  return <div className="sf-layout">
    <form onSubmit={save}>
      <fieldset disabled={busy}>
        <article>
          <h2>Public details</h2>
          {Object.entries(fields).map(([key, label]) => <label key={key}>{label}
            {key === 'description' ? <textarea rows={3} value={draft[key]} onChange={e => edit({[key]:e.target.value})}/> :
              <input required={key === 'store_name'} type={key === 'website' ? 'url' : key === 'phone' ? 'tel' : 'text'} value={draft[key]} onChange={e => edit({[key]:e.target.value})}/>}
          </label>)}
        </article>
        <article><h2>Branding</h2>
          {info.org_id && <p>Logo and banner are shared by all stores in this organization.</p>}
          {info.can_brand ? ['logo','banner'].map(kind => <div key={kind} className="sf-assets">
            <label>{kind === 'logo' ? 'Logo' : 'Banner'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {pick(kind,e.target.files[0]); e.target.value=''}}/></label>
            {picture(kind) && <button type="button" onClick={() => {setImages(old => ({...old,[kind]:{preview:''}})); setNotice('')}}>Remove {kind}</button>}
          </div>) : <p>Only the owner can change branding.</p>}
        </article>
        <article><h2>Visibility</h2>
          {Object.entries({public_profile:'Show storefront on CollectorsHub.ca',inventory_public:'Show published inventory'}).map(([key,label]) =>
            <label key={key} className="sf-check"><input type="checkbox" checked={draft[key]} onChange={e => edit({[key]:e.target.checked})}/>{label}</label>)}
          <h2>Services</h2><p>Choose the services shown to customers. These settings do not configure checkout.</p>
          <div className="sf-choices">{Object.entries(services).map(([key,label]) =>
            <label className="sf-check" key={key}><input type="checkbox" checked={draft.services[key]} onChange={e => edit({services:{...draft.services,[key]:e.target.checked}})}/>{label}</label>)}</div>
        </article>
      </fieldset>
      <article className="sf-save">
        {problem && <div role="alert">{problem}</div>}
        <span role="status">{busy ? 'Saving…' : dirty ? 'Unsaved changes' : notice}</span>
        <button type="button" disabled={busy || !dirty} onClick={() => {setDraft(details(info)); setImages({}); setNotice(''); setProblem('')}}>Discard</button>
        <button className="sf-primary" disabled={busy || !dirty || hoursDirty}>Save storefront</button>
      </article>
    </form>
    <div>
      <article>
        <h2>{dirty ? 'Draft preview' : 'Storefront preview'}</h2>
        <div className="sf-preview">
          <div className="sf-banner" style={preview}>{picture('logo') && <img src={picture('logo')} alt="Store logo"/>}</div>
          <div className="sf-info">
            <strong>{draft.store_name}</strong>
            <p>{branch?.address}</p><p>{branch?.business_hours}</p><p>{draft.description}</p>
            <p>{[draft.phone || branch?.phone,draft.website].filter(Boolean).join(' · ')}</p>
            <div>{Object.entries(services).filter(([key]) => draft.services[key]).map(([key,label]) => <span key={key}>{label}</span>)}</div>
            <p>{!draft.public_profile ? 'Storefront hidden' : !draft.inventory_public ? 'Inventory hidden' : 'Published inventory visible'}</p>
          </div>
        </div>
        {info.public_profile ? <a href={url} target="_blank" rel="noreferrer">Open live storefront <ExternalLink size={15}/></a> : <p>The saved storefront is private.</p>}
        {dirty && <p>The live page shows saved changes only.</p>}
      </article>
      <article>
        <h2>Branch &amp; business hours</h2>
        {branch ? <>
          <select disabled={hoursDirty || busy} aria-label="Preview location" value={branch.location_id} onChange={e => selectBranch(e.target.value)}>
            {info.locations.map(b => <option key={b.location_id} value={b.location_id}>{b.location_name} · {b.address}</option>)}
          </select>
          {info.can_hours ? <>
            <p>{hoursDirty ? 'Save or discard the hours before switching branches or saving the storefront.' : 'Hours are saved separately and also used by scheduling.'}</p>
            <LocationWeek onDirty={setHoursDirty} key={branch.location_id} orgId={info.org_id} storeId={storeId} location={branch}
              onSaved={hours => setInfo(old => ({...old,locations:old.locations.map(b => b.location_id === branch.location_id ? {...b,opening_hours:hours,business_hours:summarizeHours(hours)} : b)}))}/>
          </> : <><p>{branch.business_hours || 'Hours not set'}</p><p>Only the owner can change opening hours.</p></>}
        </> : <p>Add a location to manage business hours.</p>}
      </article>
    </div>
  </div>
}
