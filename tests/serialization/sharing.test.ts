import { createGraphStore, DEFAULT_CONFIG, type GraphNode } from "../../src/core"
import {
  decodeGraphStateFromShare,
  deserialize,
  encodeGraphStateForShare,
  serialize,
  toAdjacencyList,
} from "../../src/serialization"

function node(id: string, data?: unknown): GraphNode {
  const base = { id, label: id, x: 0, y: 0, vx: 0, vy: 0, fixed: false }
  return data === undefined ? base : { ...base, data }
}

describe("sharing", () => {
  test("shares text outside Latin-1 without Buffer", () => {
    const state = createGraphStore({ initialState: { nodes: [node("গ্রাফ 🎯 é 100%")] } }).getState()
    vi.stubGlobal("Buffer", undefined)
    try {
      const encoded = encodeGraphStateForShare(state)
      expect(encoded).toMatch(/^[\w-]+$/)
      expect(decodeGraphStateFromShare(encoded)).toEqual(state)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test("still opens Latin-1 links made by older versions", () => {
    const state = createGraphStore({ initialState: { nodes: [node("café")] } }).getState()
    const legacy = btoa(JSON.stringify(state)).replace(/\+/g, "-").replace(/\//g, "_")
    expect(decodeGraphStateFromShare(legacy).nodes[0].id).toBe("café")
  })

  test("can leave private data out of a link", () => {
    const state = createGraphStore({
      initialState: {
        nodes: [node("a", { email: "secret" }), node("b")],
        edges: [{ source: "a", target: "b", data: { note: "secret" } }],
      },
    }).getState()
    expect(serialize(decodeGraphStateFromShare(encodeGraphStateForShare(state)))).toContain("secret")
    expect(
      serialize(decodeGraphStateFromShare(encodeGraphStateForShare(state, { includeData: false })))
    ).not.toContain("secret")
  })

  test("reports one clear error for a broken link", () => {
    for (const value of ["", "%%%", "bm90LWpzb24", "e30"]) {
      expect(() => decodeGraphStateFromShare(value)).toThrow(/invalid graph state payload/i)
    }
  })

  test("repairs untrusted payloads", () => {
    const restored = deserialize(
      JSON.stringify({
        nodes: [node("a"), node("a"), node("b")],
        edges: [
          { source: "a", target: "b" },
          { source: "a", target: "ghost" },
        ],
        direction: "directed",
        indexMode: "custom",
        config: { nodeRadius: "big", edgeIdealLength: -1, nodeColor: 5, edgeColor: "#abcdef" },
        customLabels: { a: "Alpha", b: 5 },
      })
    )
    expect(restored.nodes.map((item) => item.id)).toEqual(["a", "b"])
    expect(restored.edges).toEqual([{ source: "a", target: "b" }])
    expect(restored.config).toEqual({ ...DEFAULT_CONFIG, edgeColor: "#abcdef" })
    expect(restored.customLabels).toEqual({ a: "Alpha" })
  })

  test("does not write a state it could not read back", () => {
    const state = createGraphStore({
      initialState: {
        nodes: [node("a"), node("b")],
        edges: [{ source: "a", target: "b", weight: Number.POSITIVE_INFINITY }],
      },
    }).getState()
    expect(() => serialize(state)).toThrow(/invalid graph state payload/i)
  })

  test("skips missing nodes in adjacency lists", () => {
    const list = toAdjacencyList([node("a")], [{ source: "a", target: "ghost" }])
    expect(list).toEqual(new Map([["a", []]]))
  })
})
