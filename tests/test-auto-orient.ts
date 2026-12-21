import * as fs from 'node:fs'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import {
  applyRotateZ180,
  autoOrientToZUp,
  centerToOrigin,
  computeBounds,
  computeVolumeAndCentroid,
} from '../src/lib/geometry.js'

const buffer = fs.readFileSync(new URL('./test-kayak.stl', import.meta.url))
const loader = new STLLoader()
const geometry = loader.parse(buffer.buffer as ArrayBuffer)
const positions = geometry.getAttribute('position').array as Float32Array

function printReport(label: string, p: Float32Array): void {
  const b = computeBounds(p)
  console.log(
    `Bounds: ${b.size.x.toFixed(1)} x ${b.size.y.toFixed(1)} x ${b.size.z.toFixed(1)} mm` +
      ` (X ${b.min.x.toFixed(1)} .. ${b.max.x.toFixed(1)})`,
  )
  console.log(`${label} volume centroid X: ${computeVolumeAndCentroid(p).centroid.x.toFixed(1)}`)
}

console.log('=== ORIGINAL STL ===')
printReport('Original', positions)

console.log('\n=== AUTO ORIENT ===')
const oriented = new Float32Array(positions)
const note1 = autoOrientToZUp(oriented)
centerToOrigin(oriented)
console.log(`Note: ${note1}`)
printReport('Oriented', oriented)
console.log('+X is the bow by definition. Auto-orient maps the axes and puts the deck up;')
console.log('it never guesses bow from volume centroid and never swaps the ends.')

console.log('\n=== EXPLICIT 180° SWAP, THEN AUTO ORIENT ===')
const swapped = new Float32Array(oriented)
applyRotateZ180(swapped)
centerToOrigin(swapped)
printReport('Swapped', swapped)
const note2 = autoOrientToZUp(swapped)
console.log(`Re-orient note: ${note2}`)
printReport('Re-oriented', swapped)
console.log('The swap put the fuller end on the other side, and auto-orient leaves it there:')
console.log('the end the mesh puts at +X is still the end the app reports as the bow.')
