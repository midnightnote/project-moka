import { applyEditorGroupTransformToAuthoring } from './group-authoring.js';

/**
 * Build the runtime handler used by the editor's group controls.
 *
 * Dependencies are injected so the actual state transition, refresh and rollback
 * path can be exercised without booting the full browser editor.
 */
export function createEditorGroupApplyHandler({
  getState,
  setState,
  readRequest,
  rebuildPartOptions,
  refresh,
  resetControls,
  setStatus,
  transform = applyEditorGroupTransformToAuthoring,
}) {
  return function applyGroupControls() {
    const currentState = getState();
    const currentAuthoring = currentState?.authoring ?? null;
    if (!currentAuthoring) return false;

    const previousAuthoring = currentAuthoring;
    const previousSelectedPartId = currentState.selectedPartId ?? null;

    try {
      const { target, patch } = readRequest();
      const candidate = transform(currentAuthoring, target, patch);
      const nextSelectedPartId = candidate.parts.some((part) => part.id === previousSelectedPartId)
        ? previousSelectedPartId
        : candidate.parts[0]?.id ?? null;

      setState({ authoring: candidate, selectedPartId: nextSelectedPartId });
      rebuildPartOptions();
      if (!refresh()) {
        throw new Error('group transform could not be rendered');
      }

      resetControls();
      setStatus(`${target} にグループ変換を適用しました`);
      return true;
    } catch (error) {
      setState({
        authoring: previousAuthoring,
        selectedPartId: previousSelectedPartId,
      });
      rebuildPartOptions();
      refresh();
      setStatus(`グループ変換失敗: ${error.message}`, 'error');
      return false;
    }
  };
}
