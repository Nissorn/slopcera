// Speech from a text-to-speech API, for creators who put a key in the skill's `.env`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PROVIDERS = {
  gemini: {
    base: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.8-flash-lite-tts',
    voice: 'Kore',
    request: ({ base, key, model, voice }, text) => [
      `${base}/models/${model}:generateContent`,
      { 'x-goog-api-key': key },
      {
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      },
    ],
    async audio(response) {
      const data = (await response.json()).candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!data) throw new Error('The speech reply holds no audio.');
      return Buffer.from(data, 'base64');
    },
  },
  // Any service with OpenAI's `/audio/speech` route.
  openai: {
    base: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-tts',
    voice: 'alloy',
    request: ({ base, key, model, voice }, text) => [
      `${base}/audio/speech`,
      { authorization: `Bearer ${key}` },
      { model, voice, input: text, response_format: 'wav' },
    ],
    audio: async (response) => Buffer.from(await response.arrayBuffer()),
  },
};

export function ttsConfig(env) {
  const name = env.TTS_PROVIDER || 'gemini';
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`TTS_PROVIDER must be ${Object.keys(PROVIDERS).join(' or ')}, not "${name}".`);
  const key = env.TTS_API_KEY || (name === 'gemini' ? env.GEMINI_API_KEY : env.OPENAI_API_KEY);
  if (!key) throw new Error('No speech key. Put TTS_API_KEY in the .env file next to SKILL.md.');
  return { name, key, base: env.TTS_BASE_URL || provider.base, model: env.TTS_MODEL || provider.model, voice: env.TTS_VOICE || provider.voice };
}

const RETRIES = 4;
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

async function fetchSpeech(config, text) {
  const provider = PROVIDERS[config.name];
  const [url, auth, body] = provider.request(config, text);
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body) });
    if (response.ok) return provider.audio(response);
    const reply = await response.text();
    const wait = Number(response.headers.get('retry-after') ?? /"retryDelay":\s*"(\d+)/.exec(reply)?.[1] ?? 20);
    if ((response.status !== 429 && response.status < 500) || attempt > RETRIES || wait > 90) {
      throw new Error(`The speech service answered ${response.status}: ${reply.slice(0, 300)}`);
    }
    console.log(`The speech service is busy (${response.status}). Waiting ${wait}s.`);
    await sleep(wait);
  }
}

/** The audio file for one line. An unchanged line is read from `cache`, so an edit costs one request. */
export async function speechFile(config, text, cache) {
  const id = createHash('sha256').update([config.name, config.base, config.model, config.voice, text].join('\n')).digest('hex').slice(0, 16);
  const file = path.join(cache, `${id}.wav`);
  if (!fs.existsSync(file)) {
    const audio = await fetchSpeech(config, text);
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(file, audio);
  }
  return file;
}
