// @vitest-environment happy-dom
// Bilder: in der Datei bleibt der relative Pfad, angezeigt wird die aufgelöste vault://-Adresse.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'

// saveImage resolves only when the test says so, one pending promise per call
const pending: ((src: string) => void)[] = []
const api = { saveImage: vi.fn(() => new Promise<string>((r) => pending.push(r))) }
;(window as any).api = api
const { createExtensions } = await import('../src/renderer/src/editor/extensions')
const { createNoteEditor, insertImageFiles } = await import('../src/renderer/src/editor/note-editor')
const { commandById } = await import('../src/renderer/src/commands')

describe('Bilder', () => {
  it('zeigt aufgelöste URL, speichert relativen Pfad', () => {
    const el = document.createElement('div')
    const editor = new Editor({
      element: el,
      extensions: createExtensions({ resolveImage: (s) => 'vault://local/Ordner/' + s })
    })
    editor.commands.setContent('![x](_assets/a.png)', { contentType: 'markdown' })
    expect(el.querySelector('img:not(.ProseMirror-separator)')?.getAttribute('src')).toBe('vault://local/Ordner/_assets/a.png')
    expect(editor.getMarkdown().trim()).toBe('![x](_assets/a.png)')
    editor.destroy()
  })
})

describe('Bild über den Slash-Befehl', () => {
  let e: Editor
  const file = (name = 'a.png') => new File([new Uint8Array([1])], name, { type: 'image/png' })
  /** Waits until saveImage was called n times in total, then resolves the oldest pending call */
  const resolve = async (src: string, calls = 1) => {
    await vi.waitFor(() => expect(api.saveImage).toHaveBeenCalledTimes(calls))
    pending.shift()!(src)
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))

  beforeEach(() => {
    api.saveImage.mockClear()
    pending.length = 0
    e = createNoteEditor(document.body.appendChild(document.createElement('div')), 'Text /bi', { getPath: () => 'N.md', onChange() {} })
  })
  afterEach(() => e.destroy())

  it('the first image replaces /query after the save', async () => {
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    await resolve('_assets/a.png')
    await flush()
    expect(e.getMarkdown()).toBe('Text ![](_assets/a.png)')
  })

  it('one undo brings /query back', async () => {
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    await resolve('_assets/a.png')
    await flush()
    e.commands.undo()
    expect(e.getMarkdown()).toBe('Text /bi')
  })

  it('typing before the range during the save: range is mapped', async () => {
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    e.commands.insertContentAt(1, 'Mehr ')
    await resolve('_assets/a.png')
    await flush()
    expect(e.getMarkdown()).toBe('Mehr Text ![](_assets/a.png)')
  })

  it('range text changed during the save: image at the selection, /query stays', async () => {
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    e.commands.insertContentAt({ from: 8, to: 9 }, 'x')
    e.commands.setTextSelection(1)
    await resolve('_assets/a.png')
    await flush()
    expect(e.getMarkdown()).toBe('![](_assets/a.png)Text /bx')
  })

  it('range deleted during the save (reload): image at the selection, nothing replaced', async () => {
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    e.commands.setContent('Neu /bi', { contentType: 'markdown' })
    e.commands.setTextSelection(1)
    await resolve('_assets/a.png')
    await flush()
    expect(e.getMarkdown()).toBe('![](_assets/a.png)Neu /bi')
  })

  it('two images: second follows at the selection', async () => {
    insertImageFiles(e, [file('a.png'), file('b.png')], { from: 6, to: 9 })
    await resolve('_assets/a.png', 1)
    await resolve('_assets/b.png', 2)
    await flush()
    expect(e.getMarkdown()).toBe('Text ![](_assets/a.png)![](_assets/b.png)')
  })

  it('first save fails: the next image that saves replaces /query', async () => {
    api.saveImage.mockImplementationOnce(() => Promise.reject(new Error('voll')))
    insertImageFiles(e, [file('a.png'), file('b.png')], { from: 6, to: 9 })
    await resolve('_assets/b.png', 2)
    await flush()
    expect(e.getMarkdown()).toBe('Text ![](_assets/b.png)')
    document.querySelectorAll('.toast-wrap').forEach((t) => t.remove())
  })

  it('the transaction listener is removed when the batch ends', async () => {
    const off = vi.spyOn(e, 'off')
    insertImageFiles(e, [file()], { from: 6, to: 9 })
    await resolve('_assets/a.png')
    await flush()
    expect(off).toHaveBeenCalledWith('transaction', expect.any(Function))
  })

  describe('insert.image with a range (file dialog)', () => {
    /** Runs the command; returns the file input it clicked */
    const run = () => {
      let input: HTMLInputElement | undefined
      const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
        input = this
      })
      commandById('insert.image').edit!(e, { editLink: () => {} }, { from: 6, to: 9 })
      click.mockRestore()
      return input!
    }
    const choose = (input: HTMLInputElement) => {
      Object.defineProperty(input, 'files', { value: [file()] })
      input.onchange!(new Event('change'))
    }

    it('chosen file replaces /query', async () => {
      choose(run())
      await resolve('_assets/a.png')
      await flush()
      expect(e.getMarkdown()).toBe('Text ![](_assets/a.png)')
    })

    it('/query changed while the dialog was open: image at the selection, /query stays', async () => {
      const input = run()
      e.commands.insertContentAt({ from: 8, to: 9 }, 'x')
      e.commands.setTextSelection(1)
      choose(input)
      await resolve('_assets/a.png')
      await flush()
      expect(e.getMarkdown()).toBe('![](_assets/a.png)Text /bx')
    })

    it('dialog cancelled: /query stays as typed', () => {
      run()
      expect(api.saveImage).not.toHaveBeenCalled()
      expect(e.getMarkdown()).toBe('Text /bi')
    })
  })

  it('without a range: inserted at the selection as before', async () => {
    e.commands.setTextSelection(1)
    insertImageFiles(e, [file()])
    await resolve('_assets/a.png')
    await flush()
    expect(e.getMarkdown()).toBe('![](_assets/a.png)Text /bi')
  })
})
