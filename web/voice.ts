import { maxVoiceSeconds as maxSeconds } from '../engine/media.ts'
const sampleRate = 16_000
const maxFrames = maxSeconds * sampleRate
const headerSize = 44

// The same canonical PCM format is used by playback and audio-capable providers.
function wavHeader(frames: number) {
  const header = new DataView(new ArrayBuffer(headerSize))
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i))
  }
  tag(0, 'RIFF')
  header.setUint32(4, 36 + frames * 2, true)
  tag(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true) // Linear PCM
  header.setUint16(22, 1, true) // Mono
  header.setUint32(24, sampleRate, true)
  header.setUint32(28, sampleRate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  tag(36, 'data')
  header.setUint32(40, frames * 2, true)
  return new Uint8Array(header.buffer)
}

async function convert(source: Blob, name: string, recorded: boolean) {
  // Decoding resamples to the context's rate without opening an audio output device.
  const context = new OfflineAudioContext(1, 1, sampleRate)
  const decoded = await context.decodeAudioData(await source.arrayBuffer())
  // Mic encoders may add a few frames of padding at the automatic stop boundary.
  if (!decoded.length || (!recorded && decoded.length > maxFrames)) throw Error('Invalid audio duration')
  const frames = Math.min(maxFrames, decoded.length)
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
  const pcm = new DataView(new ArrayBuffer(frames * 2))
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i]
    const value = Math.max(-1, Math.min(1, sum / channels.length))
    pcm.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
  }
  return new File([wavHeader(frames), pcm], name, { type: 'audio/wav' })
}

export async function audioForModel(file: File): Promise<File> {
  const name = (file.name.replace(/\.[^.]*$/, '') || 'audio') + '.wav'
  const frames = (file.size - headerSize) / 2
  if (frames > 0 && Number.isInteger(frames)) {
    const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer())
    const expected = wavHeader(frames)
    if (header.every((byte, i) => byte === expected[i])) {
      if (frames > maxFrames) throw Error('Invalid audio duration')
      if (file.type === 'audio/wav' && /\.wav$/i.test(file.name)) return file
      return new File([file], name, { type: 'audio/wav' })
    }
  }
  return convert(file, name, false)
}

export async function startRecording(
  onStop: (file: File) => void,
  onError: () => void,
): Promise<{ stop: () => void; cancel: () => void }> {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext)
    throw Error('Voice recording unavailable')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
  const chunks: Blob[] = []
  let recorder: MediaRecorder | undefined
  let timer: number | undefined
  let finished = false

  function release() {
    window.clearTimeout(timer)
    window.removeEventListener('pagehide', cancel)
    for (const track of stream.getTracks()) {
      track.removeEventListener('ended', fail)
      track.stop()
    }
  }
  function stop() {
    try {
      if (recorder?.state === 'recording') recorder.stop()
    } finally {
      release()
    }
  }
  function cancel() {
    finished = true
    chunks.length = 0
    stop()
  }
  function fail() {
    if (finished) return
    cancel()
    onError()
  }

  try {
    // Use each browser's native encoder (e.g. WebM/Opus or MP4/AAC).
    recorder = new MediaRecorder(stream)
    recorder.ondataavailable = ({ data }) => {
      if (!finished && data.size) chunks.push(data)
    }
    recorder.onerror = fail
    recorder.onstop = async () => {
      release()
      if (finished) return
      const name = 'voice-' + Date.now() + '.wav'
      const file = await convert(new Blob(chunks), name, true).catch(fail)
      if (!file || finished) return
      finished = true
      onStop(file)
    }
    for (const track of stream.getTracks()) track.addEventListener('ended', fail)
    window.addEventListener('pagehide', cancel)
    recorder.start()
    timer = window.setTimeout(stop, maxSeconds * 1000)
    return { stop, cancel }
  } catch (error) {
    cancel()
    throw error
  }
}
