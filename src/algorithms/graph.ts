import type { GraphDirection, GraphEdge, GraphNode } from "../core/types"

export interface IndexedGraph {
  ids: string[]
  indexOf: Map<string, number>
  neighbors: number[][]
  weights: number[][]
}

export function indexNodes<TNodeData>(nodes: GraphNode<TNodeData>[]) {
  const ids: string[] = []
  const indexOf = new Map<string, number>()
  for (const node of nodes) {
    if (indexOf.has(node.id)) continue
    indexOf.set(node.id, ids.length)
    ids.push(node.id)
  }
  return { ids, indexOf }
}

export function indexGraph<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  direction: GraphDirection
): IndexedGraph {
  const { ids, indexOf } = indexNodes(nodes)
  const neighbors: number[][] = ids.map(() => [])
  const weights: number[][] = ids.map(() => [])

  for (const edge of edges) {
    const source = indexOf.get(edge.source)
    const target = indexOf.get(edge.target)
    if (source === undefined || target === undefined) continue
    const weight = edge.weight ?? 1
    neighbors[source].push(target)
    weights[source].push(weight)
    if (direction === "undirected") {
      neighbors[target].push(source)
      weights[target].push(weight)
    }
  }

  return { ids, indexOf, neighbors, weights }
}

export function requireStart(graph: IndexedGraph, startId: string) {
  const start = graph.indexOf.get(startId)
  if (start === undefined) {
    throw new Error(`Start node "${startId}" does not exist.`)
  }
  return start
}

export function toRecord<TValue>(
  graph: IndexedGraph,
  valueOf: (index: number) => TValue,
  indexes?: number[]
): Record<string, TValue> {
  return Object.fromEntries(
    indexes
      ? indexes.map((index) => [graph.ids[index], valueOf(index)])
      : graph.ids.map((id, index) => [id, valueOf(index)])
  )
}

export function pathBuilder(
  graph: IndexedGraph,
  parents: Int32Array,
  isReached: (index: number) => boolean
) {
  return (targetId: string) => {
    const target = graph.indexOf.get(targetId)
    if (target === undefined || !isReached(target)) return []
    const path: string[] = []
    let current = target
    while (current !== -1) {
      if (path.length === graph.ids.length) return []
      path.push(graph.ids[current])
      current = parents[current]
    }
    return path.reverse()
  }
}

export function depthFirstOrder(neighbors: number[][]) {
  const count = neighbors.length
  const state = new Uint8Array(count)
  const cursor = new Int32Array(count)
  const order: number[] = []
  const stack: number[] = []
  let cyclic = false

  for (let root = 0; root < count; root += 1) {
    if (state[root] !== 0) continue
    state[root] = 1
    stack.push(root)
    while (stack.length > 0) {
      const current = stack[stack.length - 1]
      if (cursor[current] < neighbors[current].length) {
        const next = neighbors[current][cursor[current]]
        cursor[current] += 1
        if (state[next] === 0) {
          state[next] = 1
          stack.push(next)
        } else if (state[next] === 1) {
          cyclic = true
        }
        continue
      }
      state[current] = 2
      order.push(current)
      stack.pop()
    }
  }

  return { order, cyclic }
}

export class MinHeap {
  private keys: number[] = []
  private values: number[] = []

  get size() {
    return this.values.length
  }

  private isBefore(left: number, right: number) {
    return (
      this.keys[left] < this.keys[right] ||
      (this.keys[left] === this.keys[right] && this.values[left] < this.values[right])
    )
  }

  private swap(left: number, right: number) {
    const key = this.keys[left]
    const value = this.values[left]
    this.keys[left] = this.keys[right]
    this.values[left] = this.values[right]
    this.keys[right] = key
    this.values[right] = value
  }

  push(key: number, value: number) {
    this.keys.push(key)
    this.values.push(value)
    let index = this.values.length - 1
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!this.isBefore(index, parent)) break
      this.swap(index, parent)
      index = parent
    }
  }

  pop() {
    const key = this.keys[0]
    const value = this.values[0]
    this.swap(0, this.values.length - 1)
    this.keys.pop()
    this.values.pop()
    let index = 0
    for (;;) {
      const left = index * 2 + 1
      const right = left + 1
      let smallest = index
      if (left < this.size && this.isBefore(left, smallest)) smallest = left
      if (right < this.size && this.isBefore(right, smallest)) smallest = right
      if (smallest === index) break
      this.swap(index, smallest)
      index = smallest
    }
    return { key, value }
  }
}

export class DisjointSet {
  private parent: Int32Array
  private rank: Uint8Array

  constructor(count: number) {
    this.parent = Int32Array.from({ length: count }, (_, index) => index)
    this.rank = new Uint8Array(count)
  }

  find(index: number) {
    let current = index
    while (this.parent[current] !== current) {
      this.parent[current] = this.parent[this.parent[current]]
      current = this.parent[current]
    }
    return current
  }

  union(left: number, right: number) {
    const leftRoot = this.find(left)
    const rightRoot = this.find(right)
    if (leftRoot === rightRoot) return false
    if (this.rank[leftRoot] < this.rank[rightRoot]) {
      this.parent[leftRoot] = rightRoot
      return true
    }
    this.parent[rightRoot] = leftRoot
    if (this.rank[leftRoot] === this.rank[rightRoot]) this.rank[leftRoot] += 1
    return true
  }
}
