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
