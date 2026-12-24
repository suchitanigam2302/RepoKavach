import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/errors.js';

/** Client for Google's Gemini Interactions API: https://aistudio.google.com/docs/function-calling */
const API = 'https://generativelanguage.googleapis.com/v1beta';
const ENDPOINT = `${API}/interactions`;
const ATTEMPTS = 3;

/** One entry of a conversation. Unknown fields, such as thought signatures, must be kept. */
export type Step = { type: string } & Record<string, unknown>;
export interface FunctionCall { type: 'function_call'; id: string; name: string; arguments: unknown }
export interface FunctionTool { type: 'function'; name: string; description: string; parameters: object }

const reply = z.object({
  status: z.string(),
  steps: z.array(z.looseObject({ type: z.string() })).default([]),
});
const functionCall = z.looseObject({ type: z.literal('function_call'), id: z.string().min(1).max(300), name: z.string().min(1).max(128), arguments: z.unknown() });

const unavailable = (message: string) => new ApiError(502, 'agent_unavailable', message);

function explain(status: number, body: string) {
  if (status === 401 || status === 403 || body.includes('API_KEY_INVALID')) return 'Gemini did not accept the API key. Ask your administrator to check GEMINI_API_KEY.';
  if (status === 404) return 'The configured Gemini model does not exist. Ask your administrator to check GEMINI_MODEL.';
  if (status === 402 || body.includes('quota_exceeded')) return 'The Gemini quota or credit is used up. Try again later or ask your administrator.';
  if (status === 429) return 'Gemini is receiving too many requests. Wait a minute and try again.';
  if (status >= 500) return 'Gemini is not available right now. Try again in a few minutes.';
  return 'Gemini could not process this request. Try again or start a new conversation.';
}

/** Checks the key and the model without using any quota. Returns what is wrong, or null. */
export async function checkGemini(): Promise<string | null> {
  try {
    const res = await fetch(`${API}/models/${env.GEMINI_MODEL}`, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
    return res.ok ? null : explain(res.status, await res.text());
  } catch { return 'Google could not be reached.'; }
}

/** Sends the whole conversation and returns the model's new steps. Google is told not to store it. */
export async function interact(input: Step[], instruction: string, tools: FunctionTool[]): Promise<Step[]> {
  const body = JSON.stringify({ model: env.GEMINI_MODEL, store: false, system_instruction: instruction, input, tools, generation_config: { max_output_tokens: 16_384 } });
  for (let attempt = 1; ; attempt++) {
    let status = 503, text = '';
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body,
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      logger.warn({ reason: (err as Error).name }, 'Gemini could not be reached');
    }
    if (status === 200) return read(text);
    logger.warn({ status, body: text.slice(0, 500) }, 'Gemini refused a request');
    if (status < 500 || attempt === ATTEMPTS) throw unavailable(explain(status, text));
    await new Promise((r) => setTimeout(r, env.NODE_ENV === 'test' ? 1 : attempt * 1500));
  }
}

function read(text: string): Step[] {
  let json: unknown;
  try { json = JSON.parse(text); } catch { json = null; }
  const parsed = reply.safeParse(json);
  if (!parsed.success) throw unavailable('Gemini sent an answer that could not be read. Please try again.');
  const { status, steps } = parsed.data;
  if (status === 'incomplete') throw unavailable('The answer was too long and was cut off. Ask for something smaller.');
  if (status !== 'completed' && status !== 'requires_action') throw unavailable('Gemini could not answer this. Try to phrase it differently.');
  const kept = steps.filter((s) => ['thought', 'model_output', 'function_call'].includes(s.type));
  if (!kept.some((s) => s.type !== 'thought') || kept.some((s) => s.type === 'function_call' && !functionCall.safeParse(s).success)) {
    throw unavailable('Gemini sent an empty or broken answer. Please try again.');
  }
  return kept;
}
