import {
  createAuthoringDocumentFromJson,
  exportSimplePngModel,
} from './authoring.js';

/**
 * Parse and fully validate an editor import before the caller replaces its
 * current authoring state. Validation includes the SimplePng layout boundary,
 * so unknown parents, duplicate IDs, cycles, and invalid image assets are
 * rejected while the existing editor document is still untouched.
 */
export function parseValidatedAuthoringJson(jsonText, fallbackFrame = {}) {
  const parsed = JSON.parse(jsonText);
  const candidate = createAuthoringDocumentFromJson(parsed, fallbackFrame);
  exportSimplePngModel(candidate);
  return candidate;
}
