import { useEffect, useRef, useState } from 'react'
import { maxFiles, maxFileBytes, maxTotalBytes, sizeError, invalidFile, type Upload } from '../engine/media'
import { audioForModel, startRecording } from './voice'

export type DraftFile = { file: File; id: string; transcribed?: boolean }

// Files stay in the tab until Send or a separate explicit Transcribe action.
export function base64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error(invalidFile))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
}

export function useAttachments() {
  const [items, change] = useState<DraftFile[]>([])
  const [share, setShare] = useState(true)
  const [error, fail] = useState('')
  const [busy, preparing] = useState(false)
  const [recording, setRecording] = useState<number>()
  const [seconds, elapsed] = useState(0)
  const [transcribing, transcribe] = useState<DraftFile>()
  const recorder = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null)
  const generation = useRef(0)
  const lock = useRef(false)
  const full = items.length >= maxFiles
  function cancel() {
    generation.current++
    recorder.current?.cancel()
    recorder.current = null
    lock.current = false
    setRecording(undefined)
    elapsed(0)
  }
  useEffect(
    () => () => {
      generation.current++
      recorder.current?.cancel()
    },
    [],
  )
  useEffect(() => {
    if (!recording) return
    const tick = window.setInterval(() => elapsed(Math.floor((Date.now() - recording) / 1000)), 250)
    return () => clearInterval(tick)
  }, [recording])
  function append(files: File[]) {
    const all = items.concat(files.map((file) => ({ id: crypto.randomUUID(), file })))
    if (all.length > maxFiles || all.reduce((n, a) => n + a.file.size, 0) > maxTotalBytes)
      return fail(sizeError)
    change(all)
  }
  async function add(files: File[]) {
    if (!files.length || lock.current) return
    fail('')
    if (files.some((f) => !f.size || !f.name.trim() || f.name.length > 240)) return fail(invalidFile)
    if (files.length + items.length > maxFiles || files.some((f) => f.size > maxFileBytes))
      return fail(sizeError)
    lock.current = true
    preparing(true)
    try {
      const prepared: File[] = []
      for (const file of files) {
        const isAudio =
          file.type.startsWith('audio/') || /\.(wav|webm|m4a|mp3|aac|flac|oga|ogg)$/i.test(file.name)
        prepared.push(isAudio ? await audioForModel(file) : file)
      }
      append(prepared)
    } catch {
      fail('Use audio up to 90 seconds long.')
    } finally {
      lock.current = false
      preparing(false)
    }
  }
  async function record() {
    if (full || lock.current) return
    lock.current = true
    fail('')
    setRecording(0)
    const session = ++generation.current
    try {
      const active = await startRecording(
        (file) => {
          if (session !== generation.current) return
          cancel()
          append([file])
        },
        () => {
          if (session !== generation.current) return
          cancel()
          fail('Recording failed. Please try again.')
        },
      )
      if (session !== generation.current) {
        active.cancel()
        return
      }
      recorder.current = active
      setRecording(Date.now())
    } catch {
      if (session !== generation.current) return
      cancel()
      fail('Allow microphone access to record a voice note.')
    }
  }
  function stop() {
    recorder.current?.stop()
  }
  function remove(id: string) {
    change((list) => list.filter((item) => item.id !== id))
    fail('')
  }
  function clear() {
    change([])
    fail('')
    setShare(true)
  }
  function markTranscribed(id: string) {
    change((list) => list.map((item) => (item.id === id ? { ...item, transcribed: true } : item)))
  }
  async function encode(): Promise<Upload[]> {
    return Promise.all(
      items.map(async (item) => ({
        name: item.file.name,
        data: await base64(item.file),
        share: share && !item.transcribed,
      })),
    )
  }
  return {
    items,
    busy,
    full,
    error,
    fail,
    share,
    setShare,
    add,
    remove,
    record,
    stop,
    cancel,
    recording,
    seconds,
    transcribing,
    transcribe,
    markTranscribed,
    clear,
    encode,
  }
}
export type Attachments = ReturnType<typeof useAttachments>
