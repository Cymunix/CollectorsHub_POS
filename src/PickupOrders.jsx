import React, {useState,useRef,useEffect,useCallback} from 'react'
import {supabase} from './lib/supabaseClient'
import './pickups.css'
import {pickupAlerts,ringPickup,needsShelfCheck} from './lib/pickupAlerts'

const lines = order => order.lines || [order]
const subtotalOf = order => Number(order.order_subtotal ?? (order.units*order.unit_price).toFixed(2))
const pending = o => o.extension_request?.state==='pending'
const active = o => ['requested','ready','collecting'].includes(o.status)
const money = n => '$'+Number(n).toFixed(2)
export function usePickupQueue(session) {
  const locationId = session?.locationId
  const [result,setResult] = useState({})
  const seq = useRef(0)
  const notify = React.useMemo(()=>pickupAlerts(ringPickup),[locationId,session?.employeeId,session?.userId,session?.storeId])
  const refresh = useCallback(async()=>{
    if (!locationId) return
    const id = ++seq.current
    let {data,error} = await supabase.rpc('pickup_queue_v2',{p_location_id:locationId})
    if (error?.code==='PGRST202') ({data,error}=await supabase.rpc('pickup_queue',{p_location_id:locationId}))
    if (seq.current !== id) return
    if (!error && data?.orders) notify(data.orders)
    setResult({session,data,error})
  },[session,locationId,notify])
  useEffect(()=>{
    if (!locationId) { setResult({}); return }
    refresh()
    const timer = setInterval(refresh,20000)
    return ()=>{clearInterval(timer);seq.current++}
  },[refresh,locationId])
  const {data,error} = result.session===session ? result : {}
  const shelf = (data?.orders || []).filter(needsShelfCheck)
    .sort((a,b)=>Date.parse(b.shelf_needed_at)-Date.parse(a.shelf_needed_at))
  return {locationId,refresh,data,error,shelf,count:data?.orders.filter(active).length}
}

export function ShelfAlert({queue,open,hidden}) {
  const [dismissed,setDismissed] = useState([])
  const unseen = queue.shelf.filter(o=>!dismissed.includes(o.id))
  if (!unseen.length || hidden) return null
  const dismiss = ()=>setDismissed(queue.shelf.map(o=>o.id))
  return <aside role="status" className="stock-toast shelf-toast">
    <strong>{unseen.length===1?'Customer cancelled a pickup':unseen.length+' customer cancellations'}</strong>
    <span>{unseen[0].code} · {unseen[0].branch_name}</span>
    <span>Return any items set aside to the shelf. Stock is already available for sale.</span>
    <span className="stock-toast-actions">
      <button type="button" onClick={dismiss}>Dismiss alert</button>
      <button type="button" onClick={()=>{
        const panel=document.querySelector('.shelf-checks')
        if (panel) {
          panel.scrollIntoView({block:'start'})
          dismiss()
        } else open()
      }}>Review pickups</button>
    </span>
  </aside>
}

function Tender({order:o,run,busy,checkout,roundCash,location,canPay}) {
  const [method,setMethod] = useState('cash')
  const [input,setInput] = useState('')
  const cash = method==='cash'
  const subtotal = subtotalOf(o)
  const tax = Number(o.tax)
  const total = +(subtotal+tax).toFixed(2)
  const due = cash ? roundCash(total) : total
  const changeDue = cash ? +(Number(input)-due).toFixed(2) : 0
  async function pay(e) {
    e.preventDefault()
    if (!canPay || !input.trim() || changeDue<0 || !window.confirm('Confirm '+money(due)+' received by '+method+' for '+o.code+'?')) return
    await run(async()=>{
      const sale = await checkout({
        pickupId:o.id,type:'sale',customer:{guest:true,name:'Guest'},status:'complete',
        items:lines(o).map(line=>({id:line.inventory_id,inventoryId:line.inventory_id,catalogItemId:line.catalog_item_id,name:line.item_name,
          sku:line.sku,condition:line.item_condition,grade:line.grade,certificationNumber:line.cert_number,direction:'outgoing',
          quantity:line.units,unitPrice:Number(line.unit_price),discountTotal:0,total:+(line.units*line.unit_price).toFixed(2)})),
        subtotal,discounts:0,itemDiscounts:0,tax,total,netDue:total,taxLabel: [location.tax_label_1,location.tax_label_2].filter(Boolean).join(' + ') || 'Tax',
        taxRate:Number(location.tax_rate_1||0)+Number(location.tax_rate_2||0),
        payments:[{method,amount:total,tendered:cash?Number(input):total,changeDue,cashRounding:+(due-total).toFixed(2),
          reference:cash?null:input.trim(),status:cash?'received':'approved'}],notes:'Pickup '+o.code
      })
      return 'Recorded '+sale.number+' · Change '+money(changeDue)+' · Receipt available in Transactions'
    },true)
  }
  return <form onSubmit={pay}>
    <strong>Tax {money(tax)} · Due {money(due)}</strong>
    <select disabled={busy} value={method} onChange={e=>{setInput('');setMethod(e.target.value)}}>
      <option value="cash">Cash</option><option value="card">External card terminal</option>
    </select>
    <label>{cash?'Cash received':'Approved terminal reference (never enter card details)'} <input
      type={cash?'number':'text'} required step=".01" min={cash?due:undefined} value={input} disabled={busy}
      onChange={e=>setInput(e.target.value)}/></label>
    {cash && <span>Change {money(Math.max(0,changeDue))}</span>}
    <button disabled={busy || !canPay || !input.trim() || changeDue<0}>{cash?'Record cash payment':'Record approved payment'}</button>
  </form>
}

const formatDeadline = value => new Date(value).toLocaleString('en-CA',{
  year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'
})

function ExtendPickup({order,busy,extend}) {
  const [open,setOpen] = useState(false)
  const [hours,setHours] = useState(24)
  if (!['requested','ready'].includes(order.status) || order.extension_count==null || Date.parse(order.expires_at)<=Date.now()) return null
  if (!open) return <button disabled={busy} onClick={()=>setOpen(true)}>Extend pickup</button>
  const next = Date.parse(order.expires_at) + hours*3600000
  return <form className="extension-form" onSubmit={e=>{
    e.preventDefault()
    if (!busy) extend(order,hours)
  }}>
    <label>Extra time from current deadline <select disabled={busy} value={hours} onChange={e=>setHours(Number(e.target.value))}>
      {[24,48,72].map(n=><option value={n} key={n}>+{n} hours</option>)}
    </select></label>
    <strong aria-live="polite">New deadline · {formatDeadline(next)}</strong>
    <span>Stock stays held. The customer will receive an email with the new deadline.</span>
    <button disabled={busy}>Confirm extension</button>
    <button type="button" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button>
  </form>
}

function MissingItem({order,line,busy,remove}) {
  const [editing,setEditing] = useState(false)
  const [qty,setQty] = useState('1')
  const max = line.units - (lines(order).length===1 ? 1 : 0)
  if (max<1) return null
  if (!editing) return <button disabled={busy} onClick={()=>setEditing(true)}>Remove missing item</button>
  const valid = Number.isInteger(+qty) && +qty>=1 && +qty<=max
  return <form className="missing-form" onSubmit={e=>{
    e.preventDefault()
    if (valid && !busy) remove(order,line,+qty)
  }}>
    <label>Missing units <input required disabled={busy} type="number" min={1} max={max} value={qty} onChange={e=>setQty(e.target.value)}/></label>
    {valid && <strong>New subtotal {money(subtotalOf(order)-line.unit_price*qty)} before tax</strong>}
    <span>Notify the customer and keep missing stock off sale. The pickup deadline stays the same.</span>
    <button disabled={busy || !valid}>Confirm removal</button>
    <button type="button" disabled={busy} onClick={()=>setEditing(false)}>Keep item</button>
  </form>
}

export default function PickupOrders({queue,location,registerOpen,checkout,roundCash}) {
  const {locationId,data,error,refresh} = queue
  const [search,setSearch] = useState('')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const canPay = registerOpen && location?.id===locationId
  async function run(action,payment=false) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const result = await action()
      setMessage(typeof result === 'string' ? result : '')
    }
    catch(e) {setMessage((payment?'Payment unconfirmed. Check Transactions and terminal before retrying. Do not charge again. ':'')+e.message)}
    finally {await refresh();setBusy(false)}
  }
  async function rpc(name,args) {
    const {data:result,error} = await supabase.rpc(name,{p_location_id:locationId,...args})
    if (error) throw error
    return result
  }
  function review(order,approve) {
    const request=order.extension_request
    const prompt=approve
      ? 'Approve '+request.hours+' extra hours for '+order.code+' until '+formatDeadline(request.proposed)+'?'
      : 'Decline extra time for '+order.code+'? The reservation stays active until '+formatDeadline(order.expires_at)+'.'
    if (!window.confirm(prompt)) return
    run(async()=>{
      const expiry=await rpc('review_pickup_extension',{p_id:order.id,p_revision:order.extension_count,p_approve:approve})
      return order.code+(approve?' · Extension approved':' · Extension declined')+' · Pickup deadline '+formatDeadline(expiry)
    })
  }
  function extend(order,hours) {
    run(async()=>{
      const deadline=await rpc('extend_store_pickup',{p_id:order.id,p_expected_deadline:order.expires_at,p_hours:hours})
      return 'Pickup '+order.code+' extended to '+formatDeadline(deadline)
    })
  }
  function finishCheck(order) {
    if (!window.confirm('Confirm that all items set aside for '+order.code+' are back on the shelf, or that none were pulled.')) return
    run(async()=>{
      await rpc('complete_pickup_shelf_check',{p_id:order.id})
      return 'Shelf check complete · '+order.code
    })
  }
  function remove(order,line,units) {
    run(async()=>{
      await rpc('remove_missing_pickup_item',{p_id:order.id,p_inventory_id:line.inventory_id,p_units:units,p_revision:order.removed_lines.length})
      return 'Removed '+units+' × '+line.item_name+' from '+order.code+'. Check Missing stock for follow-up.'
    })
  }
  function resolve(entry,resolution) {
    const label=entry.line.units+' × '+entry.line.item_name
    if (!window.confirm(resolution==='found' ? 'Return '+label+' to available stock?' : 'Write off '+label+' from branch inventory as lost?')) return
    run(async()=>{
      await rpc('resolve_missing_pickup',{p_id:entry.id,p_resolution:resolution})
      return 'Stock updated for '+label+'. Sync inventory to refresh the local count.'
    })
  }
  function change(o,action) {
    if (action==='decline' && !window.confirm('Decline '+o.code+' and release stock?')) return
    if (action==='reopen' && !window.confirm('Confirm no payment was taken before returning to Ready.')) return
    run(()=>rpc('change_pickup',{p_id:o.id,p_action:action}))
  }
  const orders = (data?.orders||[]).filter(o=>!needsShelfCheck(o)).filter(o=>[o.code,o.pickup_name,...lines(o).flatMap(l=>[l.item_name,l.sku,l.cert_number])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>Number(pending(b))-Number(pending(a)) || Number(active(b))-Number(active(a)))
  return <section className="pos-pickups">
    <h1>Pickups · {location?.location_name}</h1>
    <div><strong>{queue.count || 0} outstanding</strong>
      {data?.orders.some(pending) && <button onClick={()=>setSearch('')}>Extension requests · {data.orders.filter(pending).length}</button>}
      <input placeholder="Code, name, item or SKU" value={search} onChange={e=>setSearch(e.target.value)}/>
      <button disabled={busy} onClick={refresh}>Refresh</button>
      <button onClick={ringPickup}>Test sound</button>
      {data?.manager && location?.id===locationId && <button disabled={busy} onClick={()=>run(()=>rpc('pickup_queue',{p_enable:!data.enabled}))}>
        {data.enabled?'Pause new reservations':'Enable reservations here'}</button>}</div>
    {data?.manager && typeof data.multi==='boolean' && location?.id===locationId && <div>
      <button disabled={busy} onClick={()=>{
        if (!data.multi && !window.confirm('Have all registers at this branch been updated for multi-item pickups?')) return
        run(()=>rpc('pickup_queue_v2',{p_multi:!data.multi}))
      }}>{data.multi?'Switch to single-item only':'Enable multi-item pickups'}</button>
      <span>{data.multi?'Multi-item baskets enabled':'One listing per reservation'}</span>
    </div>}
    {data && <p>{data.live?'Accepting 48-hour reservations.':data.enabled?'Inactive. Check Storefront visibility and pickup service.':'New reservations paused.'} Showing open orders and the last day of activity.</p>}
    {!canPay && <p>Open the register and load branch details before taking payment.</p>}
    {message && <p role="status">{message}</p>}
    {!!data?.missing?.length && <details className="missing-stock">
      <summary>Missing stock · {data.missing.length} unresolved</summary>
      <p>These units are unavailable for sale. A manager can return them to stock or record a loss. Neither action changes the customer’s order.</p>
      {data.missing.map(entry=><div key={entry.id}>
        <strong>{entry.code} · {entry.line.units} × {entry.line.item_name}</strong>
        <span>{[entry.line.sku,entry.line.item_condition,entry.line.grading_company,entry.line.grade,entry.line.cert_number].filter(Boolean).join(' · ')}</span>
        {data.manager && <>
          <button disabled={busy} onClick={()=>resolve(entry,'found')}>Found · Return to stock</button>
          <button disabled={busy} onClick={()=>resolve(entry,'lost')}>Confirm loss</button>
        </>}
      </div>)}
    </details>}
    {queue.shelf.length>0 && <section className="shelf-checks" aria-label="Cancelled reservations">
      <h2 role="status">Customer cancellations · {queue.shelf.length} to check</h2>
      <p>Return any items set aside to the shelf. The system already released the stock. Check each reservation even if nothing was pulled.</p>
      {queue.shelf.map(o=><article key={o.id}>
        <strong>{o.code} · {o.pickup_name} · Cancelled {formatDeadline(o.shelf_needed_at)}</strong>
        {lines(o).map(line=><div key={line.inventory_id || o.id}>
          <strong>{line.units} × {line.item_name}</strong>
          <span>{[line.sku,line.item_condition,line.grading_company,line.grade,line.cert_number].filter(Boolean).join(' · ')}</span>
        </div>)}
        <button disabled={busy} onClick={()=>finishCheck(o)}>Mark shelf check complete</button>
      </article>)}
    </section>}
    {error ? <p role="alert">Queue unavailable. Check your connection and refresh.</p> : !data ? <p>Loading…</p> : !orders.length && !queue.shelf.length && <p>No matching pickups.</p>}
    {orders.map(o=><article key={o.id}>
      <div><strong>{o.code} · {o.pickup_name}</strong><b>{o.status.toUpperCase()} {o.sale_number}</b></div>
      {o.shelf_checked_at && <p>Shelf checked · {formatDeadline(o.shelf_checked_at)}</p>}
      <h3>{money(subtotalOf(o))} before tax · {lines(o).length} {lines(o).length===1?'listing':'listings'}</h3>
      {lines(o).map(l=><div key={l.inventory_id || o.id}>
        <strong>{l.units} × {l.item_name} · {money(l.unit_price*l.units)}</strong>
        <span>{[l.sku,l.item_condition,l.grading_company,l.grade,l.cert_number].filter(Boolean).join(' · ')}</span>
        {Array.isArray(o.removed_lines) && ['requested','ready'].includes(o.status) &&
          <MissingItem key={o.removed_lines.length} order={o} line={l} busy={busy} remove={remove}/>}
      </div>)}
      {o.removed_lines?.map((l,i)=><p key={i}>Removed · {l.units} × {l.item_name} · No charge</p>)}
      {active(o) && <p>{o.branch_name} · Pickup deadline {formatDeadline(o.expires_at)}{o.extension_count>0 && ' · Extended '+o.extension_count+'×'}</p>}
      {pending(o) ? <div className="extension-form">
        <strong>Customer requested +{o.extension_request.hours} hours</strong>
        <span>Proposed deadline · {formatDeadline(o.extension_request.proposed)}</span>
        <button disabled={busy} onClick={()=>review(o,true)}>Approve extension</button>
        <button disabled={busy} onClick={()=>review(o,false)}>Decline extension</button>
      </div> : <>
        {o.extension_request?.state==='declined' && <p>Extension declined · Original deadline still applies.</p>}
        <ExtendPickup key={o.expires_at} order={o} busy={busy} extend={extend}/>
      </>}
      {o.status==='requested' && <button disabled={busy} onClick={()=>change(o,'ready')}>Mark ready</button>}
      {o.status==='ready' && <button disabled={!canPay || busy} onClick={()=>change(o,'collect')}>Start checkout</button>}
      {['requested','ready'].includes(o.status) && <button disabled={busy} onClick={()=>change(o,'decline')}>Decline entire reservation</button>}
      {o.status==='collecting' && <>
        <p>{o.mine?'Verify pickup code and name before payment.':'Another staff member started payment.'} Expiry paused until checkout finishes or you return this order to Ready.</p>
        {o.mine && <Tender key={o.tax} {...{checkout,roundCash,location,run,busy,canPay}} order={o}/>}
        {(o.mine || data.manager) && <button disabled={busy} onClick={()=>change(o,'reopen')}>Return to Ready</button>}
      </>}
    </article>)}
  </section>
}
