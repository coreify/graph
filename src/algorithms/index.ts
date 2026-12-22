import type { GraphDirection, GraphEdge, GraphNode } from "../core/types"
import {
  depthFirstOrder,
  DisjointSet,
  indexGraph,
  indexNodes,
  MinHeap,
  pathBuilder,
  requireStart,
  toRecord,
} from "./graph"

export interface TraversalResult {
  order: string[]
  parents: Record<string, string | null>
  distances: Record<string, number>
  pathTo(targetId: string): string[]
}

export interface ShortestPathResult {
  distances: Record<string, number>
  previous: Record<string, string | null>
  pathTo(targetId: string): string[]
}

export function bfs<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  startId: string,
  options: { direction?: GraphDirection } = {}
): TraversalResult {
  const graph = indexGraph(nodes, edges, options.direction ?? "undirected")
  const start = requireStart(graph, startId)
  const parents = new Int32Array(graph.ids.length).fill(-1)
  const distances = new Int32Array(graph.ids.length).fill(-1)
  const order = [start]
  distances[start] = 0

  for (let head = 0; head < order.length; head += 1) {
    const current = order[head]
    for (const neighbor of graph.neighbors[current]) {
      if (distances[neighbor] !== -1) continue
      distances[neighbor] = distances[current] + 1
      parents[neighbor] = current
      order.push(neighbor)
    }
  }

  return {
    order: order.map((index) => graph.ids[index]),
    parents: toRecord(graph, (index) => graph.ids[parents[index]] ?? null, order),
    distances: toRecord(graph, (index) => distances[index], order),
    pathTo: pathBuilder(graph, parents, (index) => distances[index] !== -1),
  }
}

export function dfs<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  startId: string,
  options: { direction?: GraphDirection } = {}
): TraversalResult {
  const graph = indexGraph(nodes, edges, options.direction ?? "undirected")
  const start = requireStart(graph, startId)
  const parents = new Int32Array(graph.ids.length).fill(-1)
  const distances = new Int32Array(graph.ids.length).fill(-1)
  const order: number[] = []
  const stack = [start]
  const stackParents = [-1]

  while (stack.length > 0) {
    const current = stack.pop()!
    const parent = stackParents.pop()!
    if (distances[current] !== -1) continue
    parents[current] = parent
    distances[current] = parent === -1 ? 0 : distances[parent] + 1
    order.push(current)

    const neighbors = graph.neighbors[current]
    for (let index = neighbors.length - 1; index >= 0; index -= 1) {
      if (distances[neighbors[index]] !== -1) continue
      stack.push(neighbors[index])
      stackParents.push(current)
    }
  }

  return {
    order: order.map((index) => graph.ids[index]),
    parents: toRecord(graph, (index) => graph.ids[parents[index]] ?? null, order),
    distances: toRecord(graph, (index) => distances[index], order),
    pathTo: pathBuilder(graph, parents, (index) => distances[index] !== -1),
  }
}

export function dijkstra<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  startId: string,
  options: { direction?: GraphDirection } = {}
): ShortestPathResult {
  const graph = indexGraph(nodes, edges, options.direction ?? "undirected")
  const start = requireStart(graph, startId)
  const distances = new Float64Array(graph.ids.length).fill(Number.POSITIVE_INFINITY)
  const previous = new Int32Array(graph.ids.length).fill(-1)
  const settled = new Uint8Array(graph.ids.length)
  const heap = new MinHeap()
  distances[start] = 0
  heap.push(0, start)

  while (heap.size > 0) {
    const { key: distance, value: current } = heap.pop()
    if (settled[current] === 1) continue
    settled[current] = 1
    const neighbors = graph.neighbors[current]
    const weights = graph.weights[current]
    for (let index = 0; index < neighbors.length; index += 1) {
      if (weights[index] < 0) {
        throw new Error("Dijkstra does not support negative edge weights.")
      }
      const neighbor = neighbors[index]
      const nextDistance = distance + weights[index]
      if (nextDistance < distances[neighbor]) {
        distances[neighbor] = nextDistance
        previous[neighbor] = current
        heap.push(nextDistance, neighbor)
      }
    }
  }

  return {
    distances: toRecord(graph, (index) => distances[index]),
    previous: toRecord(graph, (index) => graph.ids[previous[index]] ?? null),
    pathTo: pathBuilder(
      graph,
      previous,
      (index) => distances[index] !== Number.POSITIVE_INFINITY
    ),
  }
}

export function bellmanFord<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  startId: string,
  options: { direction?: GraphDirection } = {}
): ShortestPathResult & { hasNegativeCycle: boolean } {
  const graph = indexGraph(nodes, edges, options.direction ?? "undirected")
  const start = requireStart(graph, startId)
  const count = graph.ids.length
  const distances = new Float64Array(count).fill(Number.POSITIVE_INFINITY)
  const previous = new Int32Array(count).fill(-1)
  distances[start] = 0

  function relax() {
    let changed = false
    for (let source = 0; source < count; source += 1) {
      if (distances[source] === Number.POSITIVE_INFINITY) continue
      const neighbors = graph.neighbors[source]
      const weights = graph.weights[source]
      for (let index = 0; index < neighbors.length; index += 1) {
        const nextDistance = distances[source] + weights[index]
        if (nextDistance < distances[neighbors[index]]) {
          distances[neighbors[index]] = nextDistance
          previous[neighbors[index]] = source
          changed = true
        }
      }
    }
    return changed
  }

  let hasNegativeCycle = true
  for (let round = 0; round < count; round += 1) {
    if (!relax()) {
      hasNegativeCycle = false
      break
    }
  }

  return {
    distances: toRecord(graph, (index) => distances[index]),
    previous: toRecord(graph, (index) => graph.ids[previous[index]] ?? null),
    hasNegativeCycle,
    pathTo: pathBuilder(
      graph,
      previous,
      (index) => distances[index] !== Number.POSITIVE_INFINITY
    ),
  }
}

function collectComponents(ids: string[], neighbors: number[][], roots: Iterable<number>) {
  const visited = new Uint8Array(ids.length)
  const components: string[][] = []

  for (const root of roots) {
    if (visited[root] === 1) continue
    visited[root] = 1
    const stack = [root]
    const component: string[] = []
    while (stack.length > 0) {
      const current = stack.pop()!
      component.push(ids[current])
      for (const neighbor of neighbors[current]) {
        if (visited[neighbor] === 1) continue
        visited[neighbor] = 1
        stack.push(neighbor)
      }
    }
    components.push(component)
  }

  return components
}

export function connectedComponents<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[]
) {
  const graph = indexGraph(nodes, edges, "undirected")
  return collectComponents(graph.ids, graph.neighbors, graph.ids.keys())
}

export function stronglyConnectedComponents<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[]
) {
  const graph = indexGraph(nodes, edges, "directed")
  const reversed: number[][] = graph.ids.map(() => [])
  graph.neighbors.forEach((targets, source) => {
    for (const target of targets) reversed[target].push(source)
  })
  const { order } = depthFirstOrder(graph.neighbors)
  return collectComponents(graph.ids, reversed, order.reverse())
}

export function hasCycle<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection } = {}
) {
  if (options.direction === "directed") {
    return depthFirstOrder(indexGraph(nodes, edges, "directed").neighbors).cyclic
  }

  const { ids, indexOf } = indexNodes(nodes)
  const disjointSet = new DisjointSet(ids.length)
  for (const edge of edges) {
    const source = indexOf.get(edge.source)
    const target = indexOf.get(edge.target)
    if (source === undefined || target === undefined) continue
    if (!disjointSet.union(source, target)) return true
  }
  return false
}

export function topoSort<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { method?: "kahn" | "dfs" } = {}
) {
  const { ids, neighbors } = indexGraph(nodes, edges, "directed")

  if (options.method === "dfs") {
    const { order, cyclic } = depthFirstOrder(neighbors)
    if (cyclic) {
      throw new Error("Topological sort is only defined for DAGs.")
    }
    return order.reverse().map((index) => ids[index])
  }

  const indegree = new Int32Array(ids.length)
  for (const targets of neighbors) {
    for (const target of targets) indegree[target] += 1
  }
  const order: number[] = []
  indegree.forEach((degree, index) => {
    if (degree === 0) order.push(index)
  })

  for (let head = 0; head < order.length; head += 1) {
    for (const neighbor of neighbors[order[head]]) {
      indegree[neighbor] -= 1
      if (indegree[neighbor] === 0) order.push(neighbor)
    }
  }

  if (order.length !== ids.length) {
    throw new Error("Topological sort is only defined for DAGs.")
  }

  return order.map((index) => ids[index])
}

export function kruskal<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[]
) {
  const { ids, indexOf } = indexNodes(nodes)
  const disjointSet = new DisjointSet(ids.length)
  const sorted = [...edges].sort((left, right) => (left.weight ?? 1) - (right.weight ?? 1))
  const tree: GraphEdge<TEdgeData>[] = []
  let totalWeight = 0

  for (const edge of sorted) {
    const source = indexOf.get(edge.source)
    const target = indexOf.get(edge.target)
    if (source === undefined || target === undefined) continue
    if (!disjointSet.union(source, target)) continue
    tree.push(edge)
    totalWeight += edge.weight ?? 1
  }

  return {
    edges: tree,
    totalWeight,
  }
}

export function prim<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[]
) {
  const { ids, indexOf } = indexNodes(nodes)
  const tree: GraphEdge<TEdgeData>[] = []
  let totalWeight = 0
  if (ids.length === 0) return { edges: tree, totalWeight }

  const incident: number[][] = ids.map(() => [])
  edges.forEach((edge, index) => {
    const source = indexOf.get(edge.source)
    const target = indexOf.get(edge.target)
    if (source === undefined || target === undefined || source === target) return
    incident[source].push(index)
    incident[target].push(index)
  })

  const visited = new Uint8Array(ids.length)
  const heap = new MinHeap()

  function visit(index: number) {
    visited[index] = 1
    for (const edgeIndex of incident[index]) {
      heap.push(edges[edgeIndex].weight ?? 1, edgeIndex)
    }
  }

  visit(0)
  while (heap.size > 0 && tree.length < ids.length - 1) {
    const edge = edges[heap.pop().value]
    const source = indexOf.get(edge.source)!
    const target = indexOf.get(edge.target)!
    if (visited[source] === 1 && visited[target] === 1) continue
    tree.push(edge)
    totalWeight += edge.weight ?? 1
    visit(visited[source] === 1 ? target : source)
  }

  if (tree.length !== ids.length - 1) {
    throw new Error("Prim requires a connected graph.")
  }

  return {
    edges: tree,
    totalWeight,
  }
}

export function degreeCentrality<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection } = {}
) {
  const graph = indexGraph(nodes, edges, options.direction ?? "undirected")
  const normalizer = Math.max(1, graph.ids.length - 1)
  return toRecord(graph, (index) => graph.neighbors[index].length / normalizer)
}

export function betweennessCentrality<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection } = {}
) {
  const direction = options.direction ?? "undirected"
  const graph = indexGraph(nodes, edges, direction)
  const count = graph.ids.length
  const centrality = new Float64Array(count)
  const pathCount = new Float64Array(count)
  const dependency = new Float64Array(count)
  const distance = new Int32Array(count)
  const order = new Int32Array(count)
  const predecessors: number[][] = graph.ids.map(() => [])

  for (let source = 0; source < count; source += 1) {
    pathCount.fill(0)
    dependency.fill(0)
    distance.fill(-1)
    for (const list of predecessors) list.length = 0
    pathCount[source] = 1
    distance[source] = 0
    order[0] = source
    let reached = 1

    for (let head = 0; head < reached; head += 1) {
      const current = order[head]
      for (const neighbor of graph.neighbors[current]) {
        if (distance[neighbor] === -1) {
          distance[neighbor] = distance[current] + 1
          order[reached] = neighbor
          reached += 1
        }
        if (distance[neighbor] === distance[current] + 1) {
          pathCount[neighbor] += pathCount[current]
          predecessors[neighbor].push(current)
        }
      }
    }

    for (let index = reached - 1; index > 0; index -= 1) {
      const current = order[index]
      for (const predecessor of predecessors[current]) {
        dependency[predecessor] +=
          (pathCount[predecessor] / pathCount[current]) * (1 + dependency[current])
      }
      centrality[current] += dependency[current]
    }
  }

  const scale = direction === "undirected" ? 2 : 1
  return toRecord(graph, (index) => centrality[index] / scale)
}
