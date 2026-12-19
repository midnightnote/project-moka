import {
  createAuthoringDocumentFromJson,
  exportSimplePngModel,
} from './authoring.js';
import { applyEditorGroupTransform } from './group-transform.js';

/**
 * Apply a grouped editor transform against the current authoring document and
 * return a fully revalidated authoring document.
 *
 * Keeping this conversion outside the DOM means the group controls update the
 * same in-memory editor state as ordinary part edits instead of round-tripping
 * through the JSON textarea and a synthetic button click.
 */
export function applyEditorGroupTransformToAuthoring(documentModel, target, patch = {}) {
  if (!documentModel || typeof documentModel !== 'object') {
    throw new TypeError('documentModel must be an authoring document');
  }

  const current = exportSimplePngModel(documentModel);
  const transformed = applyEditorGroupTransform(current, target, patch);
  return createAuthoringDocumentFromJson(transformed, documentModel.frame);
}
