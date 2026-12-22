import {
  arrangeLayered,
  createGraphStore,
  createInlineSimulation,
  ForceSimulation,
  generateGraphText,
  isDuplicateEdge,
  parseGraphText,
  type GraphEdge,
  type GraphIndexMode,
  type GraphNode,
} from "../../src/core"

function node(id: string, patch: Partial<GraphNode> = {}): GraphNode {
  return { id, label: id, x: 0, y: 0, vx: 0, vy: 0, fixed: false, ...patch }
}

function roundTrip(nodes: GraphNode[], edges: GraphEdge[], indexMode: GraphIndexMode = "0-index") {
  const text = generateGraphText({ nodes, edges, indexMode, customLabels: {} })
  const result = parseGraphText(text, { indexMode })
  if (!result.ok) throw new Error(result.issues[0].message)
  return { text, ids: result.value.nodes.map((item) => item.id), edges: result.value.edges }
}

describe("store", () => {
  test("leaves data owned by the caller unfrozen", () => {
    const data = { count: 1, samples: new Float64Array(2) }
    const store = createGraphStore<typeof data>()
    store.addNode({ ...node("a"), data })
    data.count += 1
    expect(store.getState().nodes[0].data).toBe(data)
    expect(Object.isFrozen(store.getState().nodes[0])).toBe(true)
  })

  test("keeps the identity of nodes that did not change", () => {
    const store = createGraphStore({ initialState: { nodes: [node("a"), node("b")] } })
    const before = store.getState()
    store.updateNode("a", { x: 5 })
    const after = store.getState()
    expect(after.nodes[1]).toBe(before.nodes[1])
    expect(after.edges).toBe(before.edges)
    expect(before.nodes[0].x).toBe(0)
  })

  test("moves edges and labels when a node is renamed", () => {
    const store = createGraphStore({
      initialState: {
        nodes: [node("a"), node("b")],
        edges: [{ source: "a", target: "b" }],
        customLabels: { a: "Alpha" },
      },
    })
    store.updateNode("a", { id: "z" })
    expect(store.getState().edges).toEqual([{ source: "z", target: "b" }])
    expect(store.getState().customLabels).toEqual({ z: "Alpha" })
  })

  test("refuses changes that would break the graph", () => {
    const store = createGraphStore({
      initialState: {
        nodes: ["a", "b", "c"].map((id) => node(id)),
        edges: [
          { source: "a", target: "b" },
          { source: "b", target: "c" },
        ],
      },
    })
    const before = store.getState()
    store.updateNode("a", { id: "b" })
    store.updateEdge("a", "b", { target: "a" })
    store.updateEdge("a", "b", { target: "ghost" })
    store.updateEdge("a", "b", { source: "c" })
    store.updateNodePosition("a", Number.NaN, 0)
    expect(store.getState()).toBe(before)
    expect(store.canUndo()).toBe(false)
  })

  test("forgets the custom label of a removed node", () => {
    const store = createGraphStore({
      initialState: { nodes: [node("a")], customLabels: { a: "Private" } },
    })
    store.removeNode("a")
    expect(store.getState().customLabels).toEqual({})
    store.undo()
    expect(store.getState().customLabels).toEqual({ a: "Private" })
  })

  test("completes nodes that arrive without physics fields", () => {
    const store = createGraphStore()
    store.addNode({ id: "a", x: 5, y: Number.NaN } as GraphNode)
    expect(store.getState().nodes[0]).toEqual(node("a", { x: 5 }))
    store.updateNode("a", { x: Number.POSITIVE_INFINITY })
    expect(store.getState().nodes[0].x).toBe(5)
  })

  test("gives nested updates the newest state", () => {
    const store = createGraphStore()
    const seen: number[] = []
    store.subscribe(() => {
      if (store.getState().nodes.length === 1) store.addNode(node("b"))
    })
    store.on("state:change", (state) => seen.push(state.nodes.length))
    store.addNode(node("a"))
    expect(seen).toEqual([2, 2])
  })

  test("does not confuse ids that contain edge separators", () => {
    const edges = [{ source: "a->b", target: "c" }]
    expect(isDuplicateEdge("directed", edges, "a", "b->c")).toBe(false)
    expect(isDuplicateEdge("directed", edges, "a->b", "c")).toBe(true)
  })
})

describe("text format", () => {
  test("rejects node counts that would exhaust memory", () => {
    const result = parseGraphText("99999999999")
    expect(result).toEqual({
      ok: false,
      issues: [{ line: 1, message: "Node count must be at most 100000." }],
    })
    expect(parseGraphText("5", { maxNodes: 4 }).ok).toBe(false)
    expect(parseGraphText("a\nb\nc", { maxNodes: 2 }).ok).toBe(false)
    expect(createGraphStore({ maxParsedNodes: 1 }).parseFromText("2").ok).toBe(false)
  })

  test("parses hostile quoting in linear time", () => {
    const start = performance.now()
    parseGraphText(`a -> b "${"\\".repeat(20_000)}`)
    expect(performance.now() - start).toBeLessThan(500)
  })

  test("round-trips labels, weights and ids that look like other tokens", () => {
    const nodes = ["3", "5", "->", " padded ", "a->b", "it's"].map((id) => node(id))
    const edges: GraphEdge[] = [
      { source: "3", target: "5", label: "7" },
      { source: "5", target: "->", weight: 1e-7 },
      { source: "->", target: " padded ", weight: 1e21, label: "x->y" },
      { source: "a->b", target: "it's", label: "'quoted'" },
    ]
    const result = roundTrip(nodes, edges)
    expect(result.ids).toEqual(nodes.map((item) => item.id))
    expect(result.edges).toEqual(edges)
  })

  test("round-trips one-based indexed text", () => {
    const zeroBased = roundTrip([node("0"), node("1")], [{ source: "0", target: "1" }], "1-index")
    expect(zeroBased.text).toBe("2\n1 2")
    expect(zeroBased.edges).toEqual([{ source: "0", target: "1" }])
    const oneBased = roundTrip([node("1"), node("2")], [{ source: "1", target: "2" }], "1-index")
    expect(oneBased.text).toBe("2\n1 2")
  })

  test("keeps apostrophes inside names and drops the comment after them", () => {
    const result = parseGraphText("O'Brien -> Ann # friends")
    expect(result.ok && result.value.edges).toEqual([{ source: "O'Brien", target: "Ann" }])
  })

  test("reads edges written without spaces", () => {
    const result = parseGraphText("A->B 2")
    expect(result.ok && result.value.edges).toEqual([{ source: "A", target: "B", weight: 2 }])
  })
})

describe("layered layout", () => {
  test("layers every component next to isolated nodes", () => {
    const arranged = arrangeLayered(
      ["alone", "a", "b", "c", "x", "y"].map((id) => node(id)),
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
        { source: "x", target: "y" },
      ]
    )
    const y = Object.fromEntries(arranged.map((item) => [item.id, item.y]))
    expect(y.a).toBeLessThan(y.b)
    expect(y.b).toBeLessThan(y.c)
    expect(y.x).toBeLessThan(y.y)
    expect(y.alone).toBe(y.a)
  })
})

describe("force simulation", () => {
  function settle(simulation: ForceSimulation) {
    while (simulation.tick()) continue
    return Array.from({ length: simulation.count }, (_, index) => [
      simulation.x[index],
      simulation.y[index],
    ])
  }

  test("matches exact repulsion once it switches to the quadtree", () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const nodes = Array.from({ length: 300 }, (_, index) =>
      node(String(index), { x: 98_000 + random() * 4000, y: 98_000 + random() * 4000 })
    )
    const simulation = new ForceSimulation()
    simulation.setCenter(100_000, 100_000)
    simulation.syncNodes(nodes)
    simulation.tick()

    const alpha = 1 - 0.0228
    const repulsion = 5000 * 1.4 * 1.4 * alpha
    const gravity = (0.015 / 1.4) * alpha
    let error = 0
    let total = 0
    nodes.forEach((current, index) => {
      let x = 0
      let y = 0
      nodes.forEach((other) => {
        if (other === current) return
        const dx = other.x - current.x
        const dy = other.y - current.y
        const squared = Math.max(dx * dx + dy * dy, 1)
        const force = repulsion / squared / Math.sqrt(squared)
        x -= dx * force
        y -= dy * force
      })
      const actualX = simulation.vx[index] / 0.88 - (100_000 - current.x) * gravity
      const actualY = simulation.vy[index] / 0.88 - (100_000 - current.y) * gravity
      error += Math.hypot(actualX - x, actualY - y)
      total += Math.hypot(x, y)
    })
    expect(error / total).toBeLessThan(0.05)
  })

  test.each([2, 60, 61, 300])("separates %i nodes that start at one point", (count) => {
    const simulation = new ForceSimulation()
    simulation.setCenter(800, 600)
    simulation.syncNodes(Array.from({ length: count }, (_, index) => node(String(index))))
    const positions = settle(simulation)
    expect(new Set(positions.map(([x, y]) => `${x.toFixed(1)}:${y.toFixed(1)}`)).size).toBe(count)
    for (const [x, y] of positions) {
      expect(x).toBeGreaterThanOrEqual(30)
      expect(x).toBeLessThanOrEqual(1570)
      expect(y).toBeGreaterThanOrEqual(30)
      expect(y).toBeLessThanOrEqual(1170)
    }
  })

  test("contains invalid numbers instead of spreading them", () => {
    const simulation = new ForceSimulation()
    simulation.syncNodes([node("a"), node("b", { x: Number.NaN }), node("c", { x: 9 })])
    simulation.syncEdges([{ source: "a", target: "b" }])
    simulation.setIdealLength(0)
    simulation.setCenter(Number.NaN, 1)
    simulation.setPosition(0, Number.NaN, 1)
    expect(settle(simulation).flat().every(Number.isFinite)).toBe(true)
  })

  test("wakes up when the graph changes and can be reheated", () => {
    const simulation = createInlineSimulation()
    const nodes = [node("a", { x: 10 }), node("b", { x: 90 })]
    simulation.sync(nodes, [])
    while (simulation.tick().running) continue

    simulation.sync(nodes, [])
    expect(simulation.tick().running).toBe(false)
    simulation.reheat()
    expect(simulation.tick().running).toBe(true)
    while (simulation.tick().running) continue

    simulation.sync([...nodes, node("c")], [])
    expect(simulation.tick().running).toBe(true)
  })

  test("follows a pinned node the caller moved", () => {
    const simulation = createInlineSimulation()
    simulation.sync([node("a", { x: 100, y: 100, fixed: true })], [])
    simulation.tick()
    simulation.sync([node("a", { x: 250, y: 200, fixed: true })], [])
    expect(simulation.tick().nodes[0]).toMatchObject({ x: 250, y: 200 })
  })
})
