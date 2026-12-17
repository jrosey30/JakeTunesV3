import { findPassage } from './align.ts'
import { makePair, type Passage, type Pcm } from './pairAudio.ts'

// Keep the original stereo samples for listening. Only the comparison uses a
// narrow-band mono signal. The symmetric filter has no timing offset.
function downmix(channels: Pcm) {
  const [left, right = left] = channels
  const mono = new Float32Array(Math.floor(left.length / 4))
  const kernel = [70, 56, 28, 8, 1]
  for (let n = 1; n < mono.length - 1; n++) {
    const i = n * 4
    let sum = 0
    for (let k = -4; k <= 4; k++) {
      const w = kernel[Math.abs(k)]
      sum += (left[i + k] + right[i + k]) * w
    }
    mono[n] = sum / 512
  }
  return mono
}

let song: Pcm
let songMono: Float32Array
self.onmessage = (event: MessageEvent<{ song?: Pcm; source: Pcm; cue?: Passage }>) => {
  const { source, cue } = event.data
  if (event.data.song) {
    song = event.data.song
    songMono = downmix(song)
  }
  // A guide requires both complete recordings. Never index an excerpt by
  // album time or suggest the published cue was measured in this pressing.
  const measured = findPassage(songMono, downmix(source), 11025)
  const match = measured ?? cue
  if (!match) { self.postMessage(null); return }
  if (!measured && ((match.songStart + match.seconds) * 44100 > song[0].length ||
    (match.sourceStart + match.seconds * match.speed) * 44100 > source[0].length)) {
    self.postMessage(null)
    return
  }
  const pair = makePair(song, source, match)
  // No full recordings leave this worker. Only clips for the current page.
  self.postMessage({ match, pair, hasEdit: pair.show !== pair.both, guided: !measured })
}

// Confirm that the worker script itself loaded, before decoding any audio.
self.postMessage('ready')
