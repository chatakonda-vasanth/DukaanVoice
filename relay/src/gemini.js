/**
 * The only file that knows about @google/genai.
 *
 * The SDK is imported lazily so `relay/src/tools.js` (and its tests) stay
 * dependency-free, and so a relay without the package installed can still
 * start and answer /health with a clear "not configured" error.
 */

import { TOOL_DECLARATIONS } from './tools.js'

/** Current Live API default; override with GEMINI_LIVE_MODEL. */
export const DEFAULT_MODEL = 'gemini-3.8-live'

/**
 * Open a Gemini Live session over WebSocket.
 *
 * Input audio is raw 16-bit little-endian PCM at 16 kHz; output is raw PCM at
 * 24 kHz (per the Live API docs). The browser sends/receives base64.
 *
 * @returns {Promise<any>} the SDK session (`sendRealtimeInput`, `sendToolResponse`, `close`)
 */
export async function openGeminiSession({
  apiKey,
  model = DEFAULT_MODEL,
  voiceName = '',
  systemInstruction = '',
  callbacks = {},
}) {
  if (!apiKey) throw new Error('missing_api_key')

  const { GoogleGenAI, Modality } = await import('@google/genai')
  const ai = new GoogleGenAI({ apiKey })

  const speechConfig = voiceName
    ? { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
    : undefined

  return ai.live.connect({
    model,
    callbacks,
    config: {
      responseModalities: [Modality.AUDIO],
      // Both transcripts let the app show what was heard and spoken without
      // keeping any audio: nothing is recorded to disk.
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
      speechConfig,
      tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    },
  })
}
