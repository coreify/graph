import {
  bellmanFord,
  betweennessCentrality,
  bfs,
  degreeCentrality,
  dfs,
  dijkstra,
  hasCycle,
  kruskal,
  prim,
  stronglyConnectedComponents,
  topoSort,
} from "../../src/algorithms"
import type { GraphEdge, GraphNode } from "../../src/core"

function node(id: string): GraphNode {
  return { id, label: id, x: 0, y: 0, vx: 0, vy: 0, fixed: false }
}

function chain(length: number) {
  return {
    nodes: Array.from({ length }, (_, index) => node(`n${index}`)),
    edges: Array.from({ length: length - 1 }, (_, index) => ({
      source: `n${index}`,
      target: `n${index + 1}`,
    })),
  }
}

function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647
  }
}

describe("algorithm robustness", () => {
  test("handles graphs far deeper than the call stack", () => {
    const { nodes, edges } = chain(50_000)
    expect(hasCycle(nodes, edges)).toBe(false)
    expect(hasCycle(nodes, edges, { direction: "directed" })).toBe(false)
    expect(stronglyConnectedComponents(nodes, edges)).toHaveLength(50_000)
    expect(topoSort(nodes, edges, { method: "dfs" })[0]).toBe("n0")
    expect(dijkstra(nodes, edges, "n0").distances.n49999).toBe(49_999)
  })

  test("returns no path to nodes that cannot be reached", () => {
    const nodes = [node("a"), node("b")]
    expect(dijkstra(nodes, [], "a").pathTo("b")).toEqual([])
    expect(bellmanFord(nodes, [], "a").pathTo("b")).toEqual([])
    expect(dijkstra(nodes, [], "a").pathTo("a")).toEqual(["a"])
  })

  test("never loops forever on a negative cycle", () => {
    const result = bellmanFord(
      [node("a"), node("b")],
      [{ source: "a", target: "b", weight: -1 }],
      "a"
    )
    expect(result.hasNegativeCycle).toBe(true)
    expect(result.pathTo("b")).toEqual([])
  })

  test("accepts ids that match built-in property names", () => {
    const ids = ["constructor", "__proto__", "toString", ""]
    const nodes = [node("start"), ...ids.map(node)]
    const edges = ids.map((id) => ({ source: "start", target: id }))
    for (const run of [bfs, dfs, dijkstra, bellmanFord]) {
      const result = run(nodes, edges, "start")
      for (const id of ids) {
        expect(result.pathTo(id)).toEqual(["start", id])
        expect(Object.getOwnPropertyDescriptor(result.distances, id)?.value).toBe(1)
      }
    }
  })

  test("ignores edges that point at missing nodes", () => {
    const nodes = [node("a"), node("b")]
    const edges: GraphEdge[] = [
      { source: "a", target: "ghost" },
      { source: "ghost", target: "b" },
    ]
    expect(bfs(nodes, edges, "a").order).toEqual(["a"])
    expect(topoSort(nodes, edges)).toEqual(["a", "b"])
    expect(kruskal(nodes, edges).edges).toEqual([])
    expect(degreeCentrality(nodes, edges)).toEqual({ a: 0, b: 0 })
    expect(betweennessCentrality(nodes, edges)).toEqual({ a: 0, b: 0 })
    expect(() => prim(nodes, edges)).toThrow(/connected graph/i)
  })

  test("reports the parent a node was actually visited from", () => {
    const edges = [
      { source: "A", target: "B" },
      { source: "A", target: "C" },
      { source: "B", target: "C" },
    ]
    const result = dfs(["A", "B", "C"].map(node), edges, "A", { direction: "directed" })
    expect(result.parents).toEqual({ A: null, B: "A", C: "B" })
    expect(result.distances).toEqual({ A: 0, B: 1, C: 2 })
  })

  test("agrees across independent algorithms on random graphs", () => {
    const random = createRandom(42)
    for (let round = 0; round < 40; round += 1) {
      const count = 2 + Math.floor(random() * 25)
      const nodes = Array.from({ length: count }, (_, index) => node(String(index)))
      const edges: GraphEdge[] = []
      for (let index = 1; index < count; index += 1) {
        edges.push({
          source: String(index),
          target: String(Math.floor(random() * index)),
          weight: Math.floor(random() * 20),
        })
      }
      for (let extra = 0; extra < count; extra += 1) {
        const source = Math.floor(random() * count)
        const target = Math.floor(random() * count)
        if (source === target) continue
        edges.push({
          source: String(source),
          target: String(target),
          weight: Math.floor(random() * 20),
        })
      }

      expect(prim(nodes, edges).totalWeight).toBe(kruskal(nodes, edges).totalWeight)
      expect(dijkstra(nodes, edges, "0").distances).toEqual(
        bellmanFord(nodes, edges, "0").distances
      )
    }
  })
})
