import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pickupAlerts} from './pickupAlerts.js'
test('silent baseline, new IDs even at equal counts, grouped chime, no repeats',()=>{
  let count = 0
  const check = pickupAlerts(()=>count++)
  const order = id => ({id,status:'requested'})
  check([order(1)])
  check([order(1),{id:2,status:'ready'}])
  assert.equal(count,0)
  check([order(3)])
  assert.equal(count,1)
  check([order(3),order(4),order(5)])
  check([order(5),order(3),order(4)])
  check([])
  assert.equal(count,2)
})

test('new extension on a ready order rings only once per request',()=>{
  let count=0
  const check=pickupAlerts(()=>count++)
  const ready={id:'one',status:'ready',extension_count:0}
  const request={...ready,extension_request:{state:'pending'}}
  check([ready])
  check([request])
  check([request])
  assert.equal(count,1)
  check([{...request,extension_count:1}])
  assert.equal(count,2)
})

test('cancellations use a distinct chime once per batch, including orders missed between polls',()=>{
  const sounds=[]
  const poll=pickupAlerts(kind=>sounds.push(kind))
  const cancelled={id:'a',status:'cancelled',shelf_needed_at:'2026-01-01'}
  poll([{id:'b',status:'ready'},cancelled])
  poll([cancelled,{id:'z',status:'declined'},{id:'x',status:'expired'}])
  assert.deepEqual(sounds,[])
  poll([cancelled,{...cancelled,id:'b'},{...cancelled,id:'c'}])
  poll([{...cancelled,id:'c'},{...cancelled,id:'b',shelf_checked_at:'done'}])
  assert.deepEqual(sounds,['shelf'])
})
