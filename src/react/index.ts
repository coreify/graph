import * as React from "react"
import type { GraphStore } from "../core/store"
import type { GraphState } from "../core/types"

export function useGraphStore<TNodeData = unknown, TEdgeData = unknown>(
  store: GraphStore<TNodeData, TEdgeData>
) {
  return React.useSyncExternalStore(store.subscribe, store.getState, store.getState)
}

export function useGraphSelector<TNodeData = unknown, TEdgeData = unknown, TSelected = unknown>(
  store: GraphStore<TNodeData, TEdgeData>,
  selector: (state: GraphState<TNodeData, TEdgeData>) => TSelected,
  isEqual: (left: TSelected, right: TSelected) => boolean = Object.is
) {
  const committed = React.useRef<{ value: TSelected } | null>(null)

  const getSnapshot = React.useMemo(() => {
    let lastState: GraphState<TNodeData, TEdgeData> | null = null
    let selection = committed.current

    return () => {
      const state = store.getState()
      if (state === lastState && selection) return selection.value
      const value = selector(state)
      lastState = state
      if (!selection || !isEqual(selection.value, value)) selection = { value }
      return selection.value
    }
  }, [store, selector, isEqual])

  const selected = React.useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)

  React.useEffect(() => {
    committed.current = { value: selected }
  }, [selected])

  return selected
}
