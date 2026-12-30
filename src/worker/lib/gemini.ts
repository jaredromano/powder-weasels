import { z } from 'zod';
import type { Env } from '../env.ts';

/** Everything Gemini gets to see. Never add member data. */
export interface DigestFacts {
  id: string;
  name: string;
  /** Inches of new snow from now: the amount two models agree on, and the lowest and highest model. */
  snowIn: Record<string, { agreed: number | null; low: number | null; high: number | null }>;
  next24h: { summitLowF: number | null; summitHighF: number | null; summitMaxWindMph: number | null };
}

export const MAX_DIGEST_CHARS = 240;

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const TIMEOUT_MS = 20_000;

const INSTRUCTIONS = `You write short snow forecast notes for a group of skiers. The input is JSON with one entry per mountain.
For each mountain return its id and one or two plain sentences, at most 200 characters in total.
Use only the numbers given and round them to whole inches. Lead with the agreed amount, and say so when the models disagree widely.
Mention wind or temperature only when it matters for skiing. If little snow is coming, say that plainly.
Do not repeat the mountain's name. No markdown, links, emoji or safety advice.`;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    digests: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' } },
        required: ['id', 'text'],
      },
    },
  },
  required: ['digests'],
};

const Interaction = z.object({
  status: z.literal('completed'),
  steps: z.array(z.object({ type: z.string(), content: z.unknown().optional() })),
});
const TextBlock = z.object({ type: z.literal('text'), text: z.string() });
const Output = z.object({ digests: z.array(z.unknown()) });
const Entry = z.object({
  id: z.string(),
  text: z
    .string()
    .transform((text) => text.replace(/[\p{C}\s]+/gu, ' ').trim())
    .pipe(z.string().min(1).max(MAX_DIGEST_CHARS)),
});

/** Digest text by mountain id. Anything missing or invalid is left out, so the caller can use its template. */
export async function writeDigests(env: Env, mountains: DigestFacts[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  if (!env.GEMINI_API_KEY || mountains.length === 0) return texts;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        model: env.GEMINI_MODEL,
        store: false,
        system_instruction: INSTRUCTIONS,
        input: JSON.stringify(mountains),
        generation_config: { thinking_level: 'low' },
        response_format: { type: 'text', mime_type: 'application/json', schema: OUTPUT_SCHEMA },
      }),
      redirect: 'manual', // following one would send the key along
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Gemini answered ${res.status}: ${(await res.text()).slice(0, 200)}`);

    const interaction = Interaction.parse(await res.json());
    const json = interaction.steps
      .filter((step) => step.type === 'model_output' && Array.isArray(step.content))
      .flatMap((step) => step.content as unknown[])
      .map((block) => TextBlock.safeParse(block).data?.text ?? '')
      .join('');

    const requested = new Set(mountains.map((m) => m.id));
    for (const raw of Output.parse(JSON.parse(json)).digests) {
      const entry = Entry.safeParse(raw).data;
      if (entry && requested.has(entry.id)) texts.set(entry.id, entry.text);
    }
  } catch (err) {
    console.error('Gemini digest failed', err);
  }
  return texts;
}
