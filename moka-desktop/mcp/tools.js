// MCP tool definitions (names, descriptions, zod input schemas). Bounded; no path/URL/command parameters exist.
import { z } from 'zod';
import { LIMITS, EMOTIONS, MOTIONS } from '../src/limits.js';
import { ONE_SHOT_MOTION_DEFINITIONS, MAX_ONE_SHOT_DURATION_MS } from '../../aituber/src/motion/one-shot-motion.js';

const gen = z.number().int().min(0).optional().describe('Optional: reject if the body generation changed since moka_status');
// One-shot motion is independent of emotion: it plays `cycles` times (default 1) at the given
// width (logical px, half-amplitude for clone)/speed (multiple of the base period) and returns
// to rest, without changing or requiring an emotion/speech update. `shake` is a clone alias.
// The bounds below are the SAME numbers the core enforces (jump and clone share them; asserted in tests).
// The schema is strict (unknown keys rejected); the per-type duration cap is enforced by the core.
const D = ONE_SHOT_MOTION_DEFINITIONS.jump;
const oneShotMotion = z.object({
  type: z.enum(['jump', 'clone', 'shake']),
  width: z.number().finite().min(0).max(D.maxWidth).optional(),
  speed: z.number().finite().min(D.minSpeed).max(D.maxSpeed).optional(),
  cycles: z.number().int().min(1).max(D.maxCycles).optional(),
}).strict().describe(`Independent finite jump/clone motion (shake = clone alias). Plays cycles times then returns to rest; total duration basePeriod*cycles/speed must be <= ${MAX_ONE_SHOT_DURATION_MS}ms`);
const motion = z.union([z.enum(MOTIONS), oneShotMotion]).optional()
  .describe(`Legacy string (${MOTIONS.join('/')}) or a one-shot {type:jump|clone|shake, width?, speed?, cycles?} object. Omit to leave the current motion as is; none stops it`);
export const TOOLS = [
  { name: 'moka_status', description: 'Moka body status: idle/speaking, generation, renderer/window readiness, capabilities.', shape: {} },
  { name: 'moka_character_get', description: 'Official Moka persona pointer (canonical source + revision, body if bundled). Write the lines yourself in that persona.', shape: {} },
  { name: 'moka_speak', description: `Show a speech bubble (max ${LIMITS.maxTextChars} chars) with an emotion. You (the AI) write the line in Moka's voice; this tool only animates the body. Text only, no audio.`,
    shape: {
      text: z.string().min(1).max(LIMITS.maxTextChars * 4),
      emotion: z.enum(EMOTIONS).optional(),
      motion,
      holdMs: z.number().int().min(LIMITS.minHoldMs).max(LIMITS.maxHoldMs).optional(),
      interrupt: z.boolean().optional().describe('Take over from another AI client that is currently speaking'),
      expectedGeneration: gen,
    } },
  { name: 'moka_set_emotion', description: 'Set emotion, gaze (x,y in -1..1) and/or a short motion without speaking. Motion alone (no emotion/gaze) is allowed.',
    shape: {
      emotion: z.enum(EMOTIONS).optional(),
      gaze: z.object({ x: z.number().min(-1).max(1), y: z.number().min(-1).max(1) }).optional(),
      motion,
      expectedGeneration: gen,
    } },
  { name: 'moka_stop', description: 'Stop speaking now and return to idle. Invalidates every in-flight request.', shape: {} },
];
