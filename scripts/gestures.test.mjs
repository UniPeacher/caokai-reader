import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/reader/gestures.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } })
const { attachGestures } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)

class ElementStub extends EventTarget {
  contains(other) { return other === this || other?.parent === this }
}
globalThis.Element = ElementStub
globalThis.HTMLElement = ElementStub
globalThis.window = Object.assign(new EventTarget(), { setTimeout })

function pointer(target, type, id, x = 10, y = 10, dispatcher = target) {
  const event = new Event(type)
  Object.defineProperty(event, 'target', { value: target })
  Object.assign(event, { pointerId: id, pointerType: 'mouse', button: 0, isPrimary: true, clientX: x, clientY: y })
  dispatcher.dispatchEvent(event)
}

test('releasing outside the paragraph does not leave the next tap stuck', () => {
  const el = new ElementStub()
  const outside = new ElementStub()
  let taps = 0
  const detach = attachGestures(el, { onTap: () => taps++, onLongPress() {} })
  pointer(el, 'pointerdown', 1)
  pointer(outside, 'pointerup', 1, 10, 10, window)
  assert.equal(taps, 0)
  pointer(el, 'pointerdown', 2)
  pointer(el, 'pointerup', 2, 10, 10, window)
  assert.equal(taps, 1)
  detach()
})

test('scrolling cancels a tap, and a window blur releases the active pointer', () => {
  const el = new ElementStub()
  let taps = 0
  const detach = attachGestures(el, { onTap: () => taps++, onLongPress() {} })
  pointer(el, 'pointerdown', 3)
  pointer(el, 'pointermove', 3, 50, 10, window)
  pointer(el, 'pointerup', 3, 50, 10, window)
  assert.equal(taps, 0)
  pointer(el, 'pointerdown', 4)
  window.dispatchEvent(new Event('blur'))
  pointer(el, 'pointerdown', 5)
  pointer(el, 'pointerup', 5, 10, 10, window)
  assert.equal(taps, 1)
  detach()
})

test('a long press opens once and never also activates paragraph comparison', async () => {
  const el = new ElementStub()
  let taps = 0
  let longPresses = 0
  const detach = attachGestures(el, { onTap: () => taps++, onLongPress: () => longPresses++ })
  pointer(el, 'pointerdown', 6)
  await new Promise((resolve) => setTimeout(resolve, 500))
  pointer(el, 'pointerup', 6, 10, 10, window)
  assert.equal(longPresses, 1)
  assert.equal(taps, 0)
  detach()
})

test('detaching a reader cancels pending long-press work', async () => {
  const el = new ElementStub()
  let calls = 0
  const detach = attachGestures(el, { onTap: () => calls++, onLongPress: () => calls++ })
  pointer(el, 'pointerdown', 7)
  detach()
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(calls, 0)
})
