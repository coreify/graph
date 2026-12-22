import { createInlineSimulation, type SimulationSyncOptions } from "../core/simulation"
import type { GraphEdge, GraphNode } from "../core/types"
import type { WorkerRequest, WorkerResponse } from "./protocol"

export interface WorkerSimulation<TNodeData = unknown, TEdgeData = unknown> {
  sync(
    nodes: GraphNode<TNodeData>[],
    edges: GraphEdge<TEdgeData>[],
    options?: SimulationSyncOptions
  ): Promise<void>
  tick(): Promise<{
    running: boolean
    nodes: GraphNode<TNodeData>[]
  }>
  reheat(alpha?: number): Promise<void>
  terminate(): void
}

type WorkerMessage = WorkerRequest extends infer TRequest
  ? TRequest extends WorkerRequest
    ? Omit<TRequest, "id">
    : never
  : never

const MALFORMED_MESSAGE = "Malformed worker message."

function isResponse(value: unknown): value is WorkerResponse {
  if (!value || typeof value !== "object") return false
  return typeof (value as { id?: unknown }).id === "number"
}

function withoutData<TItem extends { data?: unknown }>(item: TItem) {
  const { data, ...rest } = item
  return rest
}

export function createWorkerSimulation<TNodeData = unknown, TEdgeData = unknown>(options: {
  worker?: Worker
  workerFactory?: () => Worker
} = {}): WorkerSimulation<TNodeData, TEdgeData> {
  const resolvedWorker =
    options.worker ??
    options.workerFactory?.() ??
    (typeof Worker !== "undefined"
      ? new Worker(new URL("./thread.js", import.meta.url), { type: "module" })
      : null)

  if (!resolvedWorker) {
    throw new Error(
      "Web Worker support is not available. Provide a custom worker or workerFactory."
    )
  }
  const worker: Worker = resolvedWorker

  let nextId = 1
  let hasResponded = false
  let failure: Error | null = null
  let dataById = new Map<string, TNodeData>()
  const space = { centerX: 300, centerY: 250, idealLength: 140 }
  const pending = new Map<
    number,
    {
      resolve: (value: WorkerResponse) => void
      reject: (reason?: unknown) => void
    }
  >()

  function rejectAll(reason: unknown) {
    for (const entry of pending.values()) {
      entry.reject(reason)
    }
    pending.clear()
  }

  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (!isResponse(event.data)) {
      rejectAll(new Error(MALFORMED_MESSAGE))
      return
    }
    hasResponded = true
    const entry = pending.get(event.data.id)
    if (!entry) return
    pending.delete(event.data.id)
    entry.resolve(event.data)
  }

  worker.onerror = (event) => {
    const error = event.error ?? new Error(event.message || "The simulation worker failed to start.")
    if (!hasResponded) failure = error
    rejectAll(error)
  }

  worker.onmessageerror = () => {
    rejectAll(new Error("Worker message could not be decoded."))
  }

  function send(message: WorkerMessage) {
    return new Promise<WorkerResponse>((resolve, reject) => {
      if (failure) {
        reject(failure)
        return
      }
      const id = nextId++
      pending.set(id, { resolve, reject })
      try {
        worker.postMessage({ id, ...message })
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    })
  }

  async function sendAndConfirm(message: WorkerMessage) {
    const response = await send(message)
    if (response.type !== "ack") throw new Error(MALFORMED_MESSAGE)
  }

  function restoreData(node: GraphNode): GraphNode<TNodeData> {
    const restored = node as GraphNode<TNodeData>
    return dataById.has(node.id) ? { ...restored, data: dataById.get(node.id) } : restored
  }

  return {
    async sync(nodes, edges, simulationOptions = {}) {
      dataById = new Map()
      for (const node of nodes) {
        if (node.data !== undefined) dataById.set(node.id, node.data)
      }
      space.centerX = simulationOptions.centerX ?? space.centerX
      space.centerY = simulationOptions.centerY ?? space.centerY
      space.idealLength = simulationOptions.idealLength ?? space.idealLength
      await sendAndConfirm({
        type: "sync",
        payload: {
          nodes: nodes.map(withoutData),
          edges: edges.map(withoutData),
          ...space,
        },
      })
    },
    async tick() {
      const response = await send({ type: "tick" })
      if (response.type !== "tick" || !Array.isArray(response.payload?.nodes)) {
        throw new Error(MALFORMED_MESSAGE)
      }
      return {
        running: response.payload.running,
        nodes: response.payload.nodes.map(restoreData),
      }
    },
    async reheat(alpha) {
      await sendAndConfirm({ type: "reheat", payload: { alpha } })
    },
    terminate() {
      failure ??= new Error("Worker terminated.")
      worker.terminate()
      rejectAll(failure)
    },
  }
}

export { createInlineSimulation }
