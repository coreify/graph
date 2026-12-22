import { createInlineSimulation } from "../core/simulation"
import type { WorkerRequest } from "./protocol"

const simulation = createInlineSimulation()

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data

  if (message.type === "sync") {
    const { nodes, edges, ...options } = message.payload
    simulation.sync(nodes, edges, options)
    self.postMessage({ id: message.id, type: "ack" })
    return
  }

  if (message.type === "reheat") {
    simulation.reheat(message.payload.alpha)
    self.postMessage({ id: message.id, type: "ack" })
    return
  }

  self.postMessage({ id: message.id, type: "tick", payload: simulation.tick() })
}
