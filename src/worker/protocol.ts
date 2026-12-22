import type { SimulationSyncOptions } from "../core/simulation"
import type { GraphEdge, GraphNode } from "../core/types"

export type WorkerRequest =
  | {
      id: number
      type: "sync"
      payload: SimulationSyncOptions & {
        nodes: GraphNode[]
        edges: GraphEdge[]
      }
    }
  | {
      id: number
      type: "reheat"
      payload: { alpha?: number }
    }
  | {
      id: number
      type: "tick"
    }

export type WorkerResponse =
  | {
      id: number
      type: "ack"
    }
  | {
      id: number
      type: "tick"
      payload: {
        running: boolean
        nodes: GraphNode[]
      }
    }
