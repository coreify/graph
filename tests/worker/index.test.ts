import { createInlineSimulation, createWorkerSimulation } from "../../src/worker"
import type { GraphEdge, GraphNode } from "../../src/core"

const nodes: GraphNode[] = [
  { id: "0", label: "0", x: 0, y: 0, vx: 0, vy: 0, fixed: false },
  { id: "1", label: "1", x: 10, y: 10, vx: 0, vy: 0, fixed: false },
]

const edges: GraphEdge[] = [{ source: "0", target: "1" }]

class FakeWorker {
  onmessage: ((event: MessageEvent<any>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent<any>) => void) | null = null

  postMessage(message: { id: number; type: "sync" | "tick" }) {
    if (!this.onmessage) return
    if (message.type === "sync") {
      this.onmessage({
        data: { id: message.id, type: "ack" },
      } as MessageEvent)
      return
    }

    this.onmessage({
      data: {
        id: message.id,
        type: "tick",
        payload: {
          running: false,
          nodes,
        },
      },
    } as MessageEvent)
  }

  terminate() {}

  triggerMalformedMessage() {
    this.onmessage?.({ data: { type: "tick" } } as MessageEvent)
  }
}

class ErrorWorker {
  onmessage: ((event: MessageEvent<any>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent<any>) => void) | null = null

  postMessage(message: { id: number; type: "sync" | "tick" }) {
    if (!this.onmessage) return
    if (message.type === "sync") {
      this.onmessage({
        data: { id: message.id, type: "ack" },
      } as MessageEvent)
    }
  }

  terminate() {}

  triggerError(message: string) {
    this.onerror?.({ message, error: new Error(message) } as ErrorEvent)
  }

  triggerMalformedMessage() {
    this.onmessage?.({ data: { type: "tick" } } as MessageEvent)
  }
}

class MalformedWorker {
  onmessage: ((event: MessageEvent<any>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: ((event: MessageEvent<any>) => void) | null = null

  postMessage(message: { id: number; type: "sync" | "tick" }) {
    if (message.type === "sync") {
      this.onmessage?.({
        data: { id: message.id, type: "ack" },
      } as MessageEvent)
    }
  }

  terminate() {}

  triggerMalformedMessage() {
    this.onmessage?.({ data: { type: "tick" } } as MessageEvent)
  }
}

describe("worker helpers", () => {
  test("runs inline simulation without a worker", () => {
    const sim = createInlineSimulation()
    sim.sync(nodes, edges, { centerX: 50, centerY: 50, idealLength: 20 })
    const result = sim.tick()

    expect(result.nodes).toHaveLength(2)
    expect(typeof result.running).toBe("boolean")
  })

  test("adapts to a custom worker", async () => {
    const worker = new FakeWorker() as unknown as Worker
    const sim = createWorkerSimulation({ worker })

    await sim.sync(nodes, edges)
    const result = await sim.tick()

    expect(result.running).toBe(false)
    expect(result.nodes).toHaveLength(2)
    sim.terminate()
  })

  test("rejects pending work if the worker errors", async () => {
    const worker = new ErrorWorker() as unknown as ErrorWorker & Worker
    const sim = createWorkerSimulation({ worker })
    await sim.sync(nodes, edges)
    const pending = sim.tick()

    worker.triggerError("worker exploded")

    await expect(pending).rejects.toThrow(/worker exploded/i)
  })

  test("rejects malformed worker messages", async () => {
    const worker = new MalformedWorker() as unknown as MalformedWorker & Worker
    const sim = createWorkerSimulation({ worker })

    await sim.sync(nodes, edges)
    const pending = sim.tick()
    worker.triggerMalformedMessage()

    await expect(pending).rejects.toThrow(/malformed worker message/i)
  })

  test("rejects calls after the worker is terminated", async () => {
    const sim = createWorkerSimulation({ worker: new FakeWorker() as unknown as Worker })
    sim.terminate()
    await expect(sim.tick()).rejects.toThrow(/terminated/i)
    await expect(sim.sync(nodes, edges)).rejects.toThrow(/terminated/i)
  })

  test("keeps rejecting when the worker script never loaded", async () => {
    const worker = new ErrorWorker()
    worker.postMessage = () => {}
    const sim = createWorkerSimulation({ worker: worker as unknown as Worker })
    const pending = sim.sync(nodes, edges)
    worker.onerror?.({} as ErrorEvent)
    await expect(pending).rejects.toThrow(/worker failed to start/i)
    await expect(sim.tick()).rejects.toThrow(/worker failed to start/i)
  })

  test("rejects a wrong reply instead of returning an empty graph", async () => {
    const worker = new FakeWorker()
    worker.postMessage = (message) => {
      worker.onmessage?.({ data: { id: message.id, type: "ack" } } as MessageEvent)
    }
    const sim = createWorkerSimulation({ worker: worker as unknown as Worker })
    await expect(sim.tick()).rejects.toThrow(/malformed worker message/i)
  })

  test("keeps node data on the main thread", async () => {
    const sent: unknown[] = []
    const worker = new FakeWorker()
    const reply = worker.postMessage.bind(worker)
    worker.postMessage = (message) => {
      sent.push(message)
      reply(message)
    }
    const data = { onClick: () => "clicked" }
    const sim = createWorkerSimulation<typeof data>({ worker: worker as unknown as Worker })
    await sim.sync([{ ...nodes[0], data }], [])
    const result = await sim.tick()
    expect(() => structuredClone(sent)).not.toThrow()
    expect(result.nodes[0].data).toBe(data)
  })

  test("runs the real thread protocol", async () => {
    const worker = { onmessage: null as FakeWorker["onmessage"], postMessage: (_: unknown) => {}, terminate() {} }
    const thread = {
      onmessage: null as FakeWorker["onmessage"],
      postMessage: (data: unknown) => worker.onmessage?.({ data } as MessageEvent),
    }
    vi.stubGlobal("self", thread)
    try {
      await import("../../src/worker/thread")
      worker.postMessage = (data) => thread.onmessage?.({ data: structuredClone(data) } as MessageEvent)
      const sim = createWorkerSimulation({ worker: worker as unknown as Worker })
      await sim.sync(nodes, edges, { centerX: 200, centerY: 200 })
      let result = await sim.tick()
      while (result.running) result = await sim.tick()
      expect(result.nodes[0].x).not.toBe(nodes[0].x)
      await sim.reheat()
      expect((await sim.tick()).running).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
