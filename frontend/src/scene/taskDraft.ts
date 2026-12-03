import type { GridLayout } from './gridLayout'

/** Operator's in-progress task selection, shared by the picker and the 3D preview. */
export type TaskDraft = { pickup?: string; dropoff?: string; hover?: string }

export function pointLabel(layout: GridLayout | undefined, id: string) {
  return layout?.transfer_points.find(point => point.id === id)?.label ?? id
}

/** The dropoff end of the preview: the chosen dropoff, or a hovered dropoff candidate. */
export function previewTarget(layout: GridLayout | undefined, draft: TaskDraft) {
  if (!draft.pickup) return undefined
  if (draft.dropoff) return draft.dropoff
  const hovered = layout?.transfer_points.find(point => point.id === draft.hover)
  return hovered && hovered.id !== draft.pickup && (hovered.roles ?? [hovered.kind]).includes('dropoff') ? hovered.id : undefined
}
